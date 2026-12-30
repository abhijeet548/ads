import type { ZodType, ZodTypeDef } from "zod";
import { db, llmKeys } from "@workspace/db";
import { and, asc, eq, isNull, or, lt, sql } from "drizzle-orm";
import { decryptToken } from "../../lib/tokenCrypto.js";
import { logger } from "../../lib/logger.js";
import { BRAIN_MODE, resolveViaBrain } from "./brain.js";
import { getBuildMode, rotate } from "../buildMode.js";

/**
 * One LLM gateway for every agent ("one brain service"):
 *  - key pool across providers, ordered by priority, with automatic cooldown + failover
 *  - JSON-only outputs validated by zod + custom validators, with a self-repair loop
 *  - low temperature; agents never get free-form tool access
 */

export type Provider = "anthropic" | "openai";
export type Tier = "strategy" | "bulk";

const MODELS: Record<Provider, Record<Tier, string>> = {
  anthropic: {
    strategy: process.env.AGENTIC_ANTHROPIC_STRATEGY_MODEL ?? "claude-opus-5-5",
    bulk: process.env.AGENTIC_ANTHROPIC_BULK_MODEL ?? "claude-sonnet-5-5",
  },
  openai: {
    strategy: process.env.AGENTIC_OPENAI_STRATEGY_MODEL ?? "gpt-4.1",
    bulk: process.env.AGENTIC_OPENAI_BULK_MODEL ?? "gpt-4.1-mini",
  },
};

interface PoolKey {
  id: number | null;      // null = env key
  provider: Provider;
  label: string;
  secret: string;
}

// In-memory cooldowns for env keys (DB keys persist cooldown in llm_keys).
const envCooldown = new Map<string, number>();

function envKeys(): PoolKey[] {
  const out: PoolKey[] = [];
  const add = (provider: Provider, raw?: string) => {
    (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean).forEach((secret, i) => {
      const label = `env:${provider}#${i + 1}`;
      if ((envCooldown.get(label) ?? 0) > Date.now()) return;
      out.push({ id: null, provider, label, secret });
    });
  };
  add("anthropic", process.env.ANTHROPIC_API_KEY);
  add("openai", process.env.OPENAI_API_KEY);
  return out;
}

/** How many AI keys this workspace can use right now. */
export async function poolSize(userId: string | null): Promise<number> { return (await poolFor(userId)).length; }

async function poolFor(userId: string | null): Promise<PoolKey[]> {
  const rows = await db.select().from(llmKeys).where(and(
    eq(llmKeys.isActive, true),
    or(isNull(llmKeys.cooldownUntil), lt(llmKeys.cooldownUntil, new Date())),
    userId ? or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, userId)) : isNull(llmKeys.ownerUserId),
  )).orderBy(asc(llmKeys.priority), asc(llmKeys.id));

  const dbKeys: PoolKey[] = rows.flatMap((r) => {
    const secret = decryptToken(r.encryptedKey);
    if (!secret || (r.provider !== "anthropic" && r.provider !== "openai")) return [];
    return [{ id: r.id, provider: r.provider as Provider, label: r.label, secret }];
  });
  return [...dbKeys, ...envKeys()];
}

class ProviderError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterSec?: number) { super(message); }
}

export interface LlmMessage { role: "user" | "assistant"; content: string; }
export interface LlmUsage { inputTokens: number; outputTokens: number; model: string; keyLabel: string; }

async function callProvider(key: PoolKey, tier: Tier, system: string, messages: LlmMessage[], maxTokens: number) {
  const model = MODELS[key.provider][tier];
  if (key.provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": key.secret,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, temperature: 0.2, system, messages }),
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      throw new ProviderError(body?.error?.message ?? `Anthropic HTTP ${res.status}`, res.status,
        Number(res.headers.get("retry-after")) || undefined);
    }
    const text = (body.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    return { text, usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0, model, keyLabel: key.label } };
  }

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key.secret}`, "content-type": "application/json" },
    body: JSON.stringify({
      model, temperature: 0.2, max_tokens: maxTokens,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, ...messages],
    }),
  });
  const body = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new ProviderError(body?.error?.message ?? `OpenAI HTTP ${res.status}`, res.status,
      Number(res.headers.get("retry-after")) || undefined);
  }
  return {
    text: body.choices?.[0]?.message?.content ?? "",
    usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, model, keyLabel: key.label },
  };
}

async function coolDown(key: PoolKey, seconds: number, error: string) {
  if (key.id === null) { envCooldown.set(key.label, Date.now() + seconds * 1000); return; }
  await db.update(llmKeys).set({
    cooldownUntil: new Date(Date.now() + seconds * 1000),
    lastError: error.slice(0, 500),
  }).where(eq(llmKeys.id, key.id));
}

export class NoLlmKeyError extends Error {}

/** Raw completion with key failover. */
export async function complete(opts: {
  userId: string | null; tier: Tier; system: string; messages: LlmMessage[]; maxTokens?: number;
}): Promise<{ text: string; usage: LlmUsage }> {
  const keys = await poolFor(opts.userId);
  if (keys.length === 0) {
    throw new NoLlmKeyError("No AI key available. Add one in Campaigns → Settings → AI keys (or set ANTHROPIC_API_KEY).");
  }
  let lastErr: unknown;
  // Settings → How campaigns are made → API keys: round robin starts each AI step on the next key (load spread over all).
  const order = (await getBuildMode()).keyOrder === "round_robin" ? rotate(`engine:${opts.userId ?? ""}`, keys) : keys;
  for (const key of order) {
    try {
      const out = await callProvider(key, opts.tier, opts.system, opts.messages, opts.maxTokens ?? 8000);
      if (key.id !== null) {
        await db.update(llmKeys).set({ requestsTotal: sql`${llmKeys.requestsTotal} + 1` }).where(eq(llmKeys.id, key.id));
      }
      return out;
    } catch (e) {
      lastErr = e;
      if (e instanceof ProviderError) {
        if (e.status === 429 || e.status === 529 || e.status >= 500) {
          await coolDown(key, e.retryAfterSec ?? 60, e.message);
        } else if (e.status === 401 || e.status === 403) {
          await coolDown(key, 6 * 3600, `auth: ${e.message}`);
        } else if (e.status === 400 && /credit|billing|quota/i.test(e.message)) {
          await coolDown(key, 6 * 3600, e.message);
        } else {
          throw e; // a genuine request problem — other keys won't fix it
        }
        logger.warn({ key: key.label, status: e.status }, "LLM key failed, trying next key");
        continue;
      }
      await coolDown(key, 30, String(e));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("All AI keys failed");
}

/** Extract the first JSON object from a model reply (tolerates ```json fences). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Reply contained no JSON object");
  return JSON.parse(candidate.slice(start, end + 1));
}

/**
 * Ask for JSON, validate with zod + extra validators, and feed errors back for repair.
 * Throws after `maxRepairs` failed attempts — never returns unvalidated data.
 */
export async function generateJson<T>(opts: {
  userId: string | null;
  tier: Tier;
  system: string;
  prompt: string;
  schema: ZodType<T, ZodTypeDef, unknown>;
  validate?: (value: T) => string[];
  maxRepairs?: number;
  onAttempt?: (info: { attempt: number; errors: string[]; usage: LlmUsage }) => void | Promise<void>;
  /** Identifies this AI step so it can run on the user's Claude subscription (brain task) when there is no API key. */
  brain?: { runId: string | null; stage: string; kind: string };
}): Promise<{ data: T; usage: LlmUsage[] }> {
  const system = `${opts.system}

OUTPUT RULES:
- Reply with ONE JSON object only. No prose, no markdown.
- Use only facts from the brief and the research data provided. If something is unknown, leave the optional field out — never invent IDs, numbers, prices, claims, phone numbers or URLs.`;
  if (opts.brain && opts.userId) {
    // Claude Code first (the owner's default); API keys only when Claude Code cannot take it (limit, login, not set up).
    // AGENTIC_BRAIN=api keeps the old keys-first behaviour.
    const { claudeBrainReady } = await import("../autoBrain.js");
    // "claude" and "auto" are the same now: Claude Code whenever it can take the step, keys only as the fallback.
    const useClaude = BRAIN_MODE !== "api" && ((await claudeBrainReady(opts.userId).catch(() => false)) || (await poolFor(opts.userId)).length === 0);
    if (useClaude) {
      const data = await resolveViaBrain({
        userId: opts.userId, ...opts.brain, system, prompt: opts.prompt, schema: opts.schema, validate: opts.validate,
        outputGuide: "Reply with ONE JSON object exactly matching the shape described in the system prompt. It is validated by code; on failure you get the errors back to fix.",
      });
      return { data, usage: [] };
    }
  }
  const messages: LlmMessage[] = [{ role: "user", content: opts.prompt }];
  const usages: LlmUsage[] = [];
  const maxRepairs = opts.maxRepairs ?? 3;

  for (let attempt = 1; attempt <= maxRepairs + 1; attempt++) {
    const { text, usage } = await complete({ userId: opts.userId, tier: opts.tier, system, messages });
    usages.push(usage);
    let errors: string[] = [];
    let value: T | undefined;
    try {
      const parsed = opts.schema.safeParse(extractJson(text));
      if (!parsed.success) {
        errors = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
      } else {
        const v = parsed.data as T;
        value = v;
        errors = opts.validate ? opts.validate(v) : [];
      }
    } catch (e) {
      errors = [`Invalid JSON: ${(e as Error).message}`];
    }
    await opts.onAttempt?.({ attempt, errors, usage });
    if (errors.length === 0 && value !== undefined) return { data: value, usage: usages };

    messages.push({ role: "assistant", content: text });
    messages.push({
      role: "user",
      content: `Your JSON failed validation. Fix ALL of these and reply with the full corrected JSON object only:\n- ${errors.slice(0, 40).join("\n- ")}`,
    });
  }
  throw new Error(`AI output failed validation after ${maxRepairs + 1} attempts`);
}

/** Anthropic keys from the pool (admin/user keys, then env), for features that call the Claude API directly (chat). */
export async function anthropicKeys(userId: string): Promise<{ label: string; secret: string; cool: (sec: number, err: string) => Promise<void> }[]> {
  const keys = (await poolFor(userId)).filter((k) => k.provider === "anthropic");
  return keys.map((k) => ({ label: k.label, secret: k.secret, cool: (sec: number, err: string) => coolDown(k, sec, err) }));
}

/**
 * Panel-chat keys of one provider: the workspace's (and shared) DB keys not cooling down, by priority, then env keys
 * (ANTHROPIC_API_KEY / GEMINI_API_KEY, comma-separated). Gemini keys are chat-only: the engine never uses them.
 */
export async function chatKeys(userId: string, provider: "anthropic" | "gemini"): Promise<{ label: string; secret: string; cool: (sec: number, err: string) => Promise<void>; used: () => void }[]> {
  const rows = await db.select().from(llmKeys).where(and(
    eq(llmKeys.isActive, true), eq(llmKeys.provider, provider),
    or(isNull(llmKeys.cooldownUntil), lt(llmKeys.cooldownUntil, new Date())),
    or(isNull(llmKeys.ownerUserId), eq(llmKeys.ownerUserId, userId)),
  )).orderBy(asc(llmKeys.priority), asc(llmKeys.id));
  const out: { label: string; secret: string; cool: (sec: number, err: string) => Promise<void>; used: () => void }[] = [];
  for (const r of rows) {
    const secret = decryptToken(r.encryptedKey);
    if (!secret) continue;
    out.push({
      label: r.label, secret,
      cool: async (sec, err) => { await db.update(llmKeys).set({ cooldownUntil: new Date(Date.now() + sec * 1000), lastError: err.slice(0, 500) }).where(eq(llmKeys.id, r.id)); },
      used: () => { db.update(llmKeys).set({ requestsTotal: sql`${llmKeys.requestsTotal} + 1` }).where(eq(llmKeys.id, r.id)).catch(() => {}); },
    });
  }
  const env = provider === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
  (env ?? "").split(",").map((s) => s.trim()).filter(Boolean).forEach((secret, i) => {
    const label = `env:${provider}#${i + 1}`;
    if ((envCooldown.get(label) ?? 0) > Date.now()) return;
    out.push({ label, secret, cool: async (sec) => { envCooldown.set(label, Date.now() + sec * 1000); }, used: () => {} });
  });
  return (await getBuildMode()).keyOrder === "round_robin" ? rotate(`chat:${provider}:${userId}`, out) : out;
}

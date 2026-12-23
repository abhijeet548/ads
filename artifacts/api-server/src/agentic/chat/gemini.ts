import type Anthropic from "@anthropic-ai/sdk";
import { accessContext, accessOf } from "../../lib/access.js";
import { skillsBlock } from "../skills.js";
import { scopeContext } from "./scopeContext.js";
import { scopePrompt, sessionScope } from "./scope.js";
import { db, chatMessages } from "@workspace/db";
import { asc, eq } from "drizzle-orm";
import { chatKeys } from "../llm/gateway.js";
import { logger } from "../../lib/logger.js";
import { runTool, systemPrompt, type Draft, type TurnResult } from "./assistant.js";
import { AllKeysBusyError, ChatTooLongError, NoChatKeyError } from "./errors.js";

/**
 * Gemini engine for the panel chat (Google AI Studio keys; free tier works). Same tools, rules and Submit flow as the
 * Claude engine. Several keys = automatic failover: a key that hits its limit rests and the next one answers.
 * Stored history stays in the Claude message format (text only for Gemini replies), so a chat can switch engines.
 */

const API = "https://generativelanguage.googleapis.com/v1beta";
const MAX_STEPS = 16;
type Part = Record<string, any>;
interface Content { role: "user" | "model"; parts: Part[] }

const DECLS = [
  { name: "read_ads_data", description: "Run one READ-ONLY Google Ads / Meta Ads tool from the catalogue in the system prompt (accounts, campaigns, performance, pages, lead forms, pixels, images, keyword ideas...). Call describe_ads_tool first if unsure of the arguments.",
    parametersJsonSchema: { type: "object", properties: { tool: { type: "string" }, args: { type: "object", description: "the tool's arguments" } }, required: ["tool"] } },
  { name: "describe_ads_tool", description: "Return the full description and argument list of a read-only ads tool.",
    parametersJsonSchema: { type: "object", properties: { tool: { type: "string" } }, required: ["tool"] } },
  { name: "factory_runs", description: "Campaign Factory runs of this user: without runId, the latest 30; with runId, that run's brief, status, go-live checklist, created entities and last error.",
    parametersJsonSchema: { type: "object", properties: { runId: { type: "string" }, status: { type: "string", description: "optional filter, e.g. awaiting_review, live, failed" } } } },
  { name: "draft_operations", description: "Prepare operations for the user to submit: create (new campaign from a brief), edit (change an existing run's campaign), optimize (review a live campaign now), import (bring an ad account's existing campaigns under management). Nothing runs until the user clicks Submit; then everything is built PAUSED and goes to the review queue. Calling again replaces the previous draft.",
    parametersJsonSchema: { type: "object", properties: {
      summary: { type: "string", description: "one line, user's language" },
      operations: { type: "array", items: { type: "object" }, description: "[{type:'create', brief:{...}} | {type:'edit', runId, instruction} | {type:'optimize', runId} | {type:'import', platform, adAccountId}]" },
    }, required: ["summary", "operations"] } },
  { name: "creative_make", description: "Start making the project's ad creatives in the background (4 creatives in all 4 Google sizes; pictures found by the engine, artistic impressions when nothing exists). Returns at once; call it as soon as you know the project name, developer and a website.",
    parametersJsonSchema: { type: "object", properties: {
      projectName: { type: "string" }, builderName: { type: "string" }, landingPageUrl: { type: "string" }, officialWebsite: { type: "string" },
      projectUrls: { type: "array", items: { type: "string" } }, pdfUrls: { type: "array", items: { type: "string" } }, imageUrls: { type: "array", items: { type: "string" } }, readyCreativeUrls: { type: "array", items: { type: "string" }, description: "finished creatives with their own text: used as they are" },
      logoUrl: { type: "string" }, typology: { type: "string" }, startingPrice: { type: "string" }, sublocation: { type: "string" },
      amenities: { type: "array", items: { type: "string" } }, reraNumber: { type: "string" }, reraWebsite: { type: "string" },
      count: { type: "number" }, fresh: { type: "boolean" },
    }, required: ["projectName"] } },
  { name: "creative_status", description: "Progress / result of creative_make by jobId or projectName: source of the pictures, links by size, what is printed, notes.",
    parametersJsonSchema: { type: "object", properties: { jobId: { type: "string" }, projectName: { type: "string" } } } },
  { name: "read_webpage", description: "Read a public web page (e.g. the project's landing page) as text. Use it instead of web search.",
    parametersJsonSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
];
// Older API shape (no JSON Schema support): nested objects travel as JSON text.
const LEGACY_DECLS = DECLS.map((d) => {
  const props = Object.fromEntries(Object.entries((d.parametersJsonSchema as any).properties).map(([k, v]: [string, any]) =>
    [k, v.type === "object" || v.type === "array" ? { type: "STRING", description: `${v.description ?? k} — as JSON text` } : { type: "STRING", description: v.description }]));
  return { name: d.name, description: d.description, parameters: { type: "OBJECT", properties: props, required: (d.parametersJsonSchema as any).required } };
});
let useLegacy = false;

// ── Model: GEMINI_MODEL, else the newest stable "flash" model the key can use (best free-tier choice). ──
let cachedModel: { name: string; at: number } | null = null;
async function pickModel(key: string): Promise<string> {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL;
  if (cachedModel && Date.now() - cachedModel.at < 6 * 3600_000) return cachedModel.name;
  let name = "gemini-flash-latest";
  try {
    const r = await fetch(`${API}/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(15_000) });
    if (r.ok) {
      const models = (((await r.json()) as any).models ?? []) as { name: string; supportedGenerationMethods?: string[] }[];
      const ids = models.filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
      const stable = ids.filter((id) => /^gemini-\d+(\.\d+)?-flash$/.test(id))
        .sort((a, b) => parseFloat(b.slice(7)) - parseFloat(a.slice(7)));
      name = stable[0] ?? (ids.includes("gemini-flash-latest") ? "gemini-flash-latest" : ids.find((id) => /flash/.test(id) && !/lite|image|tts|live|audio|embed/.test(id)) ?? name);
    }
  } catch { /* keep default */ }
  cachedModel = { name, at: Date.now() };
  return name;
}

async function callGemini(userId: string, body: Record<string, unknown>): Promise<{ res: any; model: string }> {
  const keys = await chatKeys(userId, "gemini");
  if (!keys.length) throw new NoChatKeyError("No Gemini key.");
  let lastMsg = ""; let invalid = 0;
  for (const k of keys) {
    const model = await pickModel(k.secret);
    for (let attempt = 0; attempt < 2; attempt++) {
      const payload = useLegacy && body.tools ? { ...body, tools: [{ functionDeclarations: LEGACY_DECLS }] } : body;
      let r: Response;
      try {
        r = await fetch(`${API}/models/${model}:generateContent`, {
          method: "POST", headers: { "x-goog-api-key": k.secret, "Content-Type": "application/json" },
          body: JSON.stringify(payload), signal: AbortSignal.timeout(180_000),
        });
      } catch (e) { lastMsg = (e as Error).message; await k.cool(30, lastMsg); break; }
      const txt = await r.text();
      if (r.ok) { k.used(); return { res: JSON.parse(txt), model }; }
      lastMsg = `${r.status} ${txt.slice(0, 300)}`;
      if (r.status === 400 && !useLegacy && /parametersJsonSchema|parameters_json_schema|Unknown name/i.test(txt)) { useLegacy = true; continue; }
      if (r.status === 429) {
        const daily = /PerDay|per day|daily/i.test(txt);
        await k.cool(daily ? 4 * 3600 : 65, `limit reached: ${lastMsg}`);
        break;
      }
      if (r.status === 401 || r.status === 403 || /API_KEY_INVALID|API key not valid|PERMISSION_DENIED/i.test(txt)) { invalid++; await k.cool(6 * 3600, `key problem: ${lastMsg}`); break; }
      if (r.status >= 500) { await k.cool(30, lastMsg); break; }
      throw new Error(`Gemini: ${lastMsg}`);
    }
  }
  logger.warn({ lastMsg: lastMsg.slice(0, 200) }, "all Gemini keys busy");
  if (invalid === keys.length) throw new AllKeysBusyError(`The Gemini key${keys.length > 1 ? "s are" : " is"} not valid (copied wrong, or deleted in Google AI Studio). Owner: check Campaigns → Settings → AI keys; the key is paused for 6 hours, press Clear there after fixing.`);
  throw new AllKeysBusyError("All Gemini keys have reached their limit for now (free tier). Try again later, add another key, or add a Claude key in Campaigns → Settings → AI keys.");
}

/** Claude-format history → Gemini contents. Files are sent again only for the newest user message. */
function toContents(history: Anthropic.Beta.BetaMessageParam[]): Content[] {
  let lastUser = -1;
  history.forEach((m, i) => { if (m.role === "user" && (typeof m.content === "string" || m.content.some((b) => b.type !== "tool_result"))) lastUser = i; });
  const out: Content[] = [];
  history.forEach((m, i) => {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content } as const] : m.content;
    const parts: Part[] = [];
    for (const b of blocks as any[]) {
      if (b.type === "text" && b.text?.trim()) parts.push({ text: b.text });
      else if (i === lastUser && (b.type === "image" || b.type === "document") && b.source?.type === "base64") parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } });
    }
    if (!parts.length) return;
    const role = m.role === "assistant" ? "model" : "user";
    const prev = out[out.length - 1];
    if (prev && prev.role === role) prev.parts.push(...parts); else out.push({ role, parts });
  });
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

export async function runGeminiTurn(opts: { userId: string; actorId?: string; sessionId: string; onProgress: (step: string) => void }): Promise<TurnResult> {
  const rows = await db.select({ apiMessages: chatMessages.apiMessages }).from(chatMessages)
    .where(eq(chatMessages.sessionId, opts.sessionId)).orderBy(asc(chatMessages.id));
  const history = rows.flatMap((r) => (r.apiMessages ?? []) as Anthropic.Beta.BetaMessageParam[]);
  const contents = toContents(history);
  if (JSON.stringify(contents).length > 15_000_000) throw new ChatTooLongError("This chat has become too long. Please start a New chat; your campaigns and drafts are not affected.");
  const meta: TurnResult["meta"] = { tools: [], usage: { input: 0, output: 0, cacheRead: 0 }, provider: "gemini" };
  const draftRef: { draft?: Draft } = {};
  const scope = await sessionScope(opts.sessionId);
  const rules = await skillsBlock(opts.userId);
  const system = systemPrompt(opts.userId, await accessOf(opts.actorId)) + await accessContext(opts.actorId) + await scopeContext(opts.userId, scope) + (rules ? `\n\n${rules}` : "") + "\n\nWeb search is not available in this chat: use read_webpage for a link the user gives (or the project website).";
  const texts: string[] = [];

  for (let step = 0; step < MAX_STEPS; step++) {
    opts.onProgress(step === 0 ? "Thinking…" : "Working on it…");
    const { res, model } = await callGemini(opts.userId, {
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: DECLS }],
      generationConfig: { maxOutputTokens: 8192 },
    });
    meta.model = model;
    meta.usage.input += res.usageMetadata?.promptTokenCount ?? 0;
    meta.usage.output += (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0);
    meta.usage.cacheRead += res.usageMetadata?.cachedContentTokenCount ?? 0;
    const cand = res.candidates?.[0];
    meta.stop = cand?.finishReason ?? res.promptFeedback?.blockReason;
    if (!cand?.content?.parts?.length) {
      texts.push(meta.stop && /SAFETY|BLOCK|PROHIBITED|RECITATION/.test(meta.stop) ? "(Gemini declined to answer this. Try rephrasing.)" : "(Gemini gave an empty answer. Please try again.)");
      break;
    }
    contents.push({ role: "model", parts: cand.content.parts }); // unchanged, keeps thought signatures
    for (const p of cand.content.parts) if (typeof p.text === "string" && !p.thought && p.text.trim()) texts.push(p.text.trim());
    const calls = cand.content.parts.filter((p: Part) => p.functionCall);
    if (!calls.length) break;

    const responses: Part[] = [];
    for (const { functionCall: fc } of calls) {
      opts.onProgress(fc.name === "read_ads_data" ? `Checking ${String(fc.args?.tool ?? "account")}…` : fc.name === "draft_operations" ? "Preparing the draft…" : `Running ${fc.name}…`);
      let out: Awaited<ReturnType<typeof runTool>>;
      try { out = await runTool(opts.userId, { name: fc.name, input: fc.args ?? {} }, draftRef, scope, opts.actorId); }
      catch (e) { out = { content: `Error: ${(e as Error).message}`.slice(0, 2000), isError: true }; }
      meta.tools.push({ name: fc.name, detail: out.detail, ok: !out.isError });
      responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response: out.isError ? { error: out.content } : { result: out.content } } });
    }
    contents.push({ role: "user", parts: responses });
    if (step === MAX_STEPS - 1) texts.push("(Stopped after many steps. Tell me how to continue.)");
  }
  if (draftRef.draft) meta.drafts = draftRef.draft;
  const text = texts.join("\n\n") || "(no reply)";
  logger.info({ sessionId: opts.sessionId, usage: meta.usage, tools: meta.tools.length, model: meta.model }, "gemini chat turn done");
  // Stored as a plain Claude-format assistant message so either engine can continue the chat.
  // Tool steps are not replayed; keep what the next turn needs to know (what was checked, what was drafted).
  const memo = [
    meta.tools.length ? `[I checked: ${meta.tools.map((x) => `${x.name}${x.detail ? ` ${x.detail}` : ""}`).join("; ").slice(0, 1500)}]` : "",
    draftRef.draft ? `[Draft prepared: ${draftRef.draft.summary}; operations: ${JSON.stringify(draftRef.draft.operations).slice(0, 20_000)}]` : "",
  ].filter(Boolean).join("\n");
  return { text, apiMessages: [{ role: "assistant", content: [{ type: "text", text: memo ? `${text}\n\n${memo}` : text }] }], meta };
}


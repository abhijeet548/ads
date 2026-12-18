/**
 * "Always talk in the ad account's currency."
 *
 * Every money value the ad platforms return is in the ad ACCOUNT's currency (INR for an Indian account),
 * but several tools labelled them "Usd" (spendUsd, dailyBudgetUsd…), which led AI replies to show "$".
 * tagCurrency() runs on every tool result (external MCP and the panel's own chat/Factory):
 *  - renames "...Usd" / "..._usd" keys to neutral names (value unchanged),
 *  - adds `currency: "<code>"` (to the object, or to each row of a list) when the account currency is known.
 * Shapes stay the same (lists stay lists), so internal callers keep working.
 */
import { db, connectedAccounts } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { decryptAccountTokens } from "../lib/tokenCrypto.js";

type Platform = "google_ads" | "meta_ads" | "linkedin_ads" | "tiktok_ads";
const PREFIX: Record<string, Platform> = { google_: "google_ads", meta_: "meta_ads", linkedin_: "linkedin_ads", tiktok_: "tiktok_ads" };

const cache = new Map<string, { at: number; value: string | null }>();
const TTL = 10 * 60 * 1000;

function findInTree(list: unknown[], id: string): { currency?: string } | undefined {
  for (const a of (list ?? []) as Array<Record<string, unknown>>) {
    if (String(a.id ?? "").replace(/^act_/, "") === id) return a as { currency?: string };
    const hit = findInTree((a.children as unknown[]) ?? [], id);
    if (hit) return hit;
  }
  return undefined;
}

/** The ad account's currency code (e.g. "INR"), from what was saved when the account was connected. */
export async function accountCurrency(userId: string, platform: Platform, accountId?: string): Promise<string | null> {
  const key = `${userId}:${platform}:${accountId ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  let value: string | null = null;
  try {
    const [acc] = await db.select().from(connectedAccounts)
      .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, platform))).limit(1);
    if (acc) {
      const meta = (acc.metadata ?? {}) as Record<string, unknown>;
      const active = String(accountId ?? acc.googleCustomerId ?? acc.metaAccountId ?? acc.tiktokAdvertiserId ?? acc.linkedinAccountUrn ?? "")
        .replace(/-/g, "").replace(/^act_/, "");
      const lists = [meta.customerAccounts, meta.adAccounts, meta.accounts, meta.advertisers].filter(Array.isArray) as unknown[][];
      for (const l of lists) {
        const a = active ? findInTree(l, active) : undefined;
        if (a?.currency) { value = String(a.currency).toUpperCase(); break; }
      }
      // One account, or all accounts share a currency: safe to use it.
      if (!value) {
        const all = new Set<string>();
        const walk = (l: unknown[]) => (l as Array<Record<string, unknown>>).forEach((a) => { if (a.currency) all.add(String(a.currency).toUpperCase()); walk((a.children as unknown[]) ?? []); });
        lists.forEach(walk);
        if (all.size === 1) value = [...all][0];
      }
      if (!value && typeof meta.currency === "string") value = meta.currency.toUpperCase();
      // Meta does not store its ad accounts at connect time: ask Graph for this one account's currency.
      if (!value && platform === "meta_ads" && active) {
        const token = decryptAccountTokens(acc).accessToken;
        if (token) {
          const u = new URL(`https://graph.facebook.com/v25.0/act_${active}`);
          u.searchParams.set("fields", "currency"); u.searchParams.set("access_token", token);
          const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
          if (r.ok) { const j = (await r.json()) as { currency?: string }; if (j.currency) value = j.currency.toUpperCase(); }
        }
      }
    }
  } catch { /* unknown currency: tagging is skipped */ }
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Called when a connection changes so a new account's currency is picked up. */
export function clearCurrencyCache(userId?: string) {
  if (!userId) { cache.clear(); return; }
  for (const k of cache.keys()) if (k.startsWith(`${userId}:`)) cache.delete(k);
}

const USD_KEY = /^(.*?)(_usd|Usd|InUsd|_in_usd)$/;

function neutral(key: string): string | null {
  const m = key.match(USD_KEY);
  if (!m || !m[1]) return null;
  return m[1];
}

function rename(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(rename);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  const src = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(src)) {
    const n = neutral(k);
    out[n && !(n in src) ? n : k] = rename(v);
  }
  return out;
}

function addCurrency(value: unknown, code: string): unknown {
  if (Array.isArray(value)) return value.map((v) => (v && typeof v === "object" && !Array.isArray(v) && !("currency" in v) ? { ...(v as object), currency: code } : v));
  if (value && typeof value === "object" && !("currency" in value)) return { ...(value as object), currency: code };
  return value;
}

/** Tool results with "$" money text or USD-labelled keys, rewritten for the account currency. */
export async function tagCurrency(userId: string, toolName: string, args: Record<string, unknown> | undefined, text: string): Promise<string> {
  const prefix = Object.keys(PREFIX).find((p) => toolName.startsWith(p));
  if (!prefix || !text) return text;
  const t = text.trimStart();
  if (!t.startsWith("{") && !t.startsWith("[")) return text;
  let json: unknown;
  try { json = JSON.parse(t); } catch { return text; }
  const accountId = (args?.customerId ?? args?.accountId ?? args?.adAccountId ?? args?.advertiserId) as string | undefined;
  const code = await accountCurrency(userId, PREFIX[prefix], accountId ? String(accountId) : undefined);
  let out = rename(json);
  if (code) out = addCurrency(out, code);
  return JSON.stringify(out, null, 2);
}

/** Platforms whose tools are placeholders (no real API calls yet): they must never return invented data. */
export const NOT_CONNECTED_PREFIXES = ["microsoft_", "amazon_", "chatgpt_"] as const;
export function notConnectedPlatform(toolName: string): string | null {
  if (toolName.startsWith("microsoft_")) return "Microsoft Ads";
  if (toolName.startsWith("amazon_")) return "Amazon Ads";
  if (toolName.startsWith("chatgpt_")) return "ChatGPT Ads";
  return null;
}

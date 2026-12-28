import { platformEnabled, platformOffMessage } from "../../lib/platformKeys.js";
import { db, connectedAccounts, agentRuns, chatSessions } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { callTool } from "../toolBridge.js";
import { logger } from "../../lib/logger.js";

/**
 * Which ad accounts one panel chat works on. Chosen when the chat starts (one, several, or the accounts of a bulk
 * sheet). The server enforces it on every tool call and every submitted operation, so a chat can never read or
 * change an account that was not picked, and chats no longer share one global "active account".
 */

export type ScopePlatform = "google_ads" | "meta_ads";
export interface ScopeAccount { platform: ScopePlatform; id: string; name?: string; currency?: string }
export interface ChatScope { mode: "accounts" | "bulk"; accounts: ScopeAccount[]; bulk?: { fileId: string; name: string; rows: number; mapping?: string[] } }

export const MAX_SCOPE_ACCOUNTS = 50;

export interface WorkspaceAccount extends ScopeAccount { manager?: string; managerName?: string; isTest?: boolean }

/** Normalises an account id: Google 10 digits (no dashes), Meta act_<digits>. */
export function normId(platform: ScopePlatform, id: unknown): string {
  const s = String(id ?? "").trim();
  if (platform === "google_ads") return s.replace(/[-\s]/g, "");
  const d = s.replace(/^act_/i, "");
  return /^\d+$/.test(d) ? `act_${d}` : s;
}

const flatten = (list: any[]): any[] => list.flatMap((a) => [a, ...flatten(a?.children ?? [])]);

/**
 * Google manager accounts (MCCs) of the workspace. Chat never lists them (Google makes campaigns only in client
 * accounts); the chat's account picker uses this to explain why a searched number is not there.
 */
export async function listManagerAccounts(userId: string): Promise<{ id: string; name: string; managerName?: string }[]> {
  const rows = await db.select({ metadata: connectedAccounts.metadata }).from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")));
  const out = new Map<string, { id: string; name: string; managerName?: string }>();
  for (const r of rows) for (const a of flatten(((r.metadata as any)?.customerAccounts ?? []) as any[])) {
    if (!a?.id || !a.isManager) continue;
    const id = normId("google_ads", a.id);
    if (!out.has(id)) out.set(id, { id, name: a.name ?? id, managerName: a.parentName });
  }
  return [...out.values()];
}

const acctCache = new Map<string, { at: number; list: WorkspaceAccount[] }>();
/** Why a connected platform's accounts could not be listed (shown in the account picker). */
export const accountWarnings = new Map<string, string[]>();

/** Every client account the workspace can use (Google client accounts under all MCCs + Meta ad accounts). */
export async function listWorkspaceAccounts(userId: string, fresh = false): Promise<WorkspaceAccount[]> {
  const hit = acctCache.get(userId);
  if (!fresh && hit && Date.now() - hit.at < 5 * 60_000) return hit.list;
  const rows = await db.select({ platform: connectedAccounts.platform, metadata: connectedAccounts.metadata })
    .from(connectedAccounts).where(eq(connectedAccounts.userId, userId));
  const out: WorkspaceAccount[] = [];
  const seen = new Set<string>();
  const warn: string[] = [];
  for (const r of rows) {
    if (!platformEnabled(r.platform)) { warn.push(platformOffMessage(r.platform)); continue; }
    if (r.platform === "google_ads") {
      const all = flatten(((r.metadata as any)?.customerAccounts ?? []) as any[]);
      for (const a of all) {
        if (!a?.id || a.isManager) continue; // campaigns live in client accounts only
        const id = normId("google_ads", a.id);
        if (seen.has(`g:${id}`)) continue; seen.add(`g:${id}`);
        out.push({ platform: "google_ads", id, name: a.name ?? id, currency: a.currency, manager: a.parentId, managerName: a.parentName, isTest: !!a.isTest });
      }
    }
    if (r.platform === "meta_ads") {
      const res = await callTool({ userId, allowGoLive: false }, "meta_list_ad_accounts", {}).catch((e) => { logger.warn({ err: (e as Error).message }, "meta accounts for chat scope"); return null; });
      if (!res?.ok) warn.push(`Meta ad accounts could not be loaded: ${String(res?.text ?? "no answer").split("\n\nTechnical details:")[0].replace(/^Meta Ads: /, "")}`);
      const list = res?.ok ? (Array.isArray(res.json) ? res.json : (res.json as any)?.accounts ?? (res.json as any)?.data ?? []) : [];
      for (const a of list as any[]) {
        const id = normId("meta_ads", a.id ?? a.account_id);
        if (!id || seen.has(`m:${id}`)) continue; seen.add(`m:${id}`);
        out.push({ platform: "meta_ads", id, name: a.name ?? id, currency: a.currency, managerName: a.business?.name ?? a.businessName });
      }
    }
  }
  acctCache.set(userId, { at: Date.now(), list: out });
  accountWarnings.set(userId, warn);
  return out;
}

/** Checks a requested scope against the workspace's accounts. Returns the cleaned scope or the problems. */
export async function validateScope(userId: string, input: unknown): Promise<{ scope?: ChatScope; error?: string }> {
  const s = input as Partial<ChatScope> | null;
  if (!s || (s.mode !== "accounts" && s.mode !== "bulk")) return { error: "Choose a mode: accounts or bulk sheet." };
  const raw = Array.isArray(s.accounts) ? s.accounts : [];
  if (s.mode === "accounts" && !raw.length) return { error: "Tick at least one ad account." };
  if (raw.length > MAX_SCOPE_ACCOUNTS && s.mode === "accounts") return { error: `At most ${MAX_SCOPE_ACCOUNTS} accounts per chat. For more, use Bulk sheet mode.` };
  const known = await listWorkspaceAccounts(userId);
  const accounts: ScopeAccount[] = []; const unknown: string[] = [];
  for (const a of raw) {
    const platform = a?.platform === "meta_ads" ? "meta_ads" : a?.platform === "google_ads" ? "google_ads" : null;
    if (!platform) { unknown.push(String(a?.id)); continue; }
    const id = normId(platform, a.id);
    const k = known.find((x) => x.platform === platform && x.id === id) ?? (await listWorkspaceAccounts(userId, true)).find((x) => x.platform === platform && x.id === id);
    if (!k) { unknown.push(id); continue; }
    if (!accounts.some((x) => x.platform === platform && x.id === id)) accounts.push({ platform, id, name: k.name, currency: k.currency });
  }
  if (unknown.length) return { error: `These accounts are not connected to this workspace (or are manager accounts): ${unknown.slice(0, 10).join(", ")}` };
  return { scope: { mode: s.mode, accounts, ...(s.mode === "bulk" && s.bulk ? { bulk: s.bulk } : {}) } };
}

export async function sessionScope(sessionId: string): Promise<ChatScope | null> {
  const [s] = await db.select({ scope: chatSessions.scope }).from(chatSessions).where(eq(chatSessions.id, sessionId)).limit(1);
  return (s?.scope as ChatScope | null) ?? null;
}

/** Plain text for the AI: which accounts this chat covers and the rules that come with it. */
export function scopePrompt(scope: ChatScope | null): string {
  if (!scope) return "";
  const lines = scope.accounts.map((a) => `- ${a.platform === "google_ads" ? "Google Ads" : "Meta Ads"} ${a.id}${a.name ? ` "${a.name}"` : ""}${a.currency ? ` (${a.currency})` : ""}`);
  return `\n\nACCOUNTS OF THIS CHAT (chosen by the user; the server blocks every other account):
${lines.join("\n")}
- Always pass the account explicitly: Google tools customerId (10 digits), Meta tools accountId (act_…), and adAccountId in every create brief..
- Work only on these accounts. If the user asks about another account, tell them to change the chat's accounts (Accounts button at the top).
- Before proposing a new campaign, list the account's existing campaigns (google_list_campaigns / meta_list_campaigns) and check Campaign Factory runs: if a similar campaign already exists (same project/product, type and location), say so and propose an edit or optimize of it instead. Only create a second one when the user clearly confirms; then set brief.allowDuplicate=true.
- Every campaign in these accounts is managed, however it was made (by hand in Google/Meta, another agency tool, or this panel): they are imported into Campaign Factory automatically (factory runs with kind "import"). To change or optimise one of them, find its runId with factory_runs / factory_list_runs and draft an edit or optimize — never build a new copy.
- For several accounts, prepare one operation per account and campaign, each with its own adAccountId and that account's currency.${scope.mode === "bulk" ? `\n- This is a BULK SHEET chat (${scope.bulk?.name ?? "sheet"}, ${scope.bulk?.rows ?? "?"} rows). The sheet was checked by the system; help the user fix red rows. Rows are submitted from the sheet preview, not retyped.` : ""}`;
}

const GOOGLE_ACCOUNT_FREE = new Set(["google_list_accounts"]);
const META_ACCOUNT_ARGS = ["accountId", "adAccountId", "ad_account_id"];

/**
 * Enforces the chat's accounts on one tool call. Returns args to use (the single Google account is filled in when
 * missing) or a plain error the AI can act on.
 */
export async function checkToolScope(userId: string, scope: ChatScope | null | undefined, tool: string, args: Record<string, unknown>): Promise<{ args: Record<string, unknown> } | { error: string }> {
  if (!scope) return { args };
  const g = scope.accounts.filter((a) => a.platform === "google_ads").map((a) => a.id);
  const m = scope.accounts.filter((a) => a.platform === "meta_ads").map((a) => a.id);
  const list = (ids: string[]) => ids.slice(0, 12).join(", ") + (ids.length > 12 ? ` … (${ids.length})` : "");
  const next = { ...args };


  if (tool.startsWith("google_") && !GOOGLE_ACCOUNT_FREE.has(tool)) {
    if (!g.length) return { error: "This chat has no Google Ads account. Add one with the Accounts button at the top of the chat." };
    const cid = next.customerId == null || next.customerId === "" ? "" : normId("google_ads", next.customerId);
    if (!cid) {
      if (g.length === 1) next.customerId = g[0];
      else return { error: `This chat covers ${g.length} Google accounts: pass customerId (one of ${list(g)}).` };
    } else if (!g.includes(cid)) return { error: `Account ${cid} is not part of this chat (Google accounts here: ${list(g)}). Ask the user to add it with the Accounts button.` };
    else next.customerId = cid;
  }

  if (tool.startsWith("meta_")) {
    for (const k of META_ACCOUNT_ARGS) {
      if (next[k] == null || next[k] === "") continue;
      const id = normId("meta_ads", next[k]);
      if (!m.includes(id)) return { error: `Meta account ${id} is not part of this chat (Meta accounts here: ${m.length ? list(m) : "none"}). Ask the user to add it with the Accounts button.` };
    }
    if (tool === "meta_list_campaigns" && !next.accountId && m.length === 1) next.accountId = m[0];
  }

  if (tool === "factory_submit_operations") {
    const ops = Array.isArray(next.operations) ? (next.operations as Record<string, any>[]) : [];
    const problems = await checkOperationsScope(userId, scope, ops);
    if (problems.length) return { error: `Not submitted. ${problems.join(" ")}` };
  }
  return { args: next };
}

const isMetaType = (t: unknown) => /^meta_/i.test(String(t ?? ""));

/** Every operation must target an account of this chat. Fills the account when the chat has exactly one of that platform. */
export async function checkOperationsScope(userId: string, scope: ChatScope | null | undefined, ops: Record<string, any>[]): Promise<string[]> {
  if (!scope) return [];
  const problems: string[] = [];
  const byPlat = (p: ScopePlatform) => scope.accounts.filter((a) => a.platform === p).map((a) => a.id);
  const runIds = ops.flatMap((o) => (o?.type === "edit" || o?.type === "optimize") && o.runId ? [String(o.runId)] : []);
  const runs = runIds.length ? await db.select({ id: agentRuns.id, adAccountId: agentRuns.adAccountId, platform: agentRuns.platform }).from(agentRuns)
    .where(and(eq(agentRuns.userId, userId), inArray(agentRuns.id, runIds))) : [];
  ops.forEach((o, i) => {
    const n = i + 1;
    if (o?.type === "create" && o.brief && typeof o.brief === "object") {
      const plat: ScopePlatform = isMetaType(o.brief.campaignType) ? "meta_ads" : "google_ads";
      const ids = byPlat(plat);
      if (!o.brief.adAccountId) {
        if (ids.length === 1) o.brief.adAccountId = ids[0];
        else { problems.push(`Operation ${n}: say which ${plat === "meta_ads" ? "Meta" : "Google"} account (adAccountId; this chat has ${ids.length}).`); return; }
      }
      const id = normId(plat, o.brief.adAccountId);
      if (!ids.includes(id)) { problems.push(`Operation ${n}: account ${id} is not part of this chat.`); return; }
      o.brief.adAccountId = id;
      const acc = scope.accounts.find((a) => a.platform === plat && a.id === id);
      if (acc?.currency) {
        if (!o.brief.currency) o.brief.currency = acc.currency;
        else if (String(o.brief.currency).toUpperCase() !== acc.currency.toUpperCase()) problems.push(`Operation ${n}: account ${id} uses ${acc.currency}, but the brief says ${o.brief.currency}.`);
      }
    } else if (o?.type === "edit" || o?.type === "optimize") {
      const r = runs.find((x) => x.id === String(o.runId));
      if (!r) { problems.push(`Operation ${n}: unknown runId ${o.runId}.`); return; }
      const plat = (r.platform === "meta_ads" ? "meta_ads" : "google_ads") as ScopePlatform;
      if (r.adAccountId && !byPlat(plat).includes(normId(plat, r.adAccountId))) problems.push(`Operation ${n}: that campaign is in account ${r.adAccountId}, which is not part of this chat.`);
    } else if (o?.type === "import") {
      const plat = (o.platform === "meta_ads" ? "meta_ads" : "google_ads") as ScopePlatform;
      const ids = byPlat(plat);
      if (!o.adAccountId) { if (ids.length === 1) o.adAccountId = ids[0]; else { problems.push(`Operation ${n}: say which account to import (adAccountId).`); return; } }
      if (!ids.includes(normId(plat, o.adAccountId))) problems.push(`Operation ${n}: account ${o.adAccountId} is not part of this chat.`);
    }
  });
  return problems;
}

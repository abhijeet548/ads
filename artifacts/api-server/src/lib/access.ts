import { db, users, agentRuns } from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * Per-person access (Team page): which ad platforms, and optionally which ad accounts, a team member may use.
 * Stored on users.access. null = everything (owners, admins, and members created before access existed).
 * Enforced on the server at every entry point: panel chat tools (toolBridge), the Claude connector (MCP), the chat's
 * account picker, campaign submissions, and every campaign list / action in Campaigns.
 */
export const ACCESS_PLATFORMS = ["google_ads", "meta_ads", "linkedin_ads", "tiktok_ads", "microsoft_ads", "amazon_ads", "chatgpt_ads"] as const;
export type AccessPlatform = (typeof ACCESS_PLATFORMS)[number];
export const PLATFORM_LABEL: Record<AccessPlatform, string> = {
  google_ads: "Google Ads", meta_ads: "Meta Ads", linkedin_ads: "LinkedIn Ads", tiktok_ads: "TikTok Ads",
  microsoft_ads: "Microsoft Ads", amazon_ads: "Amazon Ads", chatgpt_ads: "ChatGPT Ads",
};

/** Stored form. accounts[platform] missing or empty = all accounts of that platform. */
export interface AccessSpec { platforms: AccessPlatform[]; accounts?: Partial<Record<AccessPlatform, string[]>> }
export type Access = { full: true } | { full: false; spec: AccessSpec };

export const TOOL_PREFIX: Record<string, AccessPlatform> = {
  google_: "google_ads", meta_: "meta_ads", linkedin_: "linkedin_ads", tiktok_: "tiktok_ads",
  microsoft_: "microsoft_ads", amazon_: "amazon_ads", chatgpt_: "chatgpt_ads",
};
export function toolPlatform(tool: string): AccessPlatform | null {
  for (const [p, plat] of Object.entries(TOOL_PREFIX)) if (tool.startsWith(p)) return plat;
  if (tool === "generate_looker_studio_link") return "google_ads";
  return null;
}

export function normAccount(platform: string, id: unknown): string {
  const s = String(id ?? "").trim();
  if (platform === "google_ads") return s.replace(/[-\s]/g, "");
  if (platform === "meta_ads") { const d = s.replace(/^act_/i, ""); return /^\d+$/.test(d) ? `act_${d}` : s; }
  return s;
}

/** Cleans what the Team page sends. Returns null for "everything". */
export function cleanAccess(input: unknown): AccessSpec | null {
  if (input == null || input === "all") return null;
  const raw = input as Partial<AccessSpec>;
  const platforms = (Array.isArray(raw.platforms) ? raw.platforms : []).filter((p): p is AccessPlatform => (ACCESS_PLATFORMS as readonly string[]).includes(String(p)));
  const accounts: Partial<Record<AccessPlatform, string[]>> = {};
  for (const p of platforms) {
    const list = (raw.accounts as Record<string, unknown> | undefined)?.[p];
    if (Array.isArray(list) && list.length) accounts[p] = [...new Set(list.map((x) => normAccount(p, x)).filter(Boolean))].slice(0, 500);
  }
  return { platforms: [...new Set(platforms)], accounts };
}

const cache = new Map<string, { at: number; access: Access }>();
export function forgetAccess(userId: string) { cache.delete(userId); }

/** The person's access. Owners (no team owner) always have everything. */
export async function accessOf(actorId: string | undefined | null): Promise<Access> {
  if (!actorId) return { full: true };
  const hit = cache.get(actorId);
  if (hit && Date.now() - hit.at < 30_000) return hit.access;
  const [u] = await db.select({ owner: users.teamOwnerId, access: users.access }).from(users).where(eq(users.id, actorId)).limit(1);
  const spec = u?.owner ? cleanAccess(u.access) : null;
  const access: Access = spec ? { full: false, spec } : { full: true };
  cache.set(actorId, { at: Date.now(), access });
  return access;
}

export function platformAllowed(a: Access, platform: string | null | undefined): boolean {
  if (a.full || !platform) return true;
  return (a.spec.platforms as string[]).includes(platform);
}

export function accountAllowed(a: Access, platform: string | null | undefined, id: unknown): boolean {
  if (a.full) return true;
  if (!platform || !platformAllowed(a, platform)) return !platform; // unknown platform: nothing to check
  const list = a.spec.accounts?.[platform as AccessPlatform];
  if (!list?.length) return true;
  return list.includes(normAccount(platform, id));
}

/** Accounts of one platform the person is limited to (undefined = all of that platform). */
export function accountList(a: Access, platform: AccessPlatform): string[] | undefined {
  if (a.full) return undefined;
  const l = a.spec.accounts?.[platform];
  return l?.length ? l : undefined;
}

export function accessSummary(a: Access): string {
  if (a.full) return "all platforms and accounts";
  if (!a.spec.platforms.length) return "no ad platforms";
  return a.spec.platforms.map((p) => {
    const l = a.spec.accounts?.[p];
    return `${PLATFORM_LABEL[p]}${l?.length ? ` (accounts ${l.slice(0, 8).join(", ")}${l.length > 8 ? " …" : ""})` : " (all accounts)"}`;
  }).join("; ");
}

const ACCOUNT_ARGS: Record<string, string[]> = {
  google_ads: ["customerId", "customer_id"],
  meta_ads: ["accountId", "adAccountId", "ad_account_id"],
};
/** Account-wide listing tools: blocked when the person is limited to some accounts (they would show all of them). */
const LIST_ALL = new Set(["google_list_accounts", "google_switch_account", "meta_list_ad_accounts"]);

/**
 * Checks one tool call. Returns a plain refusal the AI can repeat to the person, or null when allowed.
 * `activeAccount` is the account a Google tool falls back to when no customerId is passed.
 */
export function checkToolAccess(a: Access, tool: string, args: Record<string, unknown>, activeAccount?: string | null): string | null {
  if (a.full) return null;
  const plat = toolPlatform(tool);
  if (!plat) return null;
  if (!platformAllowed(a, plat)) return `No access: you can't use ${PLATFORM_LABEL[plat]}. Your access: ${accessSummary(a)}. The account owner can change it on the Team page.`;
  const limited = accountList(a, plat);
  if (!limited) return null;
  if (LIST_ALL.has(tool)) return `You can use only these ${PLATFORM_LABEL[plat]} accounts: ${limited.join(", ")}. Pass one of them explicitly.`;
  const keys = ACCOUNT_ARGS[plat] ?? [];
  const given = keys.map((k) => args[k]).filter((v) => v != null && v !== "");
  if (!given.length) {
    if (plat === "google_ads" && activeAccount && limited.includes(normAccount(plat, activeAccount))) return null;
    return `Say which ${PLATFORM_LABEL[plat]} account (${keys[0]}); you can use only: ${limited.join(", ")}.`;
  }
  for (const v of given) if (!limited.includes(normAccount(plat, v))) return `No access to ${PLATFORM_LABEL[plat]} account ${normAccount(plat, v)}. You can use only: ${limited.join(", ")}.`;
  return null;
}

/** Campaign rows (runs): allowed when their platform and ad account are allowed. */
export function runAllowed(a: Access, run: { platform?: string | null; adAccountId?: string | null }): boolean {
  if (a.full) return true;
  if (!platformAllowed(a, run.platform)) return false;
  return !run.adAccountId || accountAllowed(a, run.platform, run.adAccountId);
}

const platOfType = (t: unknown) => (/^meta_/i.test(String(t ?? "")) ? "meta_ads" : "google_ads");

/** Every create/edit/optimize/import operation must be on an allowed platform + account. Returns problems. */
export async function checkOperationsAccess(a: Access, workspaceId: string, ops: Record<string, any>[]): Promise<string[]> {
  if (a.full) return [];
  const problems: string[] = [];
  for (const [i, o] of ops.entries()) {
    const n = i + 1;
    if (o?.type === "create" || o?.type === "import") {
      const b = o.brief ?? o;
      const plat = o.platform ?? platOfType(b?.campaignType);
      if (!platformAllowed(a, plat)) { problems.push(`Operation ${n}: no access to ${PLATFORM_LABEL[plat as AccessPlatform] ?? plat}.`); continue; }
      const acc = b?.adAccountId ?? o.adAccountId ?? o.customerId ?? o.accountId;
      const limited = accountList(a, plat as AccessPlatform);
      if (limited && !acc) { problems.push(`Operation ${n}: say which account (you can use only ${limited.join(", ")}).`); continue; }
      if (acc && !accountAllowed(a, plat, acc)) problems.push(`Operation ${n}: no access to account ${normAccount(plat, acc)}.`);
    } else if ((o?.type === "edit" || o?.type === "optimize") && o.runId) {
      const [r] = await db.select({ userId: agentRuns.userId, platform: agentRuns.platform, adAccountId: agentRuns.adAccountId }).from(agentRuns).where(eq(agentRuns.id, String(o.runId))).limit(1);
      if (r && r.userId === workspaceId && !runAllowed(a, r)) problems.push(`Operation ${n}: no access to that campaign's account.`);
    }
  }
  return problems;
}

/** Team access, told to the AI so it never suggests a platform or account the person may not use. */
export async function accessContext(actorId?: string): Promise<string> {
  const a = await accessOf(actorId);
  if (a.full) return "";
  return `\n\nTEAM ACCESS (this person): ${accessSummary(a)}. Work, suggest and talk ONLY about these platforms/accounts. Do not offer, recommend or mention campaign types, tools or accounts of other platforms (e.g. no Meta Leads if Meta is not listed). If they ask for another platform, say simply that their access does not include it and the account owner can change it on the Team page.`;
}


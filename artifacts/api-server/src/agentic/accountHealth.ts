import { pool } from "@workspace/db";
import { googleAdsFetch } from "../lib/googleGate.js";
import { logger } from "../lib/logger.js";
import { getFreshGoogleAccessToken } from "../lib/googleToken.js";
import { accessOf, accountAllowed, platformAllowed } from "../lib/access.js";
import { platformEnabled } from "../lib/platformKeys.js";
import { emailPerson } from "./emailAlerts.js";
import { panelUrl } from "../lib/mailer.js";
import { callTool } from "./toolBridge.js";
import { appealOutcomes, ensureAppealTables, refreshSuspendedFacts } from "./appeals.js";
import { ensureAppealFixTables } from "./appealFix.js";

/**
 * Ad account status (suspended / cancelled / closed), for every account the workspace's Google login can reach.
 * One customer_client query per manager account gives the status of all its client accounts (fast: no per-account calls).
 * Status checked every hour (so the log says when, to the hour) and on "Check now"; account health every 6 hours. "In use" = the account has campaigns in the panel: those come first,
 * show in the bell and send one email when they become suspended. Members see only accounts they may use.
 */
const EVERY_MS = 3600_000;          // status (one cheap call per manager account)
const HEALTH_EVERY_MS = 6 * 3600_000; // tracking / policy health (a few calls per in-use account)
const API = "https://googleads.googleapis.com/v26";
export const STATUS_WORDS: Record<string, string> = {
  SUSPENDED: "Suspended by Google", CANCELED: "Cancelled (closed)", CLOSED: "Closed", ENABLED: "Active",
  NEW: "New in the MCC", REMOVED: "No longer seen in the MCC",
};
let started = false;
const running = new Set<string>();

export async function ensureAccountStatusTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ad_account_status (
      workspace_id VARCHAR(36) NOT NULL, platform VARCHAR(30) NOT NULL, account_id VARCHAR(40) NOT NULL,
      name VARCHAR(300), status VARCHAR(30) NOT NULL, manager_id VARCHAR(40),
      changed_at TIMESTAMP NOT NULL DEFAULT NOW(), checked_at TIMESTAMP NOT NULL DEFAULT NOW(),
      PRIMARY KEY (workspace_id, platform, account_id)
    );
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS since_first_check BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS note VARCHAR(500);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS note_by VARCHAR(255);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS note_at TIMESTAMP;
    CREATE TABLE IF NOT EXISTS ad_account_status_log (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, platform VARCHAR(30) NOT NULL, account_id VARCHAR(40) NOT NULL,
      name VARCHAR(300), from_status VARCHAR(30) NOT NULL, to_status VARCHAR(30) NOT NULL,
      seen_at TIMESTAMP NOT NULL DEFAULT NOW(), prev_check_at TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS ad_account_status_log_ws_idx ON ad_account_status_log (workspace_id, seen_at DESC);
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS health JSONB;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS health_at TIMESTAMP;
    ALTER TABLE ad_account_status ADD COLUMN IF NOT EXISTS manager_name VARCHAR(300);
    ALTER TABLE ad_account_status_log ADD COLUMN IF NOT EXISTS manager_id VARCHAR(40);
    ALTER TABLE ad_account_status_log ADD COLUMN IF NOT EXISTS manager_name VARCHAR(300);
  `);
  await ensureAppealTables();
  await ensureAppealFixTables();
}

export function startAccountHealth() {
  if (started) return;
  started = true;
  void ensureAccountStatusTable().then(() => checkAllWorkspaces()).catch((e) => logger.error({ err: e }, "account status start"));
  setInterval(() => void checkAllWorkspaces(), 10 * 60_000).unref();   // each workspace is re-checked when 1 h old
}

async function checkAllWorkspaces() {
  const { rows } = await pool.query<{ user_id: string; last: Date | null }>(
    `SELECT c.user_id, (SELECT MAX(checked_at) FROM ad_account_status s WHERE s.workspace_id = c.user_id AND s.platform = 'google_ads') AS last
     FROM connected_accounts c WHERE c.platform = 'google_ads'`);
  for (const r of rows) {
    if (r.last && Date.now() - new Date(r.last).getTime() < EVERY_MS) continue;
    await checkWorkspace(r.user_id).catch((e) => logger.warn({ err: (e as Error).message, ws: r.user_id }, "account status check failed"));
  }
}

/** Reads every reachable Google account's status and stores it. Returns how many accounts were checked. */
export async function checkWorkspace(workspaceId: string, manual = false): Promise<{ checked: number; error?: string }> {
  if (running.has(workspaceId)) return { checked: 0, error: "A check is already running." };
  // Gentle on Google: a manual check at most every 15 minutes (only reads; about one call per manager account).
  if (manual) {
    const { rows: l } = await pool.query<{ last: Date | null }>(`SELECT MAX(checked_at) AS last FROM ad_account_status WHERE workspace_id = $1`, [workspaceId]);
    const ago = l[0]?.last ? Date.now() - new Date(l[0].last).getTime() : Infinity;
    if (ago < 15 * 60_000) return { checked: 0, error: `Checked ${Math.round(ago / 60_000)} min ago. Next manual check in ${Math.ceil((15 * 60_000 - ago) / 60_000)} min (keeps Google calls low).` };
  }
  if (!platformEnabled("google_ads")) return { checked: 0, error: "Google Ads is switched off in Administration." };
  running.add(workspaceId);
  try {
    const { rows } = await pool.query(`SELECT user_id AS "userId", access_token AS "accessToken", refresh_token AS "refreshToken",
      token_expires_at AS "tokenExpiresAt", metadata FROM connected_accounts WHERE user_id = $1 AND platform = 'google_ads' LIMIT 1`, [workspaceId]);
    if (!rows[0]) return { checked: 0, error: "Google Ads is not connected." };
    const tok = await getFreshGoogleAccessToken(rows[0]);
    if (!tok) return { checked: 0, error: "The Google login needs a reconnect (Ad accounts page)." };
    const H = (login: string) => ({ Authorization: `Bearer ${tok}`, "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "", "Content-Type": "application/json", "login-customer-id": login });
    const top: { id: string; isManager?: boolean; name?: string }[] = (rows[0].metadata?.customerAccounts ?? []).map((a: any) => ({ id: String(a.id).replace(/-/g, ""), isManager: !!a.isManager, name: a.name ?? undefined }));
    const mgrName = new Map(top.map((t) => [t.id, t.name ?? null]));
    const readOk = new Set<string>(); // managers Google answered this time (only their missing accounts count as removed)
    const seen = new Map<string, { name: string | null; status: string; manager: string }>();
    for (const t of top) {
      const query = t.isManager
        ? "SELECT customer_client.id, customer_client.descriptive_name, customer_client.status, customer_client.manager FROM customer_client WHERE customer_client.level <= 10"
        : "SELECT customer.id, customer.descriptive_name, customer.status FROM customer";
      const r = await googleAdsFetch(`${API}/customers/${t.id}/googleAds:search`, { method: "POST", headers: H(t.id), body: JSON.stringify({ query }) }).then((x) => x.json()).catch(() => null) as any;
      if (!r || r.error) { logger.warn({ id: t.id, err: JSON.stringify(r?.error ?? "no answer").slice(0, 200) }, "account status: manager not readable"); continue; }
      readOk.add(t.id);
      for (const x of r.results ?? []) {
        const c = x.customerClient ?? x.customer;
        if (!c || c.manager) continue;   // manager accounts run no campaigns
        const id = String(c.id);
        // An account under several managers: keep the first answer (status is the same).
        if (!seen.has(id)) seen.set(id, { name: c.descriptiveName ?? null, status: String(c.status ?? "UNKNOWN"), manager: t.id });
      }
    }
    if (!seen.size) return { checked: 0, error: "Google gave no account list (check the Google login on the Ad accounts page)." };
    const { rows: prev } = await pool.query<{ account_id: string; status: string; checked_at: Date; name: string | null; manager_id: string | null }>(`SELECT account_id, status, checked_at, name, manager_id FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads'`, [workspaceId]);
    const before = new Map(prev.map((p) => [p.account_id, p.status]));
    const lastCheck = new Map(prev.map((p) => [p.account_id, p.checked_at]));
    const ids = [...seen.keys()];
    await pool.query(
      `INSERT INTO ad_account_status (workspace_id, platform, account_id, name, status, manager_id, changed_at, checked_at)
       SELECT $1, 'google_ads', a.id, a.name, a.status, a.manager, NOW(), NOW()
       FROM UNNEST($2::text[], $3::text[], $4::text[], $5::text[]) AS a(id, name, status, manager)
       ON CONFLICT (workspace_id, platform, account_id) DO UPDATE SET name = EXCLUDED.name, manager_id = EXCLUDED.manager_id, checked_at = NOW(),
         manager_name = NULL,
         changed_at = CASE WHEN ad_account_status.status <> EXCLUDED.status THEN NOW() ELSE ad_account_status.changed_at END,
         since_first_check = CASE WHEN ad_account_status.status <> EXCLUDED.status THEN FALSE ELSE ad_account_status.since_first_check END,
         status = EXCLUDED.status`,
      [workspaceId, ids, ids.map((i) => seen.get(i)!.name), ids.map((i) => seen.get(i)!.status), ids.map((i) => seen.get(i)!.manager)]);
    await pool.query(`UPDATE ad_account_status s SET manager_name = m.n FROM UNNEST($2::text[], $3::text[]) AS m(id, n) WHERE s.workspace_id = $1 AND s.manager_id = m.id`,
      [workspaceId, [...mgrName.keys()], [...mgrName.values()].map((n) => n ?? "")]);
    // History: every status change seen between two checks (the first check only records what is there),
    // accounts new in an MCC, and accounts gone from an MCC that answered (unlinked / moved out).
    const prevCheck = prev.reduce<Date | null>((m, r) => (!m || r.checked_at > m ? r.checked_at : m), null);
    const log: { id: string; name: string | null; f: string; t: string; p: Date | null; mgr: string | null }[] = [];
    for (const i of ids) {
      const now = seen.get(i)!;
      if (before.has(i) && before.get(i) !== now.status) log.push({ id: i, name: now.name, f: before.get(i)!, t: now.status, p: lastCheck.get(i) ?? null, mgr: now.manager });
      else if (!before.has(i) && prev.length) log.push({ id: i, name: now.name, f: "NEW", t: now.status, p: prevCheck, mgr: now.manager });
    }
    const gone = prev.filter((r) => !seen.has(r.account_id) && r.status !== "REMOVED" && r.manager_id && readOk.has(r.manager_id));
    for (const r of gone) log.push({ id: r.account_id, name: r.name, f: r.status, t: "REMOVED", p: r.checked_at, mgr: r.manager_id });
    if (gone.length) await pool.query(`UPDATE ad_account_status SET status = 'REMOVED', changed_at = NOW(), since_first_check = FALSE, checked_at = NOW() WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = ANY($2::text[])`,
      [workspaceId, gone.map((r) => r.account_id)]);
    const changed = log.filter((l) => l.f !== "NEW" && l.t !== "REMOVED").map((l) => l.id);
    if (log.length) await pool.query(
      `INSERT INTO ad_account_status_log (workspace_id, platform, account_id, name, from_status, to_status, prev_check_at, manager_id, manager_name)
       SELECT $1, 'google_ads', a.id, a.name, a.f, a.t, a.p, a.m, NULLIF(a.mn, '') FROM UNNEST($2::text[], $3::text[], $4::text[], $5::text[], $6::timestamp[], $7::text[], $8::text[]) AS a(id, name, f, t, p, m, mn)`,
      [workspaceId, log.map((l) => l.id), log.map((l) => l.name), log.map((l) => l.f), log.map((l) => l.t), log.map((l) => l.p), log.map((l) => l.mgr), log.map((l) => (l.mgr && mgrName.get(l.mgr)) || "")]);
    // Newly suspended / active again, for accounts that have campaigns in the panel: one email to the owner and members who may use them.
    const fresh = changed.filter((i) => seen.get(i)!.status === "SUSPENDED");
    const back = changed.filter((i) => seen.get(i)!.status === "ENABLED" && before.get(i) === "SUSPENDED");
    if (fresh.length) await alertAccounts(workspaceId, fresh, seen, "suspended");
    if (back.length) await alertAccounts(workspaceId, back, seen, "active");
    // Appeals: a sent appeal of an account active again is won (Account status → Appeals).
    await appealOutcomes(workspaceId, changed.filter((i) => seen.get(i)!.status === "ENABLED" && before.get(i) === "SUSPENDED")).catch((e) => logger.warn({ err: (e as Error).message }, "appeal outcomes failed"));
    const { rows: hl } = await pool.query<{ last: Date | null }>(`SELECT MAX(health_at) AS last FROM ad_account_status WHERE workspace_id = $1`, [workspaceId]);
    if (manual || !hl[0]?.last || Date.now() - new Date(hl[0].last).getTime() > HEALTH_EVERY_MS - 5 * 60_000)
      await checkHealth(workspaceId, ids.filter((i) => seen.get(i)!.status === "ENABLED"), seen).catch((e) => logger.warn({ err: (e as Error).message }, "account health check failed"));
    // Priority list of the Appeals tab: spend (90 days) + websites of a few suspended accounts per check.
    const facts = await refreshSuspendedFacts(workspaceId).catch((e) => { logger.warn({ err: (e as Error).message }, "appeal facts failed"); return 0; });
    logger.info({ ws: workspaceId, checked: ids.length, newlySuspended: fresh.length, logged: log.length, appealFacts: facts }, "Account status checked");
    return { checked: ids.length };
  } finally { running.delete(workspaceId); }
}

export type Health = {
  tracking?: { enabledActions: number; primaryActions: number; conversions30d: number; spend30?: number | null } | null;
  policy?: { disapproved: number; limited: number; examples: { campaign: string; topics: string[]; status: string }[] } | null;
};

/** Active accounts that have campaigns in the panel: conversion tracking + disapproved / limited ads (read only). */
async function checkHealth(workspaceId: string, activeIds: string[], seen: Map<string, { name: string | null }>) {
  const used = await inUseIds(workspaceId);
  const ids = activeIds.filter((i) => used.has(i));
  const ctx = { userId: workspaceId, allowGoLive: false };
  const newlyDisapproved: string[] = [];
  for (const id of ids) {
    const [t, p, d] = await Promise.all([
      callTool(ctx, "google_get_tracking_health", { customerId: id }).catch(() => null),
      callTool(ctx, "google_get_policy_issues", { customerId: id }).catch(() => null),
      callTool(ctx, "google_get_daily_stats", { customerId: id, days: 30 }).catch(() => null),
    ]);
    const spend30 = d?.ok ? ((d.json as any)?.rows ?? []).reduce((a: number, r: any) => a + Number(r.spend ?? 0), 0) : null;
    const tj = t?.ok ? (t.json as any) : null, pj = p?.ok ? (p.json as any) : null;
    const health: Health = {
      tracking: tj ? { enabledActions: Number(tj.enabledActions ?? 0), primaryActions: Number(tj.primaryActions ?? 0), conversions30d: Number(tj.conversions30d ?? 0), spend30: spend30 === null ? null : Math.round(spend30) } : null,
      policy: pj ? { disapproved: Number(pj.disapproved ?? 0), limited: Number(pj.limited ?? 0),
        examples: (pj.ads ?? []).slice(0, 5).map((a: any) => ({ campaign: String(a.campaign ?? ""), topics: (a.topics ?? []).slice(0, 3), status: String(a.approval_status ?? "") })) } : null,
    };
    const { rows: prev } = await pool.query<{ health: Health | null }>(`SELECT health FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`, [workspaceId, id]);
    if ((health.policy?.disapproved ?? 0) > 0 && !(prev[0]?.health?.policy?.disapproved)) newlyDisapproved.push(id);
    await pool.query(`UPDATE ad_account_status SET health = $3, health_at = NOW() WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2`, [workspaceId, id, JSON.stringify(health)]);
  }
  if (!newlyDisapproved.length) return;
  const { rows: people } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE id = $1 OR team_owner_id = $1`, [workspaceId]);
  for (const pp of people) {
    const access = await accessOf(pp.id);
    const mine = newlyDisapproved.filter((i) => pp.id === workspaceId || accountAllowed(access, "google_ads", i));
    if (!mine.length) continue;
    const names = mine.map((i) => `${seen.get(i)?.name || "Account"} (${i.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")})`).join(", ");
    await emailPerson(pp.id, "Google disapproved ads in campaigns that are on", `${names}. Disapproved ads do not show. See Account status for the campaigns and reasons; fix them in Google Ads or ask the assistant.`, `${panelUrl()}/account-status`).catch(() => {});
  }
}

async function inUseIds(workspaceId: string): Promise<Set<string>> {
  const { rows } = await pool.query<{ a: string }>(
    `SELECT DISTINCT regexp_replace(ad_account_id, '-', '', 'g') AS a FROM agent_runs WHERE user_id = $1 AND platform = 'google_ads' AND ad_account_id IS NOT NULL AND status <> 'discarded'
     UNION SELECT account_id FROM perf_watch_accounts WHERE workspace_id = $1 AND platform = 'google_ads'`, [workspaceId]).catch(() => pool.query<{ a: string }>(
    `SELECT DISTINCT regexp_replace(ad_account_id, '-', '', 'g') AS a FROM agent_runs WHERE user_id = $1 AND platform = 'google_ads' AND ad_account_id IS NOT NULL AND status <> 'discarded'`, [workspaceId]));
  return new Set(rows.map((r) => r.a));
}

async function alertAccounts(workspaceId: string, ids: string[], seen: Map<string, { name: string | null }>, kind: "suspended" | "active") {
  const used = await inUseIds(workspaceId);
  const hit = ids.filter((i) => used.has(i));
  if (!hit.length) return;
  const { rows: people } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE id = $1 OR team_owner_id = $1`, [workspaceId]);
  for (const p of people) {
    const access = await accessOf(p.id);
    const mine = hit.filter((i) => p.id === workspaceId || accountAllowed(access, "google_ads", i));
    if (!mine.length) continue;
    const names = mine.map((i) => `${seen.get(i)?.name || "Account"} (${i.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")})`).join(", ");
    const one = mine.length === 1;
    if (kind === "suspended") await emailPerson(p.id, one ? "A Google Ads account you use was suspended" : `${mine.length} Google Ads accounts you use were suspended`,
      `${names}. Campaigns there cannot run until Google lifts the suspension. Google Ads shows the reason inside the account (red banner).`, `${panelUrl()}/account-status`).catch(() => {});
    else await emailPerson(p.id, one ? "A Google Ads account you use is active again" : `${mine.length} Google Ads accounts you use are active again`,
      `${names}. Google lifted the suspension; campaigns there can run again (switch them on yourself in Google Ads when ready).`, `${panelUrl()}/account-status`).catch(() => {});
  }
}

export type AccountStatusRow = { platform: string; accountId: string; name: string | null; status: string; statusWords: string; changedAt: string; inUse: boolean;
  sinceFirstCheck: boolean; managerId?: string | null; managerName?: string | null; checkedAt?: string };

/** What a person sees: problem accounts they may use, in-use ones first. */
export async function accountStatusFor(workspaceId: string, actorId: string) {
  const access = await accessOf(actorId);
  const [{ rows }, used] = await Promise.all([
    pool.query<{ platform: string; account_id: string; name: string | null; status: string; changed_at: Date; checked_at: Date; since_first_check: boolean; manager_id: string | null; manager_name: string | null }>(
      `SELECT platform, account_id, name, status, changed_at, checked_at, since_first_check, manager_id, manager_name FROM ad_account_status WHERE workspace_id = $1`, [workspaceId]),
    inUseIds(workspaceId),
  ]);
  const visible = rows.filter((r) => access.full || (platformAllowed(access, r.platform) && accountAllowed(access, r.platform, r.account_id)));
  // Accounts gone from their MCC stay only in the full list and the log.
  const allowed = visible.filter((r) => r.status !== "REMOVED");
  const toRow = (r: (typeof rows)[number]): AccountStatusRow => ({
    platform: r.platform, accountId: r.account_id, name: r.name, status: r.status, statusWords: STATUS_WORDS[r.status] ?? r.status,
    changedAt: r.changed_at.toISOString(), inUse: used.has(r.account_id),
    sinceFirstCheck: r.since_first_check, managerId: r.manager_id, managerName: r.manager_name, checkedAt: r.checked_at.toISOString(),
  });
  const ok = (platform: string, id: string) => access.full || (platformAllowed(access, platform) && accountAllowed(access, platform, id));
  const { rows: log } = await pool.query<{ platform: string; account_id: string; name: string | null; from_status: string; to_status: string; seen_at: Date; prev_check_at: Date | null }>(
    `SELECT platform, account_id, name, from_status, to_status, seen_at, prev_check_at FROM ad_account_status_log
     WHERE workspace_id = $1 AND seen_at > NOW() - INTERVAL '180 days' ORDER BY seen_at DESC LIMIT 500`, [workspaceId]);
  const { rows: hr } = await pool.query<{ platform: string; account_id: string; name: string | null; health: Health | null; health_at: Date | null }>(
    `SELECT platform, account_id, name, health, health_at FROM ad_account_status WHERE workspace_id = $1 AND status = 'ENABLED' AND health IS NOT NULL`, [workspaceId]);
  const health = hr.filter((h) => used.has(h.account_id) && ok(h.platform, h.account_id)).map((h) => ({
    platform: h.platform, accountId: h.account_id, name: h.name, checkedAt: h.health_at?.toISOString() ?? null, ...h.health,
  })).sort((a, b) => (b.policy?.disapproved ?? 0) - (a.policy?.disapproved ?? 0));
  const history = log.filter((l) => ok(l.platform, l.account_id)).slice(0, 200).map((l) => ({
    platform: l.platform, accountId: l.account_id, name: l.name, from: STATUS_WORDS[l.from_status] ?? l.from_status, to: STATUS_WORDS[l.to_status] ?? l.to_status,
    toStatus: l.to_status, seenAt: l.seen_at.toISOString(), prevCheckAt: l.prev_check_at?.toISOString() ?? null, inUse: used.has(l.account_id),
  }));
  const problems = allowed.filter((r) => r.status !== "ENABLED").map(toRow)
    .sort((a, b) => Number(b.inUse) - Number(a.inUse) || (a.status === "SUSPENDED" ? -1 : 1) - (b.status === "SUSPENDED" ? -1 : 1) || b.changedAt.localeCompare(a.changedAt));
  const checkedAt = rows.reduce<Date | null>((m, r) => (!m || r.checked_at > m ? r.checked_at : m), null);
  return {
    checkedAt: checkedAt?.toISOString() ?? null,
    total: allowed.length,
    active: allowed.filter((r) => r.status === "ENABLED").length,
    suspended: problems.filter((r) => r.status === "SUSPENDED").length,
    inUseProblems: problems.filter((r) => r.inUse),
    otherProblems: problems.filter((r) => !r.inUse),
    history,
    health,
    /** Every account (active too), for the "All accounts" list. */
    accounts: visible.map(toRow).sort((a, b) => b.changedAt.localeCompare(a.changedAt)),
  };
}

/** Change log for a period (date + time seen, MCC), with counts per kind. Each person sees the accounts they may use. */
export const LOG_KINDS = ["suspended", "reactivated", "cancelled", "new", "removed", "other"] as const;
export function logKind(from: string, to: string): (typeof LOG_KINDS)[number] {
  if (from === "NEW") return "new";
  if (to === "REMOVED") return "removed";
  if (to === "SUSPENDED") return "suspended";
  if (to === "ENABLED" && from === "SUSPENDED") return "reactivated";
  if (to === "CANCELED" || to === "CLOSED") return "cancelled";
  return "other";
}
export async function accountLogFor(workspaceId: string, actorId: string, fromIso?: string, toIso?: string) {
  const access = await accessOf(actorId);
  const from = fromIso && !isNaN(Date.parse(fromIso)) ? new Date(fromIso) : new Date(Date.now() - 7 * 86400_000);
  const to = toIso && !isNaN(Date.parse(toIso)) ? new Date(toIso) : new Date();
  const [{ rows }, used, { rows: first }] = await Promise.all([
    pool.query<{ platform: string; account_id: string; name: string | null; from_status: string; to_status: string; seen_at: Date; prev_check_at: Date | null; manager_id: string | null; manager_name: string | null }>(
      `SELECT l.platform, l.account_id, COALESCE(l.name, s.name) AS name, l.from_status, l.to_status, l.seen_at, l.prev_check_at, COALESCE(l.manager_id, s.manager_id) AS manager_id,
         COALESCE(l.manager_name, s.manager_name) AS manager_name
       FROM ad_account_status_log l LEFT JOIN ad_account_status s ON s.workspace_id = l.workspace_id AND s.platform = l.platform AND s.account_id = l.account_id
       WHERE l.workspace_id = $1 AND l.seen_at >= $2 AND l.seen_at < $3 ORDER BY l.seen_at DESC LIMIT 5000`, [workspaceId, from, to]),
    inUseIds(workspaceId),
    pool.query<{ first: Date | null }>(`SELECT MIN(seen_at) AS first FROM ad_account_status_log WHERE workspace_id = $1`, [workspaceId]),
  ]);
  const ok = (platform: string, id: string) => access.full || (platformAllowed(access, platform) && accountAllowed(access, platform, id));
  const items = rows.filter((l) => ok(l.platform, l.account_id)).map((l) => ({
    platform: l.platform, accountId: l.account_id, name: l.name, managerId: l.manager_id, managerName: l.manager_name,
    from: STATUS_WORDS[l.from_status] ?? l.from_status, to: STATUS_WORDS[l.to_status] ?? l.to_status, fromStatus: l.from_status, toStatus: l.to_status,
    kind: logKind(l.from_status, l.to_status), seenAt: l.seen_at.toISOString(), prevCheckAt: l.prev_check_at?.toISOString() ?? null, inUse: used.has(l.account_id),
  }));
  const counts = Object.fromEntries(LOG_KINDS.map((k) => [k, items.filter((i) => i.kind === k).length]));
  return { from: from.toISOString(), to: to.toISOString(), items, counts, logStartsAt: first[0]?.first?.toISOString() ?? null };
}


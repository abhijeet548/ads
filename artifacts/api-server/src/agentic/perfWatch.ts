import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { callTool } from "./toolBridge.js";
import { platformEnabled } from "../lib/platformKeys.js";
import { accessOf, accountAllowed } from "../lib/access.js";
import { emailPerson } from "./emailAlerts.js";
import { panelUrl } from "../lib/mailer.js";

/**
 * Performance watch: one read-only call per account (google_get_daily_stats) gives day-by-day numbers in the
 * account's own time zone. From it: the previous period, this month so far + month-end estimate, a small trend,
 * and "needs a look" items (spent with no leads, spend spike, leads dropped, stopped spending).
 * A daily job stores the items (bell + one email per new item); the Performance page shows them live.
 */
export type Day = { date: string; spend: number; clicks: number; impressions: number; conversions: number };
export type Series = { timeZone: string; today: string; rows: Day[] };
export type WatchItem = { kind: "no_leads" | "spend_spike" | "leads_drop" | "stopped"; text: string };

const seriesCache = new Map<string, { at: number; s: Series }>();

export async function accountSeries(userId: string, accountId: string, fresh = false): Promise<Series | null> {
  const key = `${userId}:${accountId}`;
  const hit = seriesCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 30 * 60_000) return hit.s;
  const out = await callTool({ userId, allowGoLive: false }, "google_get_daily_stats", { customerId: accountId, days: 62 });
  if (!out.ok || !out.json) return null;
  const s = out.json as Series;
  seriesCache.set(key, { at: Date.now(), s });
  return s;
}

const addDays = (date: string, k: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };

/** Full days before today (today is still running), oldest first, gaps filled with zero days. */
export function fullDays(s: Series, n: number): Day[] {
  const by = new Map(s.rows.map((r) => [r.date, r]));
  const out: Day[] = [];
  for (let k = n; k >= 1; k--) { const date = addDays(s.today, -k); out.push(by.get(date) ?? { date, spend: 0, clicks: 0, impressions: 0, conversions: 0 }); }
  return out;
}

const sum = (d: Day[], k: keyof Omit<Day, "date">) => d.reduce((a, x) => a + x[k], 0);

export function periodSummary(s: Series, days: number) {
  const all = fullDays(s, days * 2);
  const cur = all.slice(days), prev = all.slice(0, days);
  const month = s.today.slice(0, 7);
  const mtdDays = s.rows.filter((r) => r.date.startsWith(month) && r.date < s.today);
  const mtdSpend = sum(mtdDays, "spend") + (s.rows.find((r) => r.date === s.today)?.spend ?? 0);
  const dayOfMonth = Number(s.today.slice(8, 10));
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const fullBefore = dayOfMonth - 1;
  const perDay = fullBefore > 0 ? sum(mtdDays, "spend") / fullBefore : 0;
  // No comparison when the account had not started yet at the beginning of the previous period.
  const first = s.rows.find((r) => r.spend > 0)?.date;
  const prevComplete = !!first && first <= prev[0].date;
  return {
    prev: prevComplete ? { spend: sum(prev, "spend"), clicks: sum(prev, "clicks"), leads: sum(prev, "conversions") } : undefined,
    trend: cur.map((d) => Math.round(d.spend)),
    month: { spend: Math.round(mtdSpend), projected: Math.round(sum(mtdDays, "spend") + perDay * (daysInMonth - fullBefore)), daysLeft: daysInMonth - dayOfMonth, label: new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-IN", { month: "long", timeZone: "UTC" }) },
  };
}

const r0 = (n: number) => Math.round(n).toLocaleString("en-IN");

/** "Needs a look" items from the last full days. Thresholds keep tiny accounts quiet. */
export function watchItems(s: Series, money: (n: number) => string): WatchItem[] {
  // Only days since the account first spent: days before it started are not "normal zero days".
  const first = s.rows.find((r) => r.spend > 0)?.date;
  const d = fullDays(s, 35).filter((x) => first && x.date >= first);
  const items: WatchItem[] = [];
  if (d.length < 3) return items;
  const last2 = d.slice(-2), last7 = d.slice(-7), prev7 = d.slice(-14, -7);
  if (sum(last2, "spend") >= 500 && sum(last2, "conversions") === 0) {
    let streak = 0; for (let i = d.length - 1; i >= 0 && d[i].conversions === 0; i--) streak++;
    const window = d.slice(d.length - streak);
    items.push({ kind: "no_leads", text: `No leads for ${streak} day${streak === 1 ? "" : "s"} (since ${window[0].date.slice(8)}/${window[0].date.slice(5, 7)}) with ${money(sum(window, "spend"))} spent. Check conversion tracking and search terms.` });
  }
  const y = d[d.length - 1];
  const sameDay = [7, 14, 21, 28].map((k) => d[d.length - 1 - k]).filter((x) => x && x.spend > 0);
  const base = sameDay.length ? sum(sameDay, "spend") / sameDay.length : 0;
  if (base >= 300 && y.spend > base * 1.8 && y.spend - base >= 500) {
    items.push({ kind: "spend_spike", text: `Yesterday ${money(y.spend)} spent, about ${(y.spend / base).toFixed(1)}× the usual ${money(base)} for that weekday.` });
  }
  const l7 = sum(last7, "conversions"), p7 = sum(prev7, "conversions");
  if (p7 >= 5 && l7 <= p7 * 0.5) items.push({ kind: "leads_drop", text: `Leads fell from ${r0(p7)} to ${r0(l7)} (last 7 days vs the 7 before).` });
  const before = d.slice(-8, -1);
  const avg7 = before.length ? sum(before, "spend") / before.length : 0;
  if (y.spend === 0 && avg7 >= 300) items.push({ kind: "stopped", text: `Spent nothing yesterday (usually ${money(avg7)}/day). Campaigns may have stopped (budget, payment, approvals).` });
  return items;
}

// ─── Daily job: store items, bell, one email per new item ───────────────────────

let started = false;
export async function ensurePerfWatchTable() {
  await pool.query(`CREATE TABLE IF NOT EXISTS perf_alerts (
    workspace_id VARCHAR(36) NOT NULL, platform VARCHAR(30) NOT NULL, account_id VARCHAR(40) NOT NULL, day VARCHAR(10) NOT NULL,
    kind VARCHAR(30) NOT NULL, detail TEXT NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, platform, account_id, day, kind))`);
  await pool.query(`CREATE TABLE IF NOT EXISTS perf_watch_accounts (
    workspace_id VARCHAR(36) NOT NULL, platform VARCHAR(30) NOT NULL, account_id VARCHAR(40) NOT NULL,
    added_by VARCHAR(36), added_at TIMESTAMP NOT NULL DEFAULT NOW(), PRIMARY KEY (workspace_id, platform, account_id))`);
}

export function startPerfWatch() {
  if (started) return;
  started = true;
  void ensurePerfWatchTable().catch((e) => logger.error({ err: e }, "perf watch table"));
  const tick = () => void dailyTick().catch((e) => logger.warn({ err: (e as Error).message }, "perf watch tick failed"));
  setInterval(tick, 30 * 60_000).unref();
  setTimeout(tick, 90_000).unref();
}

/** Once a day, after 9 am India time (Google's numbers for yesterday are complete by then). */
export async function dailyTick() {
  const now = new Date(Date.now() + 5.5 * 3600_000);
  if (now.getUTCHours() < 9) return;
  const day = now.toISOString().slice(0, 10);
  const { rows } = await pool.query<{ user_id: string }>(
    `SELECT DISTINCT c.user_id FROM connected_accounts c WHERE c.platform = 'google_ads'
       AND NOT EXISTS (SELECT 1 FROM perf_alerts a WHERE a.workspace_id = c.user_id AND a.kind = 'checked' AND a.day = $1)`, [day])
    .catch((e) => { logger.warn({ err: (e as Error).message }, "perf watch: could not list workspaces"); return { rows: [] as { user_id: string }[] }; });
  if (rows.length) logger.info({ day, workspaces: rows.length }, "Performance watch starting");
  for (const r of rows) await runWatch(r.user_id, day).catch((e) => logger.warn({ err: (e as Error).message }, "perf watch failed"));
}

export async function inUseGoogleAccounts(workspaceId: string) {
  const { rows } = await pool.query<{ a: string }>(
    `SELECT DISTINCT regexp_replace(ad_account_id, '-', '', 'g') AS a FROM agent_runs WHERE user_id = $1 AND platform = 'google_ads'
       AND ad_account_id IS NOT NULL AND kind IN ('create','recreate','import') AND status NOT IN ('cancelled','rejected','discarded')
     UNION SELECT account_id FROM perf_watch_accounts WHERE workspace_id = $1 AND platform = 'google_ads'`, [workspaceId]);
  return rows.map((x) => x.a);
}

/** Extra accounts someone added to Performance (no campaigns in the panel). Kept small so Google sees light, normal use. */
export const WATCH_LIMIT = Math.max(1, Math.min(200, Number(process.env.PERF_WATCH_LIMIT) || 25));
export async function watchedAccounts(workspaceId: string) {
  const { rows } = await pool.query<{ platform: string; account_id: string }>(
    `SELECT platform, account_id FROM perf_watch_accounts WHERE workspace_id = $1 ORDER BY added_at`, [workspaceId]).catch(() => ({ rows: [] as { platform: string; account_id: string }[] }));
  return rows;
}

export async function runWatch(workspaceId: string, day: string) {
  if (!platformEnabled("google_ads")) return;
  await pool.query(`INSERT INTO perf_alerts (workspace_id, platform, account_id, day, kind, detail) VALUES ($1, 'google_ads', '-', $2, 'checked', '') ON CONFLICT DO NOTHING`, [workspaceId, day]);
  const ids = await inUseGoogleAccounts(workspaceId);
  const { rows: names } = await pool.query<{ account_id: string; name: string | null; status: string }>(
    `SELECT account_id, name, status FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads'`, [workspaceId]).catch(() => ({ rows: [] as any[] }));
  const nameOf = new Map(names.map((n) => [n.account_id, n]));
  const fresh: { accountId: string; text: string }[] = [];
  for (const id of ids) {
    if (nameOf.get(id) && nameOf.get(id)!.status !== "ENABLED") continue;   // suspended/closed: Account status covers it
    const s = await accountSeries(workspaceId, id, true);
    if (!s) continue;
    for (const it of watchItems(s, (n) => `₹${r0(n)}`)) {
      const ins = await pool.query(`INSERT INTO perf_alerts (workspace_id, platform, account_id, day, kind, detail) VALUES ($1, 'google_ads', $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [workspaceId, id, day, it.kind, it.text]);
      // Email only when this kind is new for the account (not already sent yesterday).
      const { rows: y } = await pool.query(`SELECT 1 FROM perf_alerts WHERE workspace_id = $1 AND account_id = $2 AND kind = $3 AND day = $4`, [workspaceId, id, it.kind, addDays(day, -1)]);
      if ((ins.rowCount ?? 0) > 0 && !y.length) fresh.push({ accountId: id, text: it.text });
    }
  }
  logger.info({ ws: workspaceId, accounts: ids.length, newItems: fresh.length }, "Performance watch done");
  if (!fresh.length) return;
  const { rows: people } = await pool.query<{ id: string }>(`SELECT id FROM users WHERE id = $1 OR team_owner_id = $1`, [workspaceId]);
  for (const p of people) {
    const access = await accessOf(p.id);
    const mine = fresh.filter((f) => p.id === workspaceId || accountAllowed(access, "google_ads", f.accountId));
    if (!mine.length) continue;
    const label = (id: string) => { const n = nameOf.get(id)?.name; return n && n.replace(/-/g, "") !== id ? `${n} (${id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")})` : id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3"); };
    await emailPerson(p.id, mine.length === 1 ? "A Google Ads account needs a look" : `${mine.length} things in your Google Ads accounts need a look`,
      mine.map((m) => `${label(m.accountId)}: ${m.text}`).join("\n"), `${panelUrl()}/dashboard`).catch(() => {});
  }
}

/** Today's stored items for the bell (only accounts the person may use). */
export async function watchItemsFor(workspaceId: string, actorId: string) {
  const { rows } = await pool.query<{ account_id: string; kind: string; detail: string; day: string }>(
    `SELECT account_id, kind, detail, day FROM perf_alerts WHERE workspace_id = $1 AND kind <> 'checked'
       AND day = (SELECT MAX(day) FROM perf_alerts WHERE workspace_id = $1 AND kind = 'checked')`, [workspaceId]).catch(() => ({ rows: [] as any[] }));
  const access = await accessOf(actorId);
  return rows.filter((r) => accountAllowed(access, "google_ads", r.account_id));
}

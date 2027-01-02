import { db, platformSettings } from "@workspace/db";
import { eq } from "drizzle-orm";
import { logger } from "./logger.js";

/**
 * One gate for every call to the Google Ads API (owner, 2 Jan 2027: "429 Too many requests").
 * The panel has one Google Ads API connection (developer token / Cloud project) shared by every team member and every
 * ad account, so Google's rate limit is shared too. Before, each screen / background job sent its calls at once and
 * retried after 1 s and 2 s, so a burst (e.g. 19 accounts read together) turned into hundreds of 429s.
 * Now every call:
 *  - waits its turn: at most `perSecond` new calls a second and `atOnce` calls open at the same time for the whole
 *    panel, at most `perAccount` open on one ad account;
 *  - on 429 the whole panel pauses (Google's "Retry in N seconds", else 5 s, 10 s, 20 s… up to 60 s) and the call is
 *    tried again, up to `retries` times. Google refuses a 429 before doing anything, so a write is safe to retry;
 *  - reads: the same read (same login, account and query) asked twice within `cacheSeconds` is answered once; any
 *    write to an account clears that account's saved reads, so a read after a change always sees the change.
 * Settings: Campaigns → Settings → Google Ads connection (platform_settings "google.rate"), admin only.
 */
export interface GoogleRate { perSecond: number; atOnce: number; perAccount: number; retries: number; cacheSeconds: number }
export const GOOGLE_RATE_KEY = "google.rate";
const DEFAULT: GoogleRate = { perSecond: 5, atOnce: 4, perAccount: 2, retries: 5, cacheSeconds: 30 };
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

export function cleanGoogleRate(x: unknown): GoogleRate {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return {
    perSecond: clamp(o.perSecond, 1, 50, DEFAULT.perSecond),
    atOnce: clamp(o.atOnce, 1, 20, DEFAULT.atOnce),
    perAccount: clamp(o.perAccount, 1, 10, DEFAULT.perAccount),
    retries: clamp(o.retries, 0, 8, DEFAULT.retries),
    cacheSeconds: clamp(o.cacheSeconds, 0, 300, DEFAULT.cacheSeconds),
  };
}

let rateCache: { at: number; v: GoogleRate } | null = null;
export async function getGoogleRate(): Promise<GoogleRate> {
  if (rateCache && Date.now() - rateCache.at < 15_000) return rateCache.v;
  let v = DEFAULT;
  try {
    const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, GOOGLE_RATE_KEY)).limit(1);
    if (row?.value) v = cleanGoogleRate(JSON.parse(row.value));
  } catch { /* default */ }
  rateCache = { at: Date.now(), v };
  return v;
}
export async function setGoogleRate(x: unknown): Promise<GoogleRate> {
  const v = cleanGoogleRate(x);
  await db.insert(platformSettings).values({ key: GOOGLE_RATE_KEY, value: JSON.stringify(v) })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: JSON.stringify(v), updatedAt: new Date() } });
  rateCache = { at: Date.now(), v };
  wake();
  return v;
}

// ---- the gate ----
let open = 0;
const openPerAccount = new Map<string, number>();
let lastStart = 0;
let pauseUntil = 0;
let streak = 0; // 429s in a row, for the back-off
const waiting: (() => void)[] = [];
function wake() { const w = waiting.splice(0); w.forEach((f) => f()); }
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function takeSlot(account: string): Promise<void> {
  for (;;) {
    const rate = await getGoogleRate();
    const now = Date.now();
    const gap = Math.ceil(1000 / rate.perSecond);
    const mine = openPerAccount.get(account) ?? 0;
    if (now < pauseUntil) { await sleep(pauseUntil - now); continue; }
    if (open < rate.atOnce && mine < rate.perAccount && now - lastStart >= gap) {
      open++; openPerAccount.set(account, mine + 1); lastStart = now;
      return;
    }
    // Wait for a slot to free up, or for the next start time, whichever comes first.
    await Promise.race([new Promise<void>((r) => waiting.push(r)), sleep(Math.max(gap - (now - lastStart), 25))]);
  }
}
function freeSlot(account: string) {
  open = Math.max(0, open - 1);
  const mine = (openPerAccount.get(account) ?? 1) - 1;
  if (mine > 0) openPerAccount.set(account, mine); else openPerAccount.delete(account);
  wake();
}

// ---- numbers for the Settings page (kept in memory since the last restart) ----
const stats = { since: new Date().toISOString(), calls: 0, fromCache: 0, limited: 0, retriedOk: 0, gaveUp: 0, waitedMs: 0, last429At: null as string | null, lastGaveUp: null as string | null };
const hits: number[] = []; // times of 429s (last 24 h)
export function googleGateStatus() {
  const day = Date.now() - 86400_000;
  while (hits.length && hits[0] < day) hits.shift();
  return { ...stats, limitedLast24h: hits.length, open, pausedForSec: Math.max(0, Math.ceil((pauseUntil - Date.now()) / 1000)), waitingNow: waiting.length };
}

// ---- short read cache ----
const reads = new Map<string, { at: number; status: number; body: string; account: string }>();
const inflight = new Map<string, Promise<{ status: number; body: string }>>();
function forgetAccount(account: string) { for (const [k, v] of reads) if (v.account === account) reads.delete(k); }

/** Seconds Google asks us to wait ("Retry in 12 seconds" / retryDelay "12s"), when it says. */
function retryAfter(body: string, res: Response): number | null {
  const h = Number(res.headers.get("retry-after"));
  if (Number.isFinite(h) && h > 0) return h;
  const m = /Retry in\s+(\d+)\s*seconds/i.exec(body) ?? /"retryDelay"\s*:\s*"(\d+)(?:\.\d+)?s"/.exec(body);
  return m ? Number(m[1]) : null;
}

const accountOf = (url: string) => /\/customers\/(\d+)/.exec(url)?.[1] ?? "-";
/** Google Ads reads: search / searchStream / list / generate* / suggest and any GET. */
export function isGoogleRead(method: string, url: string): boolean {
  return method.toUpperCase() === "GET" || /googleAds:search(Stream)?$|:(generate|suggest|list)[A-Za-z]*$|listAccessibleCustomers/.test(url.split("?")[0]);
}

/**
 * fetch() for the Google Ads API, through the gate. Returns the final response (a 429 only after the retries,
 * or at once when Google's wait is longer than 5 minutes: the daily limit, which no waiting fixes).
 */
export async function googleAdsFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const account = accountOf(url);
  const read = isGoogleRead(method, url);
  const rate = await getGoogleRate();
  const h = new Headers(init.headers);
  const key = read && rate.cacheSeconds > 0
    ? `${url}|${h.get("login-customer-id") ?? ""}|${(h.get("authorization") ?? "").slice(-24)}|${typeof init.body === "string" ? init.body : ""}`
    : "";
  if (!read) forgetAccount(account);
  if (key) {
    const c = reads.get(key);
    if (c && Date.now() - c.at < rate.cacheSeconds * 1000) { stats.fromCache++; return new Response(c.body, { status: c.status, headers: { "content-type": "application/json" } }); }
    const f = inflight.get(key);
    if (f) { stats.fromCache++; const r = await f; return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } }); }
  }
  const run = async (): Promise<{ status: number; body: string; res: Response }> => {
    for (let attempt = 0; ; attempt++) {
      const t0 = Date.now();
      await takeSlot(account);
      stats.waitedMs += Date.now() - t0;
      stats.calls++;
      let res: Response;
      try { res = await fetch(url, init); } finally { freeSlot(account); }
      if (res.status !== 429) {
        if (attempt > 0) stats.retriedOk++;
        streak = 0;
        const body = await res.text();
        return { status: res.status, body, res };
      }
      const body = await res.text();
      stats.limited++; hits.push(Date.now()); stats.last429At = new Date().toISOString();
      streak++;
      const asked = retryAfter(body, res);
      const wait = asked ?? Math.min(5 * 2 ** (streak - 1), 60);
      if (asked != null && asked > 300) {
        stats.gaveUp++; stats.lastGaveUp = `${new Date().toISOString()}: Google asks to wait ${Math.round(asked / 60)} min (daily limit of the API connection)`;
        logger.warn({ url: url.split("?")[0], asked }, "google gate: long wait asked, not waiting");
        return { status: 429, body, res };
      }
      if (attempt >= rate.retries) {
        stats.gaveUp++; stats.lastGaveUp = `${new Date().toISOString()}: still limited after ${attempt + 1} tries`;
        return { status: 429, body, res };
      }
      // Pause the whole panel, not only this call: the limit is shared.
      pauseUntil = Math.max(pauseUntil, Date.now() + wait * 1000 + Math.floor(Math.random() * 400));
      logger.info({ account, attempt: attempt + 1, waitSec: wait }, "google gate: 429, whole panel pauses, then retries");
      wake();
    }
  };
  if (!key) { const r = await run(); return new Response(r.body, { status: r.status, statusText: r.res.statusText, headers: { "content-type": r.res.headers.get("content-type") ?? "application/json" } }); }
  const p = run().then((r) => {
    if (r.status >= 200 && r.status < 300) reads.set(key, { at: Date.now(), status: r.status, body: r.body, account });
    if (reads.size > 500) reads.delete(reads.keys().next().value as string);
    return { status: r.status, body: r.body };
  });
  inflight.set(key, p);
  try { const r = await p; return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } }); }
  finally { inflight.delete(key); }
}

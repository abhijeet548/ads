/**
 * Landing page tags (Account status → Landing page tags, admin only). Plan: docs/LANDING_PAGE_TAGS.md.
 *
 * Phase 1 = READ ONLY: scan the HTML pages in the team's Google Cloud Storage buckets, match each page to the
 * Google Ads accounts whose ENABLED ads send traffic to it, pick the right conversion tag per account (from Google's
 * API), read the page, and show a preview where every page ends in one state with its reason:
 *   planned (would be tagged) · already (a working tag is there) · skipped (a known reason) · failed (could not read).
 * Nothing is written: there is no write code in this phase. Pages created or changed in the last 7 days are never
 * touched; a scan runs only when a person starts it, for the date range they pick.
 *
 * Access: a Google Cloud service-account key file on the server (KEY_FILE, chmod 600), never in chat or git.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { googleAdsFetch } from "../lib/googleGate.js";
import { dirname } from "node:path";
import { GoogleAuth } from "google-auth-library";
import { pool } from "@workspace/db";
import { getFreshGoogleAccessToken } from "../lib/googleToken.js";
import { logger } from "../lib/logger.js";

export const KEY_FILE = process.env.LANDING_TAGS_KEY_FILE ?? "/root/.config/drx/gcp-landing-pages.json";
const ADS_API = `https://googleads.googleapis.com/${process.env.GOOGLE_ADS_API_VERSION ?? "v26"}`;
const GCS = "https://storage.googleapis.com/storage/v1";
// The check only reads, so it reports every page, also ones changed lately (30 Dec: the page builder re-uploads pages
// daily and Apply automatically changes them; a 7-day gap made the report wrong). Writing has its own wait (landingApply).
const SKIP_DAYS = 0;
const AUTO_SCAN_EVERY_MS = 6 * 3600_000;   // owner, 30 Dec: a fresh check every 6 hours, so the report is current when opened
const KEEP_SCAN_DAYS = 7;
// Bump when decide() / matching changes, so a report never compares checks made with different rules.
const RULES_VERSION = 2;
const MAX_PAGES = 15000;             // pages read per scan (more → the scan says so; pick a shorter range)
const ACCOUNT_CACHE_MS = 24 * 3600_000;
const LEAD_CATEGORIES = new Set(["SUBMIT_LEAD_FORM", "CONTACT", "BOOK_APPOINTMENT", "REQUEST_QUOTE", "SIGNUP"]);
const IMPORT_TYPES = /^(GOOGLE_ANALYTICS|UPLOAD_|SALESFORCE|FLOODLIGHT|THIRD_PARTY|STORE_|SEARCH_ADS_360)/;
export const MARKER = "drx-conversion-tag";

// ───────────── tables (raw SQL at start; the same columns are in lib/db/src/schema/landing_tags.ts) ─────────────

export async function ensureLandingTagTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS landing_tag_scans (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'running',
      range_from TIMESTAMP, range_to TIMESTAMP, sites JSONB, progress TEXT, counts JSONB, error TEXT,
      created_by VARCHAR(255), created_at TIMESTAMP NOT NULL DEFAULT NOW(), finished_at TIMESTAMP);
    CREATE INDEX IF NOT EXISTS landing_tag_scans_ws_idx ON landing_tag_scans (workspace_id, id DESC);
    CREATE TABLE IF NOT EXISTS landing_tag_pages (
      id SERIAL PRIMARY KEY, scan_id INTEGER NOT NULL, bucket VARCHAR(222) NOT NULL, object_name TEXT NOT NULL,
      generation VARCHAR(40), created_at_gcs TIMESTAMP, updated_at_gcs TIMESTAMP, size INTEGER, url TEXT,
      state VARCHAR(20) NOT NULL, reason TEXT, plan JSONB, found JSONB, accounts JSONB, flags JSONB);
    CREATE INDEX IF NOT EXISTS landing_tag_pages_scan_idx ON landing_tag_pages (scan_id, state);
    CREATE TABLE IF NOT EXISTS landing_tag_accounts (
      workspace_id VARCHAR(36) NOT NULL, account_id VARCHAR(40) NOT NULL, manager_id VARCHAR(40),
      urls JSONB, conv JSONB, read_at TIMESTAMP, conv_at TIMESTAMP, error TEXT,
      CONSTRAINT landing_tag_accounts_workspace_id_account_id_pk PRIMARY KEY (workspace_id, account_id));
  `);
}

// ───────────── settings: which bucket (and folder) serves which website ─────────────

export interface Site { bucket: string; folder: string; website: string }
const settingsKey = (ws: string) => `landing_tags:${ws}`;

export async function readSites(ws: string): Promise<Site[]> {
  const { rows } = await pool.query(`SELECT value FROM platform_settings WHERE key = $1`, [settingsKey(ws)]);
  try { return (JSON.parse(rows[0]?.value ?? "{}").sites ?? []) as Site[]; } catch { return []; }
}

const BUCKET_RE = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;
const MAX_SITES = 10_000;
export async function saveSites(ws: string, input: unknown): Promise<{ sites?: Site[]; error?: string }> {
  if (!Array.isArray(input)) return { error: "Send a list of buckets." };
  const sites: Site[] = [];
  for (const raw of input.slice(0, MAX_SITES) as any[]) {
    const bucket = String(raw?.bucket ?? "").trim().toLowerCase().replace(/^gs:\/\//, "").replace(/\/.*$/, "");
    const folder = String(raw?.folder ?? "").trim().replace(/^\/+|\/+$/g, "");
    let website = String(raw?.website ?? "").trim().toLowerCase();
    if (!bucket) continue;
    if (!BUCKET_RE.test(bucket)) return { error: `"${bucket}" is not a valid bucket name.` };
    if (!website && /\.[a-z]{2,}$/.test(bucket)) website = bucket; // a bucket named after its domain serves that domain
    website = website.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
    if (website && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(website)) return { error: `"${website}" is not a website address.` };
    if (sites.some((s) => s.bucket === bucket && s.folder === folder)) return { error: `${bucket}/${folder} is listed twice.` };
    sites.push({ bucket, folder, website });
  }
  await pool.query(`INSERT INTO platform_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [settingsKey(ws), JSON.stringify({ sites })]);
  return { sites };
}

/** One click: every bucket in the key's project whose name is a domain (that domain is its website). Read only on
 *  Google Cloud; keeps rows already saved (and their folders / websites), adds the new ones. */
export async function importBuckets(ws: string): Promise<{ added?: number; total?: number; notDomains?: string[]; error?: string }> {
  const ks = keyStatus();
  if (!ks.connected || !ks.project) return { error: "Connect Google Cloud first (step 1)." };
  const token = await gcsToken();
  const names: string[] = [];
  let pageToken = "";
  do {
    const u = new URL(`${GCS}/b`);
    u.searchParams.set("project", ks.project); u.searchParams.set("maxResults", "1000"); u.searchParams.set("fields", "items(name),nextPageToken");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    let j: any;
    try { j = await gcsJson(token, u.toString()); }
    catch (e) { return { error: `Could not list the buckets of project ${ks.project}: ${(e as Error).message}. Add them by hand instead.` }; }
    names.push(...(j.items ?? []).map((b: any) => String(b.name)));
    pageToken = j.nextPageToken ?? "";
  } while (pageToken);
  const current = await readSites(ws);
  const have = new Set(current.map((x) => x.bucket));
  const isDomain = (n: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(n) && n.includes(".");
  const fresh = names.filter((n) => !have.has(n) && isDomain(n)).map((n) => ({ bucket: n, folder: "", website: n.replace(/^www\./, "") }));
  const all = [...current, ...fresh].slice(0, MAX_SITES);
  const r = await saveSites(ws, all);
  if (r.error) return { error: r.error };
  return { added: fresh.length, total: r.sites!.length, notDomains: names.filter((n) => !isDomain(n)) };
}

// ───────────── Google Cloud access (read only in this phase) ─────────────

export function keyStatus(): { connected: boolean; serviceAccount?: string; project?: string; problem?: string; steps: string[] } {
  const steps = [
    "Google Cloud console → IAM & Admin → Service accounts → Create service account (name: panel-landing-pages).",
    "Give it no project role. Open each landing-page bucket → Permissions → Grant access → the service account → role 'Storage Object Viewer' (read only).",
    "Service account → Keys → Add key → JSON. Download the file.",
    `On the server: nano ${KEY_FILE}  (paste the file's text, save), then: chmod 600 ${KEY_FILE}`,
    "Come back here and click 'Check again'.",
  ];
  if (!existsSync(KEY_FILE)) return { connected: false, steps };
  try {
    const mode = statSync(KEY_FILE).mode & 0o077;
    const j = JSON.parse(readFileSync(KEY_FILE, "utf8"));
    if (j.type !== "service_account" || !j.client_email || !j.private_key) return { connected: false, problem: "The key file is not a service-account JSON key.", steps };
    return { connected: true, serviceAccount: j.client_email, project: j.project_id, problem: mode ? `The key file can be read by other users of the server: run chmod 600 ${KEY_FILE}` : undefined, steps };
  } catch { return { connected: false, problem: "The key file could not be read as JSON.", steps }; }
}

/** Setup from the panel: the admin picks the downloaded JSON key file; it is checked, then written to KEY_FILE (chmod 600).
 *  The private key is never sent back, logged or shown. */
export async function saveKey(text: unknown): Promise<{ serviceAccount?: string; project?: string; error?: string }> {
  if (typeof text !== "string" || text.length > 20_000) return { error: "Choose the JSON key file downloaded from Google Cloud." };
  let j: any;
  try { j = JSON.parse(text); } catch { return { error: "This file is not JSON. Choose the .json key file from Service account → Keys." }; }
  if (j?.type !== "service_account" || !j.client_email || !j.private_key || !String(j.private_key).includes("PRIVATE KEY")) return { error: "This is not a service-account key (it needs type service_account, client_email and private_key)." };
  // Prove the key works before saving it (Google gives a token only for a valid, enabled key).
  try {
    const auth = new GoogleAuth({ credentials: { client_email: j.client_email, private_key: j.private_key }, scopes: ["https://www.googleapis.com/auth/devstorage.read_only"] });
    const t = await (await auth.getClient()).getAccessToken();
    if (!t.token) throw new Error("no token");
  } catch (e) { return { error: `Google did not accept this key: ${String((e as Error).message).slice(0, 160)}` }; }
  mkdirSync(dirname(KEY_FILE), { recursive: true, mode: 0o700 });
  const tmp = `${KEY_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(j), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, KEY_FILE);
  return { serviceAccount: j.client_email, project: j.project_id };
}

export function removeKey(): { removed: boolean } {
  if (!existsSync(KEY_FILE)) return { removed: false };
  unlinkSync(KEY_FILE); return { removed: true };
}

/** Read-only check per saved bucket: can the key list its files? (1 file, no content read). */
export async function testBuckets(ws: string): Promise<{ bucket: string; folder: string; ok: boolean; text: string }[]> {
  if (!keyStatus().connected) return [];
  const token = await gcsToken();
  const out: { bucket: string; folder: string; ok: boolean; text: string }[] = [];
  for (const s of await readSites(ws)) {
    try {
      const u = new URL(`${GCS}/b/${encodeURIComponent(s.bucket)}/o`);
      u.searchParams.set("maxResults", "5"); if (s.folder) u.searchParams.set("prefix", `${s.folder}/`);
      u.searchParams.set("fields", "items(name),nextPageToken");
      const j = await gcsJson(token, u.toString());
      const n = (j.items ?? []).length;
      out.push({ ...s, ok: true, text: n ? `Readable (${n}${j.nextPageToken ? "+" : ""} files seen)` : "Readable, but no files there" });
    } catch (e) { out.push({ ...s, ok: false, text: (e as Error).message }); }
  }
  return out;
}

/** Copy-paste commands for Google Cloud Shell: a read-only service account on the listed buckets + its key. */
export async function setupCommands(ws: string): Promise<string> {
  const buckets = (await readSites(ws)).map((s) => s.bucket);
  const list = [...new Set(buckets)];
  return [
    "# 1. Open https://console.cloud.google.com → choose the project that holds the landing-page buckets → click the Cloud Shell icon (>_) at the top right.",
    "# 2. Paste these lines (they create a READ-ONLY account; nothing is deleted or changed):",
    'PROJECT=$(gcloud config get-value project)',
    'gcloud iam service-accounts create panel-landing-pages --display-name="Panel landing pages (read only)"',
    'SA="panel-landing-pages@${PROJECT}.iam.gserviceaccount.com"',
    ...(list.length ? list : ["YOUR-BUCKET-NAME"]).map((b) => `gcloud storage buckets add-iam-policy-binding gs://${b} --member="serviceAccount:$SA" --role="roles/storage.objectViewer"`),
    'gcloud iam service-accounts keys create panel-landing-pages-key.json --iam-account="$SA"',
    "cloudshell download panel-landing-pages-key.json",
    "# 3. In the panel: Landing page tags → 'Choose key file' → pick the downloaded panel-landing-pages-key.json → type your password.",
    "# 4. Delete the file from your computer and from Cloud Shell afterwards:  rm panel-landing-pages-key.json",
  ].join("\n");
}

async function gcsToken(): Promise<string> {
  const auth = new GoogleAuth({ keyFile: KEY_FILE, scopes: ["https://www.googleapis.com/auth/devstorage.read_only"] });
  const t = await (await auth.getClient()).getAccessToken();
  if (!t.token) throw new Error("Google Cloud gave no access token for the key file.");
  return t.token;
}

async function gcsJson(token: string, url: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (r.ok) return r.json();
    const j: any = await r.json().catch(() => ({}));
    if ((r.status === 429 || r.status >= 500) && attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
    throw new Error(r.status === 403 ? "No permission (give the service account 'Storage Object Viewer' on this bucket)"
      : r.status === 404 ? "Bucket not found" : j?.error?.message ?? `Google Cloud answered ${r.status}`);
  }
}

async function gcsText(token: string, bucket: string, name: string): Promise<string> {
  const r = await fetch(`${GCS}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}?alt=media`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Google Cloud answered ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 3_000_000) throw new Error("Page file is over 3 MB");
  return buf.toString("utf8");
}

interface GcsObject { bucket: string; name: string; generation: string; timeCreated: string; updated: string; size: number; contentType?: string }
async function listHtml(token: string, site: Site, from: Date, to: Date, cap: number): Promise<{ items: GcsObject[]; more: boolean }> {
  const items: GcsObject[] = [];
  let pageToken = "";
  do {
    const u = new URL(`${GCS}/b/${encodeURIComponent(site.bucket)}/o`);
    if (site.folder) u.searchParams.set("prefix", `${site.folder}/`);
    u.searchParams.set("maxResults", "1000");
    u.searchParams.set("fields", "items(name,generation,timeCreated,updated,size,contentType),nextPageToken");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const j = await gcsJson(token, u.toString());
    for (const o of j.items ?? []) {
      if (!/\.html?$/i.test(o.name) && !/text\/html/i.test(o.contentType ?? "")) continue;
      const created = new Date(o.timeCreated);
      if (created < from || created > to) continue;
      items.push({ bucket: site.bucket, name: o.name, generation: o.generation, timeCreated: o.timeCreated, updated: o.updated, size: Number(o.size ?? 0), contentType: o.contentType });
      if (items.length >= cap) return { items, more: true };
    }
    pageToken = j.nextPageToken ?? "";
  } while (pageToken);
  return { items, more: false };
}

// ───────────── Google Ads: where ads send traffic, and which tag each account uses ─────────────

export async function adsCtx(ws: string) {
  const { rows } = await pool.query(`SELECT user_id AS "userId", access_token AS "accessToken", refresh_token AS "refreshToken", token_expires_at AS "tokenExpiresAt"
    FROM connected_accounts WHERE user_id = $1 AND platform = 'google_ads' LIMIT 1`, [ws]);
  if (!rows[0]) throw new Error("Google Ads is not connected.");
  // Long scans outlive one access token (1 hour): refresh every 30 minutes, and once more on a 401.
  let tok = await getFreshGoogleAccessToken(rows[0]);
  if (!tok) throw new Error("The Google login needs a reconnect (Ad accounts page).");
  let tokAt = Date.now();
  let refreshing: Promise<void> | null = null;
  const refresh = (force: boolean) => (refreshing ??= (async () => {
    const { rows: r2 } = await pool.query(`SELECT user_id AS "userId", access_token AS "accessToken", refresh_token AS "refreshToken", token_expires_at AS "tokenExpiresAt"
      FROM connected_accounts WHERE user_id = $1 AND platform = 'google_ads' LIMIT 1`, [ws]);
    const t = r2[0] ? await getFreshGoogleAccessToken(force ? { ...r2[0], tokenExpiresAt: new Date(0) } : r2[0]) : null;
    if (t) { tok = t; tokAt = Date.now(); }
  })().finally(() => { refreshing = null; }));
  return async (cid: string, login: string | null, query: string): Promise<any[]> => {
    if (Date.now() - tokAt > 30 * 60_000) await refresh(false);
    for (let attempt = 0; ; attempt++) {
      const r = await googleAdsFetch(`${ADS_API}/customers/${cid}/googleAds:search`, { method: "POST",
        headers: { Authorization: `Bearer ${tok}`, "developer-token": process.env.GOOGLE_ADS_DEVELOPER_TOKEN ?? "", "Content-Type": "application/json", ...(login ? { "login-customer-id": login } : {}) },
        body: JSON.stringify({ query }) });
      const j: any = await r.json().catch(() => ({}));
      if (r.ok) return j.results ?? [];
      const msg = j?.error?.details?.[0]?.errors?.[0]?.message ?? j?.error?.message ?? `Google answered ${r.status}`;
      if (r.status === 401 && attempt < 1) { await refresh(true); continue; }
      if (r.status === 429 && attempt < 2) { await sleep(15_000 * (attempt + 1)); continue; }
      if (r.status === 429) throw Object.assign(new Error(`Google Ads rate limit: ${msg}`), { rateLimit: true });
      throw new Error(msg);
    }
  };
}

/** Page key: host without www + path without index.html / trailing slash, no query (utm, gclid …) or #part. */
export function pageKey(u: string): string {
  try {
    const x = new URL(u);
    let p = decodeURIComponent(x.pathname).replace(/\/index\.html?$/i, "/").replace(/\/+$/, "");
    return `${x.hostname.replace(/^www\./, "").toLowerCase()}${p}`;
  } catch { return ""; }
}

interface ConvInfo {
  autoTagging: boolean | null; crossAccount: string | null;
  tag: null | { awId: string; sendTo: string | null; codeless: boolean; action: string; primary: boolean; counting: string; owner: string | null };
  imported: string | null; problem: string | null; leadActions: number;
}

/** What the account's lead tag is (read only): the best enabled web lead conversion, or why there is none. */
export async function readConv(q: Awaited<ReturnType<typeof adsCtx>>, cid: string, login: string | null): Promise<ConvInfo> {
  const [cust] = await q(cid, login, `SELECT customer.auto_tagging_enabled, customer.conversion_tracking_setting.conversion_tracking_id, customer.conversion_tracking_setting.cross_account_conversion_tracking_id FROM customer`);
  const cs = cust?.customer?.conversionTrackingSetting ?? {};
  const info: ConvInfo = { autoTagging: cust?.customer?.autoTaggingEnabled ?? null, crossAccount: cs.crossAccountConversionTrackingId ? String(cs.crossAccountConversionTrackingId) : null, tag: null, imported: null, problem: null, leadActions: 0 };
  const acts = (await q(cid, login, `SELECT conversion_action.id, conversion_action.name, conversion_action.status, conversion_action.type, conversion_action.category, conversion_action.primary_for_goal, conversion_action.counting_type, conversion_action.owner_customer, conversion_action.tag_snippets FROM conversion_action WHERE conversion_action.status = 'ENABLED'`))
    .map((r: any) => r.conversionAction).filter((a: any) => LEAD_CATEGORIES.has(a.category));
  info.leadActions = acts.length;
  const imp = acts.find((a: any) => a.primaryForGoal && IMPORT_TYPES.test(a.type ?? ""));
  if (imp) info.imported = `${imp.name ?? "a lead conversion"} (${String(imp.type).replace(/_/g, " ").toLowerCase()})`;
  const web = acts.filter((a: any) => a.type === "WEBPAGE" || a.type === "WEBPAGE_CODELESS")
    .sort((a: any, b: any) => Number(!!b.primaryForGoal) - Number(!!a.primaryForGoal) || Number(a.type !== "WEBPAGE") - Number(b.type !== "WEBPAGE"));
  for (const a of web) {
    const snip = (a.tagSnippets ?? []).find((s: any) => s.pageFormat === "HTML") ?? (a.tagSnippets ?? [])[0];
    const aw = /gtag\/js\?id=(AW-\d+)/.exec(snip?.globalSiteTag ?? "")?.[1] ?? (info.crossAccount ? `AW-${info.crossAccount}` : cs.conversionTrackingId ? `AW-${cs.conversionTrackingId}` : null);
    const sendTo = /send_to['"]?\s*:\s*['"](AW-\d+\/[\w-]+)['"]/.exec(snip?.eventSnippet ?? "")?.[1] ?? null;
    if (!aw || (a.type === "WEBPAGE" && !sendTo)) continue;
    info.tag = { awId: aw, sendTo, codeless: a.type === "WEBPAGE_CODELESS", action: a.name ?? String(a.id), primary: !!a.primaryForGoal, counting: a.countingType ?? "", owner: a.ownerCustomer?.split("/")[1] ?? null };
    break;
  }
  if (!info.tag && web.length) info.problem = "Its web lead conversion gives no tag code here (it may belong to the manager account)";
  return info;
}

// ───────────── reading a page ─────────────

export interface Found {
  head: boolean; gtagIds: string[]; sendTo: string[]; gtm: boolean; marker: string | null; forms: number; iframeForm: boolean;
  thankYou: boolean; redirectsToThankYou: boolean; scriptSubmit: boolean; whatsapp: boolean; call: boolean;
}

const THANK_NAME = /thank|thanks|success|dhanyavad|shukriya/i;
export function readPage(name: string, html: string): Found {
  const h = html.slice(0, 2_000_000);
  const gtagIds = [...new Set([...h.matchAll(/(?:gtag\/js|gtm\.js)\?id=((?:AW|G|GT|DC)-[A-Z0-9]+)/g), ...h.matchAll(/gtag\(\s*['"]config['"]\s*,\s*['"]([A-Z]{1,3}-[A-Z0-9]+)['"]/g)].map((m) => m[1]))];
  const sendTo = [...new Set([...h.matchAll(/send_to['"]?\s*:\s*['"](AW-\d+\/[\w-]+)['"]/g)].map((m) => m[1]))];
  const formTags = [...h.matchAll(/<form\b[^>]*>/gi)].map((m) => m[0]);
  const thankRe = THANK_NAME;
  return {
    // Some page builder pages have no <head> start tag, or no head tags at all: the browser still makes one (30 Dec).
    head: /<\/head\s*>|<head[\s>]|<body\b|<html\b[^>]*>/i.test(h),
    gtagIds, sendTo,
    // Only a real container is Tag Manager; gtm.js?id=AW-… is Google's other address for the plain Google tag.
    gtm: /GTM-[A-Z0-9]{4,}/.test(h),
    marker: new RegExp(`<!--\\s*${MARKER}\\s+([^>]*?)-->`).exec(h)?.[1]?.trim() ?? null,
    forms: formTags.length,
    iframeForm: /<iframe\b[^>]*(form|lead|enquir|crm|typeform|jotform|zoho|hubspot|google\.com\/forms)/i.test(h),
    thankYou: thankRe.test(name.split("/").pop() ?? ""),
    redirectsToThankYou: formTags.some((f) => /action\s*=\s*['"][^'"]*(thank|thanks|success)/i.test(f))
      || /(location(\.href)?\s*=|location\.(assign|replace)\(|window\.open\()\s*['"`][^'"`]*(thank|thanks|success)/i.test(h),
    scriptSubmit: /fetch\(|XMLHttpRequest|\$\.(ajax|post)\(|axios\./.test(h),
    whatsapp: /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//i.test(h),
    call: /href\s*=\s*['"]tel:/i.test(h),
  };
}

// ───────────── scan ─────────────

const running = new Set<string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function pool4<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0; await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

export async function startScan(ws: string, actor: string, fromIso: unknown, toIso: unknown): Promise<{ id?: number; error?: string }> {
  const ks = keyStatus();
  if (!ks.connected) return { error: "Google Cloud is not connected yet (see the steps on this page)." };
  const sites = (await readSites(ws)).filter((s) => s.website);
  if (!sites.length) return { error: "Add at least one bucket with its website first." };
  const from = new Date(String(fromIso ?? "")), to = new Date(String(toIso ?? ""));
  if (isNaN(+from) || isNaN(+to) || from > to) return { error: "Pick a valid date range." };
  const newest = new Date();
  const until = to > newest ? newest : to;
  if (from > until) return { error: "Pick a start date that is not in the future." };
  if (running.has(ws)) return { error: "A scan is already running." };
  const { rows } = await pool.query(`INSERT INTO landing_tag_scans (workspace_id, range_from, range_to, sites, created_by, progress) VALUES ($1,$2,$3,$4,$5,'Starting') RETURNING id`,
    [ws, from, until, JSON.stringify(sites), actor]);
  const id = rows[0].id as number;
  running.add(ws);
  void runScan(ws, id, sites, from, until).catch(async (e) => {
    logger.warn({ ws, id, err: (e as Error).message }, "landing tags: scan failed");
    await pool.query(`UPDATE landing_tag_scans SET status='failed', error=$2, finished_at=NOW() WHERE id=$1`, [id, (e as Error).message.slice(0, 500)]);
  }).finally(() => running.delete(ws));
  return { id };
}

async function progress(id: number, text: string) { await pool.query(`UPDATE landing_tag_scans SET progress=$2 WHERE id=$1`, [id, text]); }

async function runScan(ws: string, id: number, sites: Site[], from: Date, to: Date): Promise<void> {
  const token = await gcsToken();
  // 2. where ads send traffic (enabled campaigns, enabled ads / asset groups), cached 24 h per account
  const q = await adsCtx(ws);
  const { rows: accts } = await pool.query<{ account_id: string; manager_id: string | null }>(
    `SELECT account_id, manager_id FROM ad_account_status WHERE workspace_id=$1 AND platform='google_ads' AND status='ENABLED'`, [ws]);
  const { rows: cached } = await pool.query(`SELECT account_id, urls, conv, read_at, conv_at, error FROM landing_tag_accounts WHERE workspace_id=$1`, [ws]);
  const cache = new Map(cached.map((r: any) => [r.account_id, r]));
  let done = 0, rateLimited = false;
  // Gentle on Google: 2 accounts at a time with a pause, so campaign building in the panel is never slowed down.
  await pool4(accts, 2, async (a) => {
    const c: any = cache.get(a.account_id);
    if (rateLimited || (c?.read_at && Date.now() - +new Date(c.read_at) < ACCOUNT_CACHE_MS)) { done++; return; }
    try {
      const [ads, groups] = await Promise.all([
        q(a.account_id, a.manager_id, `SELECT ad_group_ad.ad.final_urls FROM ad_group_ad WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED' LIMIT 5000`),
        q(a.account_id, a.manager_id, `SELECT asset_group.final_urls FROM asset_group WHERE campaign.status = 'ENABLED' AND asset_group.status = 'ENABLED' LIMIT 2000`),
      ]);
      const urls = [...new Set([...ads.flatMap((x: any) => x.adGroupAd?.ad?.finalUrls ?? []), ...groups.flatMap((x: any) => x.assetGroup?.finalUrls ?? [])].map(pageKey).filter(Boolean))].slice(0, 2000);
      await pool.query(`INSERT INTO landing_tag_accounts (workspace_id, account_id, manager_id, urls, read_at, error) VALUES ($1,$2,$3,$4,NOW(),NULL)
        ON CONFLICT (workspace_id, account_id) DO UPDATE SET manager_id=EXCLUDED.manager_id, urls=EXCLUDED.urls, read_at=NOW(), error=NULL`, [ws, a.account_id, a.manager_id, JSON.stringify(urls)]);
      cache.set(a.account_id, { ...(c ?? {}), account_id: a.account_id, urls, read_at: new Date(), error: null });
    } catch (e: any) {
      if (e?.rateLimit) rateLimited = true;
      await pool.query(`INSERT INTO landing_tag_accounts (workspace_id, account_id, manager_id, read_at, error) VALUES ($1,$2,$3,NOW(),$4)
        ON CONFLICT (workspace_id, account_id) DO UPDATE SET read_at=NOW(), error=EXCLUDED.error`, [ws, a.account_id, a.manager_id, String(e?.message ?? e).slice(0, 300)]);
    }
    await sleep(300);
    if (++done % 25 === 0) await progress(id, `Reading where ads send traffic: ${done} of ${accts.length} accounts`);
  });
  const enabledIds = new Set(accts.map((a) => a.account_id));
  const managerOf = new Map(accts.map((a) => [a.account_id, a.manager_id]));
  const byKey = new Map<string, string[]>();
  for (const [id2, c] of cache) if (enabledIds.has(id2)) for (const k of (c.urls ?? []) as string[]) byKey.set(k, [...(byKey.get(k) ?? []), id2]);
  const unreadAccounts = accts.filter((a) => cache.get(a.account_id)?.error || !cache.get(a.account_id)?.read_at).length;

  // 1. pages: only buckets whose website is in an active ad (thousands of buckets → only the ones that matter are listed)
  const adHosts = new Set([...byKey.keys()].map((k) => k.split("/")[0]));
  const used = sites.filter((s) => adHosts.has(s.website));
  const objects: (GcsObject & { site: Site })[] = [];
  const siteErrors: string[] = [];
  let capped = false, listed = 0;
  for (const s of used) {
    if (++listed % 20 === 1) await progress(id, `Listing pages: ${listed} of ${used.length} websites with active ads`);
    try { const r = await listHtml(token, s, from, to, MAX_PAGES - objects.length); objects.push(...r.items.map((o) => ({ ...o, site: s }))); if (r.more) { capped = true; break; } }
    catch (e) { siteErrors.push(`${s.bucket}: ${(e as Error).message}`); }
  }

  // 3. page → accounts (a page not in any ad, e.g. a thank-you page, takes the accounts of ad pages in its folder)
  const urlOf = (o: GcsObject & { site: Site }) => `https://${o.site.website}/${o.name.slice(o.site.folder ? o.site.folder.length + 1 : 0)}`;
  const dirOf = (k: string) => k.replace(/\/[^/]*$/, "");
  const dirAccounts = new Map<string, Set<string>>();
  // From every ad URL (not only the listed pages: ad pages re-uploaded in the last 7 days are not listed, their thank-you page still is).
  for (const [k, ids] of byKey) { const d = dirOf(k); if (!dirAccounts.has(d)) dirAccounts.set(d, new Set()); for (const a of ids) dirAccounts.get(d)!.add(a); }

  // 4. conversion info for the accounts that matter (cached 24 h)
  const needed = new Set<string>();
  for (const o of objects) { const k = pageKey(urlOf(o)); for (const a of byKey.get(k) ?? dirAccounts.get(dirOf(k)) ?? []) needed.add(a); }
  const conv = new Map<string, ConvInfo | { error: string }>();
  let cdone = 0;
  await pool4([...needed], 2, async (a) => {
    const c: any = cache.get(a);
    if (c?.conv && c?.conv_at && Date.now() - +new Date(c.conv_at) < ACCOUNT_CACHE_MS) { conv.set(a, c.conv); return; }
    try { const info = await readConv(q, a, managerOf.get(a) ?? null); conv.set(a, info);
      await pool.query(`UPDATE landing_tag_accounts SET conv=$3, conv_at=NOW() WHERE workspace_id=$1 AND account_id=$2`, [ws, a, JSON.stringify(info)]); }
    catch (e) { conv.set(a, { error: String((e as Error).message).slice(0, 200) }); }
    if (++cdone % 10 === 0) await progress(id, `Reading conversion tags: ${cdone} of ${needed.size} accounts`);
  });

  // 5. read each page and decide
  const counts: Record<string, number> = { planned: 0, already: 0, skipped: 0, failed: 0 };
  let pdone = 0;
  await pool4(objects, 4, async (o) => {
    const url = urlOf(o), k = pageKey(url);
    const res = await decide(o, url, k, byKey.get(k) ?? [...(dirAccounts.get(dirOf(k)) ?? [])], !byKey.has(k), conv, token);
    counts[res.state]++;
    await pool.query(`INSERT INTO landing_tag_pages (scan_id, bucket, object_name, generation, created_at_gcs, updated_at_gcs, size, url, state, reason, plan, found, accounts, flags)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [id, o.bucket, o.name, o.generation, o.timeCreated, o.updated, o.size, url, res.state, res.reason, JSON.stringify(res.plan ?? null), JSON.stringify(res.found ?? null), JSON.stringify(res.accounts), JSON.stringify(res.flags)]);
    if (++pdone % 50 === 0) await progress(id, `Reading pages: ${pdone} of ${objects.length}`);
  });
  const notes = [
    `${used.length} of ${sites.length} saved websites are used in active Google Ads ads; only those were listed`,
    ...siteErrors.slice(0, 20), ...(siteErrors.length > 20 ? [`and ${siteErrors.length - 20} more bucket errors`] : []),
    ...(capped ? [`Only the first ${MAX_PAGES} pages were read: pick a shorter date range for the rest.`] : []),
    ...(rateLimited ? ["Google Ads asked us to slow down: some accounts were not read this time; scan again later."] : []),
    ...(unreadAccounts ? [`${unreadAccounts} active account(s) could not be read; pages used only by them show as "not used in active ads".`] : []),
  ];
  await pool.query(`UPDATE landing_tag_scans SET status='ready', counts=$2, progress=NULL, error=$3, finished_at=NOW() WHERE id=$1`,
    [id, JSON.stringify({ ...counts, total: objects.length, accountsRead: accts.length - unreadAccounts, accounts: accts.length, rules: RULES_VERSION }), notes.join(" · ") || null]);
}

type Decision = { state: "planned" | "already" | "skipped" | "failed"; reason: string; plan?: { base: string[]; event: string[]; where: string } | null; found?: Found; accounts: { id: string; tag?: string; why?: string }[]; flags: string[] };

export async function decide(o: GcsObject, url: string, k: string, accountIds: string[], inherited: boolean, conv: Map<string, any>, token: string): Promise<Decision> {
  const flags: string[] = [];
  if (!accountIds.length) return { state: "skipped", reason: "Not used in any active Google Ads ad", accounts: [], flags };
  if (inherited && !THANK_NAME.test(o.name.split("/").pop() ?? "")) return { state: "skipped", reason: "Not an ad page and not a thank-you page (policy / submit pages need no tag)", accounts: [], flags };
  const accounts: Decision["accounts"] = [];
  for (const a of accountIds) {
    const c = conv.get(a);
    if (!c) { accounts.push({ id: a, why: "Not read" }); continue; }
    if (c.error) { accounts.push({ id: a, why: `Google Ads: ${c.error}` }); continue; }
    if (c.autoTagging === false) flags.push(`${a}: auto-tagging is off (Google cannot link leads to clicks)`);
    if (c.imported) { accounts.push({ id: a, why: `Leads already counted by ${c.imported}: a web tag would count them twice` }); continue; }
    if (!c.tag) { accounts.push({ id: a, why: c.problem ?? (c.leadActions ? "No web lead conversion" : "No lead conversion in this account (decision D2: create one)") }); continue; }
    if (c.tag.counting === "MANY_PER_CLICK") flags.push(`${a}: lead conversion counts every conversion per click (should be one)`);
    if (!c.tag.primary) flags.push(`${a}: the lead conversion "${c.tag.action}" is secondary (does not steer bidding)`);
    if (c.crossAccount) flags.push(`${a}: conversions are tracked in the manager account (its tag is used)`);
    accounts.push({ id: a, tag: c.tag.sendTo ?? `${c.tag.awId} (automatic form detection)` });
  }
  const usable = accountIds.map((a) => conv.get(a)).filter((c: any) => c?.tag).map((c: any) => c.tag);
  if (!usable.length) return { state: "skipped", reason: "No account using this page has a usable lead tag", accounts, flags };
  let html: string;
  try { html = await gcsText(token, o.bucket, o.name); } catch (e) { return { state: "failed", reason: `Could not read the file: ${(e as Error).message}`, accounts, flags }; }
  const f = readPage(o.name, html);
  if (!f.head) return { state: "skipped", reason: "Not a full HTML page (no <html>, <head> or <body>): nothing is guessed", found: f, accounts, flags };
  const awIds = [...new Set(usable.map((t: any) => t.awId))];
  if (f.gtm) {
    // Same rule as Apply automatically: read the public container; it sends the account already → fine; it does not →
    // our tag can go beside it; not readable → by hand in Tag Manager.
    const sends = await gtmSends(html, awIds);
    if (sends === undefined) return { state: "skipped", reason: "Google Tag Manager is on this page and its container could not be read: add the tag inside Tag Manager", found: f, accounts, flags };
    if (sends) return { state: "already", reason: "Google Tag Manager on this page already sends this account's tag", found: f, accounts, flags };
    flags.push("Tag Manager is on this page without this account's tag: Apply automatically puts our tag beside it");
  }
  const sendTos = [...new Set(usable.filter((t: any) => !t.codeless && t.sendTo).map((t: any) => t.sendTo as string))];
  const baseMissing = awIds.filter((x) => !f.gtagIds.includes(x));
  const eventPage = f.thankYou && !f.forms;
  const eventMissing = eventPage ? sendTos.filter((s) => !f.sendTo.includes(s)) : [];
  const base = baseMissing.map((x) => (f.gtagIds.length ? `Add gtag('config', '${x}') to the Google tag already on the page` : `Add the Google tag with ${x} in <head>`));
  const already = (why: string): Decision => ({ state: "already", reason: why, found: f, accounts, flags });
  if (eventPage) {
    // The page already fires a lead event of the same Google Ads account (another conversion action / label):
    // adding ours would count every lead twice. Leave it and say so.
    const sameAccount = f.sendTo.filter((x) => awIds.some((aw) => x.startsWith(`${aw}/`)) && !sendTos.includes(x));
    if (sameAccount.length && !baseMissing.length) {
      flags.push(`Page fires ${sameAccount.join(", ")}; the account's main lead conversion is ${sendTos.join(", ") || "automatic"}: check which one is right in Google Ads`);
      return already("The lead event of this account is already on the page (another conversion label)");
    }
    if (!baseMissing.length && !eventMissing.length) return already(f.marker ? "Our tag is already on this thank-you page" : "The Google tag and the lead event are already on this thank-you page");
    return { state: "planned", reason: `Thank-you page${inherited ? " (accounts from the ad pages in the same folder)" : ""}: the lead event fires once when it opens`, plan: { base, event: eventMissing, where: "thank-you page load (one per lead)" }, found: f, accounts, flags };
  }
  if (f.iframeForm && !f.forms) return { state: "skipped", reason: "The form is inside an iframe from another site: its success cannot be seen", found: f, accounts, flags };
  if (!f.forms) return { state: "skipped", reason: f.whatsapp || f.call ? "Only WhatsApp / call buttons, no form (decision D3)" : "No form on this page", found: f, accounts, flags };
  if (usable.every((t: any) => t.codeless)) {
    if (!baseMissing.length) return already("The Google tag is here and the account detects the form by itself");
    return { state: "planned", reason: "The account uses automatic form detection: the Google tag alone is enough", plan: { base, event: [], where: "none (Google detects the form)" }, found: f, accounts, flags };
  }
  if (f.redirectsToThankYou) {
    if (!baseMissing.length) return already("The Google tag is here; the lead event belongs on the thank-you page (checked there)");
    return { state: "planned", reason: "The form goes to a thank-you page: the Google tag here, the lead event on the thank-you page", plan: { base, event: [], where: "on the thank-you page" }, found: f, accounts, flags };
  }
  if (!baseMissing.length && sendTos.every((x) => f.sendTo.includes(x))) return already("The Google tag and the lead event are already on this page");
  return { state: "skipped", reason: f.scriptSubmit ? "The form is sent by script and its success message is not a known template yet" : "Form type not known yet (needs a sample of this template)", found: f, accounts, flags };
}

// ───────────── reads for the panel ─────────────

export async function scansFor(ws: string) {
  const { rows } = await pool.query(`SELECT id, status, range_from AS "rangeFrom", range_to AS "rangeTo", progress, counts, error, created_by AS "createdBy", created_at AS "createdAt", finished_at AS "finishedAt"
    FROM landing_tag_scans WHERE workspace_id=$1 ORDER BY id DESC LIMIT 20`, [ws]);
  // Plain-words summary of the newest finished scan (one row per result + reason).
  const last = rows.find((r: any) => r.status === "ready");
  // Groups in plain words; each website counted once per group.
  const summary = last ? (await pool.query(`SELECT g, COUNT(*)::int AS n, COUNT(DISTINCT bucket)::int AS sites FROM (
      SELECT bucket, ${GROUP_SQL} AS g FROM landing_tag_pages WHERE scan_id=$1) x GROUP BY g`, [last.id])).rows : [];
  return { key: keyStatus(), sites: await readSites(ws), scans: rows, running: running.has(ws), skipDays: SKIP_DAYS, maxPages: MAX_PAGES, writeEnabled: false, commands: await setupCommands(ws), summary, summaryScan: last?.id ?? null };
}

const GROUP_SQL = `CASE WHEN state='planned' THEN 'need' WHEN state='already' THEN 'ok' WHEN state='failed' THEN 'failed'
  WHEN reason LIKE '%Tag Manager%' THEN 'gtm' WHEN reason LIKE '%usable lead tag%' THEN 'noconv' WHEN reason LIKE '%WhatsApp%' THEN 'wa' ELSE 'rest' END`;
const GROUPS = new Set(["need", "ok", "failed", "gtm", "noconv", "wa", "rest"]);

export async function scanPages(ws: string, id: number, group?: string) {
  const { rows: s } = await pool.query(`SELECT id FROM landing_tag_scans WHERE id=$1 AND workspace_id=$2`, [id, ws]);
  if (!s[0]) return null;
  // Every page of the scan (up to 20 000); page details only where the page was read, to keep it light.
  const { rows } = await pool.query(`SELECT id, bucket, object_name AS "name", url, created_at_gcs AS "created", updated_at_gcs AS "updated", state, reason, plan,
      CASE WHEN state = 'skipped' AND found IS NULL THEN NULL ELSE found END AS found, accounts, flags
    FROM landing_tag_pages WHERE scan_id=$1 AND ($2::text IS NULL OR ${GROUP_SQL} = $2) ORDER BY (state = 'planned') DESC, state, url LIMIT 20000`, [id, group && GROUPS.has(group) ? group : null]);
  return rows;
}

/** Report for one check: per Google Ads account and MCC, and what changed since the check before it. Read only. */
export async function scanReport(ws: string, id: number) {
  const { rows: sc } = await pool.query(`SELECT id, finished_at AS "finishedAt", counts->>'rules' AS rules FROM landing_tag_scans WHERE id=$1 AND workspace_id=$2 AND status='ready'`, [id, ws]);
  if (!sc[0]) return null;
  const { rows: byAccount } = await pool.query(`
    SELECT a->>'id' AS "accountId", s.name, s.manager_id AS "managerId", s.manager_name AS "managerName",
      COUNT(*) FILTER (WHERE g='need')::int AS need, COUNT(*) FILTER (WHERE g='ok')::int AS ok, COUNT(*) FILTER (WHERE g='gtm')::int AS gtm,
      COUNT(*) FILTER (WHERE g='noconv')::int AS noconv, COUNT(DISTINCT bucket)::int AS sites,
      COUNT(DISTINCT bucket) FILTER (WHERE g='need')::int AS "needSites",
      MAX(a->>'why') FILTER (WHERE g='noconv') AS why
    FROM (SELECT bucket, accounts, ${GROUP_SQL} AS g FROM landing_tag_pages WHERE scan_id=$1 AND jsonb_array_length(accounts) > 0) p
    CROSS JOIN LATERAL jsonb_array_elements(p.accounts) a
    LEFT JOIN ad_account_status s ON s.workspace_id=$2 AND s.platform='google_ads' AND s.account_id = a->>'id'
    WHERE g IN ('need','ok','gtm','noconv')
    GROUP BY 1,2,3,4 ORDER BY need DESC, noconv DESC, gtm DESC, ok DESC`, [id, ws]);
  // Only a check made with the same rules (else "fixed" would count rule changes, not real fixes).
  const { rows: prev } = sc[0].rules ? await pool.query(`SELECT id, finished_at AS "finishedAt" FROM landing_tag_scans WHERE workspace_id=$1 AND status='ready' AND id < $2 AND counts->>'rules' = $3 ORDER BY id DESC LIMIT 1`, [ws, id, sc[0].rules]) : { rows: [] as any[] };
  let compare: null | { previousId: number; previousAt: string; fixed: number; stillMissing: number; newMissing: number; fixedPages: string[]; newPages: string[] } = null;
  if (prev[0]) {
    const { rows: c } = await pool.query(`
      WITH n AS (SELECT bucket||'/'||object_name AS k, url, state FROM landing_tag_pages WHERE scan_id=$1),
           o AS (SELECT bucket||'/'||object_name AS k, state FROM landing_tag_pages WHERE scan_id=$2)
      SELECT
        (SELECT COUNT(*) FROM o JOIN n USING (k) WHERE o.state='planned' AND n.state='already')::int AS fixed,
        (SELECT COUNT(*) FROM o JOIN n USING (k) WHERE o.state='planned' AND n.state='planned')::int AS still,
        (SELECT COUNT(*) FROM n LEFT JOIN o USING (k) WHERE n.state='planned' AND (o.state IS NULL OR o.state <> 'planned'))::int AS fresh,
        (SELECT COALESCE(json_agg(url), '[]') FROM (SELECT n.url FROM o JOIN n USING (k) WHERE o.state='planned' AND n.state='already' ORDER BY 1 LIMIT 500) x) AS "fixedPages",
        (SELECT COALESCE(json_agg(url), '[]') FROM (SELECT n.url FROM n LEFT JOIN o USING (k) WHERE n.state='planned' AND (o.state IS NULL OR o.state <> 'planned') ORDER BY 1 LIMIT 500) x) AS "newPages"`, [id, prev[0].id]);
    compare = { previousId: prev[0].id, previousAt: prev[0].finishedAt, fixed: c[0].fixed, stillMissing: c[0].still, newMissing: c[0].fresh, fixedPages: c[0].fixedPages, newPages: c[0].newPages };
  }
  return { id, finishedAt: sc[0].finishedAt, byAccount, compare };
}

/** A failed / stuck scan after a restart: mark it so the page does not wait for ever. */
/** Does a Tag Manager container on the page already send one of these Google Ads ids? undefined = not readable. */
const gtmCache = new Map<string, { at: number; text: Promise<string | null> }>();
export async function gtmSends(html: string, awIds: string[]): Promise<boolean | undefined> {
  const ids = [...new Set(html.match(/GTM-[A-Z0-9]{4,10}/g) ?? [])];
  if (!ids.length) return undefined;
  const texts = await Promise.all(ids.map((id) => {
    const c = gtmCache.get(id);
    if (c && Date.now() - c.at < 3600_000) return c.text;
    const text = fetch(`https://www.googletagmanager.com/gtm.js?id=${id}`, { signal: AbortSignal.timeout(15_000) }).then(async (r) => (r.ok ? r.text() : null)).catch(() => null);
    gtmCache.set(id, { at: Date.now(), text });
    return text;
  }));
  if (texts.some((t) => t === null)) return undefined;
  return texts.some((t) => awIds.some((aw) => t!.includes(aw.replace(/^AW-/, ""))));
}

/** Every 6 hours a check runs by itself for each workspace with Google Cloud connected and websites added (all pages,
 *  all dates), so Landing pages shows the current state when opened. Old checks: pages kept 7 days (newest 3 always). */
export function startAutoScans(): void {
  const tick = async () => {
    if (!keyStatus().connected) return;
    const { rows } = await pool.query<{ key: string }>(`SELECT key FROM platform_settings WHERE key LIKE 'landing_tags:%'`);
    for (const r of rows) {
      const ws = r.key.slice("landing_tags:".length);
      try {
        const { rows: last } = await pool.query(`SELECT created_at, status FROM landing_tag_scans WHERE workspace_id=$1 ORDER BY id DESC LIMIT 1`, [ws]);
        if (last[0] && (last[0].status === "running" || Date.now() - +new Date(last[0].created_at) < AUTO_SCAN_EVERY_MS)) continue;
        const res = await startScan(ws, "automatic (every 6 hours)", "2015-01-01", new Date().toISOString());
        if (res.error) logger.info({ ws, why: res.error }, "landing tags: automatic check not started");
        await pool.query(`DELETE FROM landing_tag_pages WHERE scan_id IN (SELECT id FROM landing_tag_scans WHERE workspace_id=$1 AND created_at < NOW() - make_interval(days => $2)
          AND id NOT IN (SELECT id FROM landing_tag_scans WHERE workspace_id=$1 ORDER BY id DESC LIMIT 3))`, [ws, KEEP_SCAN_DAYS]);
      } catch (e) { logger.warn({ ws, err: (e as Error).message }, "landing tags: automatic check failed to start"); }
    }
  };
  setTimeout(() => void tick(), 5 * 60_000).unref();
  setInterval(() => void tick(), 30 * 60_000).unref();
}

export async function closeStaleScans(): Promise<void> {
  await pool.query(`UPDATE landing_tag_scans SET status='failed', error='The server restarted during the scan: start it again.', finished_at=NOW() WHERE status='running'`).catch(() => {});
}

// ───────────── making the lead conversion (button on Landing pages → No lead conversion) ─────────────

export interface LeadConvResult {
  error?: string; created?: boolean; existing?: string;
  name?: string; sendTo?: string | null; eventSnippet?: string | null; googleTag?: string | null; message?: string;
}

/**
 * The team's lead conversion for one Google Ads account, made only when the account has no web lead conversion at all
 * (same reading as the check: readConv). An account that already has one, or counts leads by import, or whose lead
 * conversion belongs to the manager account gets nothing new (two lead conversions would split the counts). Measures only.
 */
export async function createLeadConversion(ws: string, actorId: string, accountId: string, name: string): Promise<LeadConvResult> {
  const cid = String(accountId ?? "").replace(/\D/g, "");
  const nm = String(name ?? "").replace(/\s+/g, " ").trim();
  if (!/^\d{10}$/.test(cid)) return { error: "Give the 10-digit Google Ads account number." };
  if (nm.length < 2 || nm.length > 100) return { error: "Give the project's name (2 to 100 letters): the conversion is named after it." };
  const { rows } = await pool.query<{ status: string; manager_id: string | null; name: string | null }>(
    `SELECT status, manager_id, name FROM ad_account_status WHERE workspace_id = $1 AND platform = 'google_ads' AND account_id = $2 LIMIT 1`, [ws, cid]);
  const acc = rows[0];
  if (!acc) return { error: "This account is not in your Google Ads login (Account status lists your accounts)." };
  if (acc.status !== "ENABLED") return { error: `This account is ${acc.status.toLowerCase()} in Google Ads: nothing was made.` };
  const q = await adsCtx(ws);
  const info = await readConv(q, cid, acc.manager_id);
  if (info.tag) return { created: false, existing: info.tag.action, sendTo: info.tag.sendTo, message: `The account already has the lead conversion "${info.tag.action}". Nothing new was made: run a new check to see its code on the pages.` };
  if (info.problem) return { error: `${info.problem}. Nothing was made, so leads are not counted twice: check it in Google Ads (Goals → Conversions).` };
  if (info.imported) return { error: `The account already counts leads by import: ${info.imported}. Nothing was made, so leads are not counted twice.` };
  if (info.leadActions) return { error: "The account has a lead conversion that is not on the website. Nothing was made: check it in Google Ads (Goals → Conversions)." };
  const { callTool } = await import("./toolBridge.js");
  const out = await callTool({ userId: ws, allowGoLive: false, actorId }, "google_create_conversion_action", { customerId: cid, name: nm, teamLeadForm: true });
  if (!out.ok) return { error: out.text.slice(0, 600) };
  const j = (out.json ?? {}) as Record<string, any>;
  if (!j.resource_name) return { error: "Google gave an unexpected answer. Check Goals → Conversions in Google Ads before trying again." };
  logger.info({ ws, cid, name: nm, conversion: j.conversion_id }, "team lead conversion made from Landing pages");
  return { created: true, name: nm, sendTo: j.send_to ?? null, eventSnippet: j.event_snippet ?? null, googleTag: j.google_tag ?? null, message: j.message };
}

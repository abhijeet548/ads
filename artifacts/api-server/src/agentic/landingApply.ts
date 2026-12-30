/**
 * Landing page tags, phase 2: apply the conversion tag with one click, and keep it there (owner, 30 Dec 2026).
 *
 * Every page goes: check first → act only when the tag is missing or wrong → back up → write (only if the file did not
 * change since it was read) → read back (only our block differs) → live check → record. Undo removes our block only.
 *
 * Kinds of page, each handled on its own (nothing guessed; anything unknown is skipped with its reason):
 *  - thank-you page (no form, name thank / thanks / success …): Google tag + the lead event, once per page load;
 *  - ad page / form page in a folder that has a thank-you page: Google tag only (it keeps the ad click for the lead);
 *  - account with automatic form detection (codeless): Google tag only;
 *  - page that already has the Google tag (another id): only gtag('config', …) is added, the loader is not repeated;
 *  - page that already fires this account's lead event (any label): left as it is (no double count), flagged;
 *  - our block there but for an old tag (conversion changed): the block is replaced;
 *  - Tag Manager on the page: its public container (gtm.js) is read; it already sends this account → left alone (no double
 *    count); it does not → our tag is added beside it (Google supports both); container unreadable → skipped;
 *  - iframe forms, compressed files, no </head>, no thank-you page to fire on, no usable lead tag: skipped.
 *
 * Websites someone applied are "managed": the keeper (every 2 hours, one process at a time via a database lock) lists
 * their files, re-reads only what changed (the page builder re-uploads pages and wipes tags), re-applies, and once a day
 * re-checks everything incl. the live site. Google limits never stop it: a site that is slowed down waits for the next round.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GoogleAuth } from "google-auth-library";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { KEY_FILE, MARKER, adsCtx, keyStatus, pageKey, readConv, readPage, readSites, type Found, type Site } from "./landingTags.js";

const GCS = "https://storage.googleapis.com/storage/v1";
const UPLOAD = "https://storage.googleapis.com/upload/storage/v1";
const BACKUP_DIR = join(process.env.UPLOAD_DIR ?? join(process.cwd(), "uploads"), "private", "landing-backups");
const THANK_NAME = /thank|thanks|success|dhanyavad|shukriya/i;
const NO_TAG_NAME = /(privacy|terms|disclaimer|policy|404|submit|proxy)[^/]*\.html?$/i;
const SETTLE_MS = 15 * 60_000;            // a file changed in the last 15 minutes may still be publishing: next round
const KEEPER_EVERY_MS = 2 * 3600_000;
const FULL_EVERY_MS = 24 * 3600_000;
const ACCOUNT_CACHE_MS = 24 * 3600_000;
const WRITES_PER_ROUND = 400;              // the rest continues next round (never one huge burst)
const BLOCK_RE = new RegExp(`\\n?[ \\t]*<!--\\s*${MARKER}\\b[^>]*-->[\\s\\S]*?<!--\\s*/${MARKER}\\s*-->[ \\t]*\\n?`, "g");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function ensureApplyTables(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS landing_tag_managed (
      workspace_id VARCHAR(36) NOT NULL, bucket VARCHAR(222) NOT NULL, folder TEXT NOT NULL DEFAULT '', website TEXT NOT NULL,
      auto BOOLEAN NOT NULL DEFAULT TRUE, status VARCHAR(20) NOT NULL DEFAULT 'queued', note TEXT, counts JSONB,
      added_by VARCHAR(255), added_at TIMESTAMP NOT NULL DEFAULT NOW(), last_run_at TIMESTAMP, last_full_at TIMESTAMP,
      PRIMARY KEY (workspace_id, bucket, folder));
    CREATE TABLE IF NOT EXISTS landing_tag_applied (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, bucket VARCHAR(222) NOT NULL, object_name TEXT NOT NULL,
      url TEXT, kind VARCHAR(20), aw_ids JSONB, send_tos JSONB, accounts JSONB, state VARCHAR(20) NOT NULL,
      reason TEXT, gen_seen VARCHAR(40), gen_written VARCHAR(40), backup TEXT, live VARCHAR(20), flags JSONB,
      times INTEGER NOT NULL DEFAULT 0, first_at TIMESTAMP, applied_at TIMESTAMP, checked_at TIMESTAMP,
      CONSTRAINT landing_tag_applied_obj UNIQUE (workspace_id, bucket, object_name));
    CREATE INDEX IF NOT EXISTS landing_tag_applied_ws_idx ON landing_tag_applied (workspace_id, bucket);
    CREATE TABLE IF NOT EXISTS landing_tag_log (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, at TIMESTAMP NOT NULL DEFAULT NOW(), bucket VARCHAR(222),
      object_name TEXT, action VARCHAR(30) NOT NULL, detail TEXT, actor VARCHAR(255));
    CREATE INDEX IF NOT EXISTS landing_tag_log_ws_idx ON landing_tag_log (workspace_id, id DESC);
    UPDATE landing_tag_managed SET status='queued' WHERE status='running';
  `);
}

// ───────────── Google Cloud (write) ─────────────

let tokCache: { t: string; at: number } | null = null;
/** Full control: needed to keep each page's own public access (these buckets use per-file access lists). */
async function rwToken(): Promise<string> {
  if (tokCache && Date.now() - tokCache.at < 40 * 60_000) return tokCache.t;
  const auth = new GoogleAuth({ keyFile: KEY_FILE, scopes: ["https://www.googleapis.com/auth/devstorage.full_control"] });
  const t = (await (await auth.getClient()).getAccessToken()).token;
  if (!t) throw new Error("Google Cloud gave no access token for the key file.");
  tokCache = { t, at: Date.now() };
  return t;
}

export class SlowDown extends Error { slow = true; }
async function gcs(url: string, init: RequestInit = {}, okStatus: number[] = []): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { ...init, headers: { Authorization: `Bearer ${await rwToken()}`, ...(init.headers ?? {}) } });
    if (r.ok || okStatus.includes(r.status)) return r;
    if (r.status === 401 && attempt < 1) { tokCache = null; continue; }
    if ((r.status === 429 || r.status >= 500) && attempt < 4) { await sleep(1500 * 2 ** attempt); continue; }
    if (r.status === 429) throw new SlowDown("Google Cloud asked us to slow down");
    const j: any = await r.json().catch(() => ({}));
    throw new Error(r.status === 412 ? "The file changed while we worked on it" : r.status === 403 ? "No permission to change files in this bucket" : j?.error?.message ?? `Google Cloud answered ${r.status}`);
  }
}

export interface Obj { name: string; generation: string; updated: string; size: number; contentType?: string; contentEncoding?: string; cacheControl?: string; contentDisposition?: string; contentLanguage?: string; metadata?: Record<string, string> }
export async function listObjects(bucket: string, folder: string): Promise<Obj[]> {
  const out: Obj[] = []; let pageToken = "";
  do {
    const u = new URL(`${GCS}/b/${encodeURIComponent(bucket)}/o`);
    if (folder) u.searchParams.set("prefix", `${folder}/`);
    u.searchParams.set("maxResults", "1000");
    u.searchParams.set("fields", "items(name,generation,updated,size,contentType,contentEncoding,cacheControl,contentDisposition,contentLanguage,metadata),nextPageToken");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const j: any = await (await gcs(u.toString())).json();
    for (const o of j.items ?? []) if (/\.html?$/i.test(o.name) || /text\/html/i.test(o.contentType ?? "")) out.push({ ...o, size: Number(o.size ?? 0) });
    pageToken = j.nextPageToken ?? "";
  } while (pageToken);
  return out;
}
export async function readObj(bucket: string, name: string, generation: string): Promise<string> {
  const r = await gcs(`${GCS}/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}?alt=media&generation=${generation}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 3_000_000) throw new Error("Page file is over 3 MB");
  return buf.toString("utf8");
}
/** Anyone can open the file straight from Google Cloud (how these sites are served). */
export async function isPublic(bucket: string, name: string): Promise<boolean> {
  const r = await fetch(`https://storage.googleapis.com/${encodeURIComponent(bucket)}/${name.split("/").map(encodeURIComponent).join("/")}`, { method: "HEAD", cache: "no-store" }).catch(() => null);
  return !!r && r.status === 200;
}
/** Writes the page only if it is still the version we read; keeps its type, caching, headers and public access. */
export async function writeObj(bucket: string, o: Obj, html: string, publicRead: boolean): Promise<string> {
  const meta: Record<string, unknown> = { name: o.name, contentType: o.contentType || "text/html; charset=utf-8" };
  for (const k of ["cacheControl", "contentDisposition", "contentLanguage", "metadata"] as const) if (o[k]) meta[k] = o[k];
  const boundary = `drx${createHash("md5").update(String(Math.random())).digest("hex")}`;
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${meta.contentType}\r\n\r\n`),
    Buffer.from(html, "utf8"), Buffer.from(`\r\n--${boundary}--`),
  ]);
  const u = new URL(`${UPLOAD}/b/${encodeURIComponent(bucket)}/o`);
  u.searchParams.set("uploadType", "multipart"); u.searchParams.set("ifGenerationMatch", o.generation);
  if (publicRead) u.searchParams.set("predefinedAcl", "publicRead");
  const r = await gcs(u.toString(), { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
  return String(((await r.json()) as any).generation);
}

// ───────────── the tag block ─────────────

interface Want { awIds: string[]; sendTos: string[]; event: boolean }
const markerText = (w: Want) => `${MARKER} v1 aw=${w.awIds.join(",")}${w.event && w.sendTos.length ? ` send=${w.sendTos.join(",")}` : ""}`;

/** Our block: the Google tag (loader only when the page has none) + config per account (+ the lead event). */
export function buildBlock(w: Want, f: Found): string {
  const loader = !f.gtagIds.length ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${w.awIds[0]}"></script>\n` : "";
  const lines = [
    "window.dataLayer = window.dataLayer || [];", "function gtag(){dataLayer.push(arguments);}",
    ...(!f.gtagIds.length ? ["gtag('js', new Date());"] : []),
    ...w.awIds.map((id) => `gtag('config', '${id}');`),
    ...(w.event ? w.sendTos.map((s) => `gtag('event', 'conversion', {'send_to': '${s}'});`) : []),
  ];
  return `<!-- ${markerText(w)} -->\n${loader}<script>\n${lines.join("\n")}\n</script>\n<!-- /${MARKER} -->\n`;
}
export const stripBlock = (html: string) => html.replace(BLOCK_RE, "\n");
/** Our block right before </head>; a page without one (still the head for the
 *  browser): after <head>, else before <body, else after <html …>. The page's own code is untouched. */
export function insertBlock(html: string, block: string): string | null {
  const clean = stripBlock(html);
  let i = clean.search(/<\/head\s*>/i);
  const after = (re: RegExp) => { const m = re.exec(clean); return m ? m.index + m[0].length : -1; };
  if (i < 0) i = after(/<head(?:\s[^>]*)?>/i);
  if (i < 0) i = clean.search(/<body\b/i);
  if (i < 0) i = after(/<html\b[^>]*>/i);
  if (i < 0) return null;
  return clean.slice(0, i) + (clean[i - 1] === "\n" ? "" : "\n") + block + clean.slice(i);
}

// ───────────── deciding per page (apply) ─────────────

type Plan = { act: "write" | "ok" | "skip"; reason: string; want?: Want; flags: string[]; kind?: string };

/** What this page needs. Pure: the page, its accounts' tags and whether its folder has a thank-you page. */
export function planPage(name: string, html: string, o: Pick<Obj, "contentEncoding">, tags: { id: string; awId: string; sendTo: string | null; codeless: boolean }[],
  adPage: boolean, folderHasThanks: boolean, gtmHas?: (awId: string) => boolean | undefined): Plan {
  const flags: string[] = [];
  const file = name.split("/").pop() ?? "";
  if (o.contentEncoding) return { act: "skip", reason: `Compressed file (${o.contentEncoding}): not changed`, flags };
  if (NO_TAG_NAME.test(file)) return { act: "skip", reason: "Policy / submit page: needs no tag", flags };
  const f = readPage(name, html);
  if (!f.head) return { act: "skip", reason: "Not a full HTML page (no <html>, <head> or <body>)", flags };
  if (!tags.length) return { act: "skip", reason: "No account using this page has a usable lead tag", flags };
  if (f.gtm) {
    const seen = tags.map((t) => gtmHas?.(t.awId));
    if (seen.some((x) => x === undefined)) return { act: "skip", reason: "Google Tag Manager is on this page and its container could not be read: add the tag inside Tag Manager", flags };
    if (seen.some((x) => x)) return { act: "ok", reason: "Google Tag Manager on this page already sends this account's tag", flags };
    flags.push("Tag Manager is on this page without this account's tag: our tag was added beside it");
  }
  const thank = THANK_NAME.test(file) && !f.forms;
  const awIds = [...new Set(tags.map((t) => t.awId))];
  const sendTos = [...new Set(tags.filter((t) => !t.codeless && t.sendTo).map((t) => t.sendTo as string))];
  // Ids already on the page outside our block count as there.
  const outside = readPage(name, stripBlock(html));
  const needIds = awIds.filter((x) => !outside.gtagIds.includes(x));
  let want: Want; let kind: string;
  if (thank) {
    // The page already fires a lead event of the same account (any label): ours would count each lead twice.
    const same = outside.sendTo.filter((x) => awIds.some((aw) => x.startsWith(`${aw}/`)));
    const needEvents = same.length ? [] : sendTos;
    if (same.length && sendTos.some((s) => !same.includes(s))) flags.push(`Page fires ${same.join(", ")}; the account's main lead conversion is ${sendTos.join(", ")}: check which one is right in Google Ads`);
    want = { awIds: needIds, sendTos: needEvents, event: needEvents.length > 0 }; kind = "thank-you";
  } else if (f.forms || adPage) {
    if (f.iframeForm && !f.forms) return { act: "skip", reason: "The form is inside an iframe from another site", flags };
    const allCodeless = tags.every((t) => t.codeless);
    if (!allCodeless && !folderHasThanks) return { act: "skip", reason: "No thank-you page in this folder to count the lead on (form type needs a sample)", flags };
    want = { awIds: needIds, sendTos: [], event: false }; kind = allCodeless ? "form (automatic detection)" : "ad / form page";
  } else return { act: "skip", reason: "Not an ad, form or thank-you page", flags };
  // What our block must hold: missing ids, plus ids our own block already carried (so an update keeps them).
  if (!want.awIds.length && !want.event) {
    const ours = new RegExp(`<!--\\s*${MARKER}\\b`).test(html);
    return { act: ours ? "write" : "ok", reason: ours ? "Our old block is no longer needed: removed" : thank ? "Google tag and lead event already on the page" : "Google tag already on the page", flags, kind, want: ours ? { awIds: [], sendTos: [], event: false } : undefined };
  }
  const current = new RegExp(`<!--\\s*${MARKER}\\s+([^>]*?)-->`).exec(html)?.[1]?.trim();
  if (current && `${MARKER} ${current}` === markerText(want) && f.gtagIds.length) return { act: "ok", reason: "Our tag is already here and up to date", flags, kind };
  return { act: "write", reason: current ? "Our tag was out of date (the account's tag changed): replaced" : `Tag added (${kind})`, want, flags, kind };
}

// ───────────── one website ─────────────

interface SiteCtx { ws: string; site: Site; actor: string; full: boolean; dry?: { name: string; act: string; reason: string; kind?: string; flags: string[]; want?: Want }[] }
type Tag = { id: string; awId: string; sendTo: string | null; codeless: boolean };

/** Accounts per page key for this website, from the 24 h cache; refreshed for its accounts when older. */
async function accountsFor(ws: string, website: string, q: Awaited<ReturnType<typeof adsCtx>> | null, full = false) {
  const { rows } = await pool.query(`SELECT account_id, manager_id, urls, conv, conv_at, read_at FROM landing_tag_accounts WHERE workspace_id=$1`, [ws]);
  // Daily: the ad URLs of the accounts linked to this website are read again (new / paused ads), 24 h cache.
  if (full && q) {
    const linked = rows.filter((r: any) => ((r.urls ?? []) as string[]).some((k) => k.split("/")[0] === website) && (!r.read_at || Date.now() - +new Date(r.read_at) > ACCOUNT_CACHE_MS));
    for (const r of linked) {
      try {
        const [ads, groups] = await Promise.all([
          q(r.account_id, r.manager_id, `SELECT ad_group_ad.ad.final_urls FROM ad_group_ad WHERE campaign.status = 'ENABLED' AND ad_group.status = 'ENABLED' AND ad_group_ad.status = 'ENABLED' LIMIT 5000`),
          q(r.account_id, r.manager_id, `SELECT asset_group.final_urls FROM asset_group WHERE campaign.status = 'ENABLED' AND asset_group.status = 'ENABLED' LIMIT 2000`),
        ]);
        const urls = [...new Set([...ads.flatMap((x: any) => x.adGroupAd?.ad?.finalUrls ?? []), ...groups.flatMap((x: any) => x.assetGroup?.finalUrls ?? [])].map(pageKey).filter(Boolean))].slice(0, 2000);
        await pool.query(`UPDATE landing_tag_accounts SET urls=$3, read_at=NOW(), error=NULL WHERE workspace_id=$1 AND account_id=$2`, [ws, r.account_id, JSON.stringify(urls)]);
        r.urls = urls;
      } catch (e: any) { if (e?.rateLimit) throw new SlowDown("Google Ads asked us to slow down"); }
      await sleep(300);
    }
  }
  const { rows: en } = await pool.query(`SELECT account_id FROM ad_account_status WHERE workspace_id=$1 AND platform='google_ads' AND status='ENABLED'`, [ws]);
  const enabled = new Set(en.map((r: any) => r.account_id));
  const byKey = new Map<string, string[]>();
  for (const r of rows) if (enabled.has(r.account_id)) for (const k of (r.urls ?? []) as string[]) if (k.split("/")[0] === website) byKey.set(k, [...(byKey.get(k) ?? []), r.account_id]);
  const ids = [...new Set([...byKey.values()].flat())];
  const tags = new Map<string, Tag | { why: string }>();
  for (const id of ids) {
    const r: any = rows.find((x: any) => x.account_id === id);
    let conv = r?.conv;
    if (q && (!conv || !r.conv_at || Date.now() - +new Date(r.conv_at) > ACCOUNT_CACHE_MS)) {
      try { conv = await readConv(q, id, r?.manager_id ?? null); await pool.query(`UPDATE landing_tag_accounts SET conv=$3, conv_at=NOW() WHERE workspace_id=$1 AND account_id=$2`, [ws, id, JSON.stringify(conv)]); }
      catch (e: any) { if (e?.rateLimit) throw new SlowDown("Google Ads asked us to slow down"); tags.set(id, { why: `Google Ads: ${String(e?.message ?? e).slice(0, 150)}` }); continue; }
    }
    if (!conv) { tags.set(id, { why: "Not read yet" }); continue; }
    if (conv.imported) { tags.set(id, { why: `Leads already counted by ${conv.imported}` }); continue; }
    if (!conv.tag) { tags.set(id, { why: conv.problem ?? "No lead conversion (use Create lead conversion)" }); continue; }
    tags.set(id, { id, awId: conv.tag.awId, sendTo: conv.tag.sendTo, codeless: conv.tag.codeless });
  }
  return { byKey, tags };
}

async function log(ws: string, bucket: string, obj: string | null, action: string, detail: string, actor = "keeper") {
  await pool.query(`INSERT INTO landing_tag_log (workspace_id, bucket, object_name, action, detail, actor) VALUES ($1,$2,$3,$4,$5,$6)`, [ws, bucket, obj, action, detail.slice(0, 1000), actor]);
}

/** Live site shows our block (the domain, then www.): ok / old (cache or not yet) / unreachable. */
async function liveCheck(website: string, path: string, want: Want | undefined): Promise<string> {
  for (const host of [website, `www.${website}`]) {
    const r = await fetch(`https://${host}/${path}?drxcheck=${Date.now()}`, { redirect: "follow", signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (!r || !r.ok) continue;
    const t = await r.text().catch(() => "");
    if (!want || (want.awIds.every((a) => t.includes(a)) && want.sendTos.every((s) => t.includes(s)))) return "ok";
    return "old";
  }
  return "unreachable";
}

export async function runSite(c: SiteCtx): Promise<Record<string, number>> {
  const { ws, site } = c;
  const counts: Record<string, number> = { written: 0, ok: 0, skipped: 0, failed: 0, waiting: 0 };
  const q = await adsCtx(ws).catch(() => null);
  const { byKey, tags } = await accountsFor(ws, site.website, q, c.full);
  const objs = await listObjects(site.bucket, site.folder);
  const { rows: prev } = await pool.query(`SELECT object_name, gen_seen, gen_written, aw_ids, send_tos, state FROM landing_tag_applied WHERE workspace_id=$1 AND bucket=$2`, [ws, site.bucket]);
  const seen = new Map(prev.map((r: any) => [r.object_name, r]));
  const rel = (n: string) => n.slice(site.folder ? site.folder.length + 1 : 0);
  // Folder of a page key: "site/city" (folder main page) stays itself; "site/city/thanks.html" → "site/city".
  const dirOf = (k: string) => (/\.[a-z0-9]{2,5}$/i.test(k.split("/").pop() ?? "") && k.includes("/") ? k.replace(/\/[^/]*$/, "") : k);
  const thanksDirs = new Set(objs.filter((o) => THANK_NAME.test(o.name.split("/").pop() ?? "")).map((o) => dirOf(pageKey(`https://${site.website}/${rel(o.name)}`))));
  const dirAcc = new Map<string, Set<string>>();
  for (const [k, ids] of byKey) { const d = dirOf(k); if (!dirAcc.has(d)) dirAcc.set(d, new Set()); ids.forEach((i) => dirAcc.get(d)!.add(i)); }
  // Tag Manager containers are public: read once per round, to see whether they already send the account's tag.
  const gtmText = new Map<string, Promise<string | null>>();
  const container = (id: string) => {
    if (!gtmText.has(id)) gtmText.set(id, fetch(`https://www.googletagmanager.com/gtm.js?id=${id}`, { signal: AbortSignal.timeout(15_000) })
      .then(async (r) => (r.ok ? r.text() : null)).catch(() => null));
    return gtmText.get(id)!;
  };
  for (const o of objs) {
    const url = `https://${site.website}/${rel(o.name)}`, k = pageKey(url);
    const p: any = seen.get(o.name);
    // Check first: unchanged since our last look and not a daily full check → nothing to do.
    if (!c.full && p && p.gen_seen === o.generation && ["ok", "applied", "skipped"].includes(p.state)) { counts.ok++; continue; }
    if (p?.gen_written !== o.generation && Date.now() - +new Date(o.updated) < SETTLE_MS) { counts.waiting++; continue; } // our own write needs no wait
    const adPage = byKey.has(k);
    const accIds = [...(byKey.get(k) ?? dirAcc.get(dirOf(k)) ?? [])];
    const usable = accIds.map((a) => tags.get(a)).filter((t): t is Tag => !!t && "awId" in t);
    const whyNot = accIds.map((a) => tags.get(a)).filter((t): t is { why: string } => !!t && "why" in t).map((t) => t.why);
    const save = async (state: string, reason: string, extra: Record<string, unknown> = {}) => {
      await pool.query(`INSERT INTO landing_tag_applied (workspace_id, bucket, object_name, url, state, reason, gen_seen, accounts, checked_at, kind, aw_ids, send_tos, gen_written, backup, live, flags, times, first_at, applied_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),$9,$10,$11,$12,$13,$14,$15,$16, CASE WHEN $16::int > 0 THEN NOW() END, CASE WHEN $16::int > 0 THEN NOW() END)
        ON CONFLICT (workspace_id, bucket, object_name) DO UPDATE SET url=EXCLUDED.url, state=EXCLUDED.state, reason=EXCLUDED.reason, gen_seen=EXCLUDED.gen_seen,
          accounts=EXCLUDED.accounts, checked_at=NOW(), kind=COALESCE(EXCLUDED.kind, landing_tag_applied.kind),
          aw_ids=COALESCE(EXCLUDED.aw_ids, landing_tag_applied.aw_ids), send_tos=COALESCE(EXCLUDED.send_tos, landing_tag_applied.send_tos),
          gen_written=COALESCE(EXCLUDED.gen_written, landing_tag_applied.gen_written), backup=COALESCE(EXCLUDED.backup, landing_tag_applied.backup),
          live=COALESCE(EXCLUDED.live, landing_tag_applied.live), flags=EXCLUDED.flags, times=landing_tag_applied.times + EXCLUDED.times,
          first_at=COALESCE(landing_tag_applied.first_at, EXCLUDED.first_at), applied_at=COALESCE(EXCLUDED.applied_at, landing_tag_applied.applied_at)`,
        [ws, site.bucket, o.name, url, state, reason, extra.gen ?? o.generation, JSON.stringify(accIds), extra.kind ?? null, extra.aw ? JSON.stringify(extra.aw) : null,
         extra.send ? JSON.stringify(extra.send) : null, extra.written ?? null, extra.backup ?? null, extra.live ?? null, JSON.stringify(extra.flags ?? []), extra.times ?? 0]);
    };
    try {
      if (!accIds.length && !p) { counts.skipped++; c.dry?.push({ name: o.name, act: "skip", reason: "Not linked to an active ad", flags: [] }); continue; } // not linked to an active ad: not recorded (keeps the list short)
      const html = await readObj(site.bucket, o.name, o.generation);
      const gtmIds = [...new Set(html.match(/GTM-[A-Z0-9]{4,10}/g) ?? [])];
      const texts = await Promise.all(gtmIds.map(container));
      const gtmHas = (awId: string) => (!gtmIds.length || texts.some((t) => t === null) ? undefined : texts.some((t) => t!.includes(awId.replace(/^AW-/, ""))));
      const plan = planPage(o.name, html, o, usable, adPage, thanksDirs.has(dirOf(k)), gtmHas);
      if (c.dry) { // dry run: decide only, nothing written or recorded
        c.dry.push({ name: o.name, act: plan.act, reason: plan.act === "skip" && whyNot.length && !usable.length ? whyNot.join("; ") : plan.reason, kind: plan.kind, flags: plan.flags, want: plan.want });
        continue;
      }
      if (plan.act === "skip") { counts.skipped++; await save("skipped", whyNot.length && !usable.length ? whyNot.join("; ") : plan.reason, { flags: plan.flags }); continue; }
      if (plan.act === "ok") {
        counts.ok++;
        const live = c.full && p?.state === "applied" ? await liveCheck(site.website, rel(o.name), { awIds: p.aw_ids ?? [], sendTos: p.send_tos ?? [], event: true }) : undefined;
        await save(p?.gen_written === o.generation ? "applied" : "ok", plan.reason, { flags: plan.flags, live });
        continue;
      }
      if (counts.written >= WRITES_PER_ROUND) { counts.waiting++; continue; }
      const next = plan.want && (plan.want.awIds.length || plan.want.event) ? insertBlock(html, buildBlock(plan.want, readPage(o.name, stripBlock(html)))) : stripBlock(html);
      if (!next) { counts.skipped++; await save("skipped", "No </head> to put the tag in"); continue; }
      // Safety: only our block may differ.
      if (stripBlock(next).replace(/\s+/g, "") !== stripBlock(html).replace(/\s+/g, "")) throw new Error("Safety check: more than our block would change");
      const pub = await isPublic(site.bucket, o.name);
      const backup = join(BACKUP_DIR, site.bucket, `${o.name}.${o.generation}.html`);
      if (!existsSync(backup)) { mkdirSync(dirname(backup), { recursive: true }); writeFileSync(backup, html, { mode: 0o600 }); }
      const gen = await writeObj(site.bucket, o, next, pub);
      // Read back: our block is there and nothing else changed; the page is still open to everyone.
      const back = await readObj(site.bucket, o.name, gen);
      const okBack = back === next && (!pub || await isPublic(site.bucket, o.name));
      if (!okBack) {
        await writeObj(site.bucket, { ...o, generation: gen }, html, pub).catch(() => null);
        throw new Error("Read-back check failed: the original page was put back");
      }
      const live = await liveCheck(site.website, rel(o.name), plan.want);
      counts.written++;
      await save("applied", plan.reason, { gen, written: gen, backup, live, kind: plan.kind, aw: plan.want?.awIds ?? [], send: plan.want?.event ? plan.want.sendTos : [], flags: plan.flags, times: 1 });
      await log(ws, site.bucket, o.name, p?.gen_written && p.gen_written !== o.generation ? "re-applied" : "applied", `${plan.reason} · live ${live}`, c.actor);
      await sleep(150);
    } catch (e: any) {
      if (e instanceof SlowDown || e?.slow) throw e;
      counts.failed++;
      await save("failed", String(e?.message ?? e).slice(0, 300));
      await log(ws, site.bucket, o.name, "failed", String(e?.message ?? e), c.actor);
    }
  }
  return counts;
}

// ───────────── managing websites, the keeper ─────────────

export async function applySites(ws: string, actor: string, which: { bucket: string; folder?: string }[] | "all-needed"): Promise<{ queued: number; error?: string }> {
  if (!keyStatus().connected) return { queued: 0, error: "Google Cloud is not connected yet (Setup)." };
  const sites = (await readSites(ws)).filter((s) => s.website);
  let pick: Site[];
  if (which === "all-needed") {
    const { rows } = await pool.query(`SELECT DISTINCT bucket FROM landing_tag_pages WHERE scan_id=(SELECT id FROM landing_tag_scans WHERE workspace_id=$1 AND status='ready' ORDER BY id DESC LIMIT 1) AND state='planned'`, [ws]);
    const b = new Set(rows.map((r: any) => r.bucket));
    pick = sites.filter((s) => b.has(s.bucket));
  } else pick = sites.filter((s) => which.some((w) => w.bucket === s.bucket && (w.folder ?? s.folder) === s.folder));
  if (!pick.length) return { queued: 0, error: "No matching website (add it under Setup first)." };
  for (const s of pick) await pool.query(`INSERT INTO landing_tag_managed (workspace_id, bucket, folder, website, auto, status, added_by) VALUES ($1,$2,$3,$4,TRUE,'queued',$5)
    ON CONFLICT (workspace_id, bucket, folder) DO UPDATE SET auto=TRUE, status='queued', website=EXCLUDED.website`, [ws, s.bucket, s.folder, s.website, actor]);
  await log(ws, pick.length === 1 ? pick[0].bucket : "", null, "turned-on", `${pick.length} website(s) set to automatic tagging`, actor);
  void keeperRound(true).catch(() => null);
  return { queued: pick.length };
}

/** Undo for a website: our block removed from every page (the page builder's own changes kept), automatic upkeep off. */
export async function undoSite(ws: string, actor: string, bucket: string, folder = ""): Promise<{ removed: number; error?: string }> {
  await pool.query(`UPDATE landing_tag_managed SET auto=FALSE, status='off' WHERE workspace_id=$1 AND bucket=$2 AND folder=$3`, [ws, bucket, folder]);
  const objs = await listObjects(bucket, folder);
  let removed = 0;
  for (const o of objs) {
    const html = await readObj(bucket, o.name, o.generation);
    if (!new RegExp(`<!--\\s*${MARKER}\\b`).test(html)) continue;
    const pub = await isPublic(bucket, o.name);
    await writeObj(bucket, o, stripBlock(html), pub);
    removed++;
    await pool.query(`UPDATE landing_tag_applied SET state='undone', reason='Removed by Undo', checked_at=NOW() WHERE workspace_id=$1 AND bucket=$2 AND object_name=$3`, [ws, bucket, o.name]);
    await log(ws, bucket, o.name, "undone", "Our block removed", actor);
  }
  return { removed };
}

let keeperBusy = false;
/** One round over the managed websites (queued first). One server process at a time (database lock). */
export async function keeperRound(onlyQueued = false): Promise<void> {
  if (keeperBusy || !keyStatus().connected) return;
  keeperBusy = true;
  const lock = await pool.connect();
  try {
    const { rows: [l] } = await lock.query(`SELECT pg_try_advisory_lock(774411) AS ok`);
    if (!l?.ok) return;
    try {
      const { rows } = await pool.query(`SELECT * FROM landing_tag_managed WHERE auto=TRUE ${onlyQueued ? "AND status='queued'" : ""} ORDER BY (status='queued') DESC, last_run_at NULLS FIRST`);
      for (const m of rows) {
        const full = !m.last_full_at || Date.now() - +new Date(m.last_full_at) > FULL_EVERY_MS || m.status === "queued";
        await pool.query(`UPDATE landing_tag_managed SET status='running' WHERE workspace_id=$1 AND bucket=$2 AND folder=$3`, [m.workspace_id, m.bucket, m.folder]);
        let status = "on", note: string | null = null, counts: Record<string, number> | null = null;
        try { counts = await runSite({ ws: m.workspace_id, site: { bucket: m.bucket, folder: m.folder, website: m.website }, actor: m.status === "queued" ? (m.added_by ?? "panel") : "keeper", full }); }
        catch (e: any) {
          if (e instanceof SlowDown || e?.slow) { status = "queued"; note = "Google asked us to slow down: continues in the next round"; }
          else { status = "problem"; note = String(e?.message ?? e).slice(0, 300); }
        }
        await pool.query(`UPDATE landing_tag_managed SET status=$4, note=$5, counts=COALESCE($6, counts), last_run_at=NOW(), last_full_at=CASE WHEN $7 AND $6::jsonb IS NOT NULL THEN NOW() ELSE last_full_at END
          WHERE workspace_id=$1 AND bucket=$2 AND folder=$3`, [m.workspace_id, m.bucket, m.folder, status, note, counts ? JSON.stringify(counts) : null, full]);
        if (status === "queued") await sleep(60_000);
      }
    } finally { await lock.query(`SELECT pg_advisory_unlock(774411)`); }
  } catch (e) { logger.warn({ err: (e as Error).message }, "landing tags keeper round failed"); }
  finally { lock.release(); keeperBusy = false; }
}

export function startLandingKeeper(): void {
  setTimeout(() => void keeperRound(), 2 * 60_000).unref();
  setInterval(() => void keeperRound(), KEEPER_EVERY_MS).unref();
  // Websites just turned on (or slowed down by Google) are picked up within 2 minutes, not at the next 2-hour round.
  setInterval(() => void keeperRound(true), 2 * 60_000).unref();
}

// ───────────── reads for the panel ─────────────

export async function applyStatus(ws: string) {
  const { rows: sites } = await pool.query(`SELECT bucket, folder, website, auto, status, note, counts, added_by AS "addedBy", added_at AS "addedAt", last_run_at AS "lastRunAt"
    FROM landing_tag_managed WHERE workspace_id=$1 ORDER BY website`, [ws]);
  const { rows: totals } = await pool.query(`SELECT state, count(*)::int AS n, count(*) FILTER (WHERE live='ok')::int AS live_ok FROM landing_tag_applied WHERE workspace_id=$1 GROUP BY state`, [ws]);
  const { rows: logRows } = await pool.query(`SELECT at, bucket, object_name AS "objectName", action, detail, actor FROM landing_tag_log WHERE workspace_id=$1 ORDER BY id DESC LIMIT 100`, [ws]);
  return { sites, totals, log: logRows };
}
export async function applyPages(ws: string, bucket: string) {
  const { rows } = await pool.query(`SELECT object_name AS "objectName", url, kind, state, reason, aw_ids AS "awIds", send_tos AS "sendTos", live, flags, times, applied_at AS "appliedAt", checked_at AS "checkedAt"
    FROM landing_tag_applied WHERE workspace_id=$1 AND bucket=$2 ORDER BY object_name`, [ws, bucket]);
  return rows;
}

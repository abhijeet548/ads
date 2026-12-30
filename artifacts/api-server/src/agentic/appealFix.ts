/**
 * Appeals → one-click landing page fix (owner, 30 Dec 2026: "one click landing page problem resolver … hume sirf appeal
 * message copy paste karna ho").
 *
 * For a suspended account the panel reads where its ads send people, finds those pages in the team's Google Cloud
 * buckets and fixes what Google's misrepresentation / unacceptable-practices checks look at, only with real facts:
 *  - "Official website / site / page" in the page text or title → "Project website …" (a partner site must not say official);
 *  - no disclaimer → a short disclaimer at the end of the page (marketing partner, not the developer's official website,
 *    details can change, consent to be contacted);
 *  - no privacy policy link while the website has a privacy page → the link;
 *  - no RERA number while another page of the same project folder shows exactly one → that number.
 * Never guessed, left on a "needs a person" list: no RERA number anywhere, no privacy page, promises like "guaranteed
 * returns", websites outside the buckets, and everything in the account itself (Google lets no tool change a
 * suspended account: billing, verification, users, documents).
 *
 * Writing = the same safe path as the conversion tag (landingApply.ts): backup → write only if unchanged → read back →
 * live check → record; Undo puts the backup back (or, if the page builder uploaded since, removes only our part).
 * While the appeal is open, the keeper re-checks every 2 hours and fixes a page again when a new upload undid it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { adsCtx, keyStatus, readSites, type Site } from "./landingTags.js";
import { SlowDown, isPublic, listObjects, readObj, writeObj, type Obj } from "./landingApply.js";

const MARK = "drx-appeal-fix";
const BLOCK_RE = new RegExp(`\\n?[ \\t]*<!--\\s*${MARK}\\b[^>]*-->[\\s\\S]*?<!--\\s*/${MARK}\\s*-->[ \\t]*\\n?`, "g");
const NO_FIX = /(privacy|terms|disclaimer|policy|404|submit|proxy)[^/]*\.html?$/i;
const PRIVACY_FILE = /privacy[^/]*\.html?$/i;
const OFFICIAL = /\b(official)(\s+(?:web\s?site|site|page|portal))\b/gi;
const PROMISE = /[^.<>\n]{0,50}\b(?:(?:guaranteed|assured)\s+(?:returns?|rental|rent|appreciation|buy-?back|income)|\d{1,2}(?:\.\d)?\s*%\s*(?:guaranteed|assured)|(?:best|lowest)\s+price\s+guarantee)[^.<>\n]{0,50}/i;
const HAS_DISCLAIMER = /disclaimer|channel partner|marketing partner|not the official|authori[sz]ed (?:marketing )?partner/i;
const BACKUP_DIR = join(process.env.UPLOAD_DIR ?? join(process.cwd(), "uploads"), "private", "appeal-backups");
const KEEP_OPEN = ["preparing", "ready", "failed", "sent", "rejected"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function ensureAppealFixTables(): Promise<void> {
  await pool.query(`
    ALTER TABLE account_appeals ADD COLUMN IF NOT EXISTS fix JSONB;
    CREATE TABLE IF NOT EXISTS appeal_fix_pages (
      id SERIAL PRIMARY KEY, workspace_id VARCHAR(36) NOT NULL, appeal_id INTEGER NOT NULL, bucket VARCHAR(222) NOT NULL,
      object_name TEXT NOT NULL, url TEXT, state VARCHAR(20) NOT NULL, done JSONB, human JSONB, gen_seen VARCHAR(40),
      gen_written VARCHAR(40), backup TEXT, live VARCHAR(20), times INTEGER NOT NULL DEFAULT 0, fixed_at TIMESTAMP, checked_at TIMESTAMP,
      CONSTRAINT appeal_fix_pages_obj UNIQUE (workspace_id, appeal_id, bucket, object_name));
    CREATE INDEX IF NOT EXISTS appeal_fix_pages_appeal_idx ON appeal_fix_pages (appeal_id);
  `);
}

// ───────────── one page (pure, unit-tested) ─────────────

const textOf = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const tagSeq = (html: string) => (html.match(/<\/?[a-zA-Z][\w-]*/g) ?? []).join(",");
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const stripFix = (html: string) => html.replace(BLOCK_RE, "\n");

/** A value set in the page builder's script (these pages print e.g. projectRERANumber with document.write). */
export function scriptVar(html: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*(["'\`])([^"'\`]*)\\1`).exec(html);
  return m ? m[2].trim() : null;
}
const realNumber = (v: string | null) => !!v && (v.match(/\d/g) ?? []).length >= 5;
const isAgent = (tok: string) => /\/AG\/|AGENT/i.test(tok);
/** Project RERA numbers on a page: the page builder's projectRERANumber, else a code with letters or "/" and at least
 *  5 digits right after the word RERA in the text. The channel partner's own (agent) number is never counted. */
export function reraNumbers(html: string): string[] {
  const out = new Set<string>();
  const v = scriptVar(html, "projectRERANumber");
  if (realNumber(v)) for (const tok of v!.split(/\s*[|,;]\s*/)) if (realNumber(tok) && !isAgent(tok)) out.add(tok.toUpperCase());
  const t = textOf(html);
  for (const m of t.matchAll(/rera\b[^]{0,80}/gi)) {
    for (const tok of m[0].match(/[A-Z0-9][A-Z0-9/-]{6,}[A-Z0-9]/gi) ?? []) {
      if (realNumber(tok) && /[A-Z/]/i.test(tok) && !isAgent(tok)) out.add(tok.toUpperCase());
    }
  }
  return [...out];
}

export interface FixResult { html: string | null; done: string[]; human: string[] }
/** What one page needs and the fixed page (null = nothing to change). ctx facts come from the same website only. */
export function fixPage(html: string, ctx: { rera: string | null; reraMany: string[]; privacyHref: string | null }): FixResult {
  const clean = stripFix(html);
  const done: string[] = [], human: string[] = [];
  // 1. "official website" → "project website" in text, title and meta title / description (never in links or code names).
  const seen = new Set<string>(); let n = 0;
  // Never inside a denial: "this website is not an official website of the developer" is the disclaimer itself.
  // Changed only when the site calls itself official (a title like "X | Official Website", or "this is / our / welcome to
  // … official website"). Never in a denial ("is not to be considered an official website" is the disclaimer) or about
  // the builder's own site ("visit their official website"). Anything else: the sentence goes to a person.
  const NEG = /\b(?:not|never|no|isn['’]?t|neither|nor)\b(?:\s+[\w'-]+){0,5}\s*$/i;
  const OTHER = /\b(?:their|his|its|the\s+(?:developer|builder|promoter)(?:['’]s)?|developers?(?:['’]s)?|builders?(?:['’]s)?)\s*$/i;
  const SELF = /\b(?:this|our|we(?:['’]re| are)?|welcome to)\b(?:\s+[\w'&.-]+){0,4}\s*$/i;
  const LABEL = /(?:^|[|\-–—:•»])\s*(?:[\w'&.-]+\s+){0,4}$/;
  const unsure = new Set<string>();
  const swap = (t: string) => t.replace(OFFICIAL, (m: string, w: string, rest: string, at: number, all: string) => {
    const before = all.slice(Math.max(0, at - 80), at), after = all.slice(at + m.length, at + m.length + 40);
    if (NEG.test(before) || OTHER.test(before) || /^\s*of\s+(?:the\s+)?(?:developer|builder|promoter)/i.test(after)) return m;
    if (!SELF.test(before) && !LABEL.test(before)) { unsure.add(`${before.replace(/\s+/g, " ").trim().split(" ").slice(-6).join(" ")} ${m}`.trim()); return m; }
    n++; seen.add(`${w}${rest}`.replace(/\s+/g, " "));
    return (w === w.toUpperCase() ? "PROJECT" : w[0] === w[0].toUpperCase() ? "Project" : "project") + rest;
  });
  const parts = clean.split(/(<[^>]*>)/);
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) parts[i] = swap(parts[i]);
    else if (/^<meta\b/i.test(parts[i]) && /(?:name|property)\s*=\s*["'](?:og:|twitter:)?(?:title|description)["']/i.test(parts[i]))
      parts[i] = parts[i].replace(/(content\s*=\s*")([^"]*)/i, (_m, a: string, b: string) => a + swap(b)).replace(/(content\s*=\s*')([^']*)/i, (_m, a: string, b: string) => a + swap(b));
  }
  let out = parts.join("");
  for (const u of [...unsure].slice(0, 2)) human.push(`The page says "…${u}…": check it does not present this website as the builder's official site`);
  if (n) done.push(`Changed "${[...seen].slice(0, 2).join('", "')}" to "Project …" (${n} place${n === 1 ? "" : "s"}): a partner's site must not call itself official`);
  const text = textOf(out);
  // 2. Promises Google calls misrepresentation: a person rewrites them (the panel does not reword sales text).
  const promise = text.match(PROMISE)?.[0]?.trim();
  if (promise) human.push(`The page promises "${promise}": remove or soften it in the page builder (Google treats such promises as misleading)`);
  // 3. Disclaimer / privacy link / RERA number, in one small block at the end of the page.
  const lines: string[] = [];
  if (!HAS_DISCLAIMER.test(text)) {
    lines.push("<strong>Disclaimer:</strong> This website is managed by a real-estate marketing partner. It is not the official website of the developer or builder. The information, images, prices and plans shown are for reference only and may change; please confirm all details with the developer before booking. By sharing your details you agree that we and the developer may contact you about this project.");
    done.push("Added a disclaimer at the end of the page (marketing partner, not the developer's official website, details can change)");
  }
  const hasRera = reraNumbers(out).length > 0;
  const projVar = scriptVar(out, "projectRERANumber"), agentVar = scriptVar(out, "channelPartnerRERANumber");
  if (projVar !== null && !realNumber(projVar) && !ctx.rera) human.push(`The project's RERA number is not filled in the page builder (the page shows "${projVar || "nothing"}"): add it there`);
  if (agentVar !== null && !realNumber(agentVar)) human.push(`Your channel partner RERA number is not filled in the page builder (the page shows "${agentVar || "nothing"}"): add it there`);
  if (!hasRera && ctx.rera) { lines.push(`RERA registration: ${esc(ctx.rera)}`); done.push(`Added the RERA number ${ctx.rera} (the one shown on another page of the same project)`); }
  else if (!hasRera && ctx.reraMany.length > 1) human.push(`No RERA number on this page, and the website shows several (${ctx.reraMany.slice(0, 3).join(", ")}): add the right one in the page builder`);
  else if (!hasRera && projVar === null) human.push("No RERA number anywhere on this website: add the project's RERA number in the page builder (if the project has one)");
  const hasPrivacy = /href\s*=\s*["'][^"']*privacy/i.test(out);
  if (!hasPrivacy && ctx.privacyHref) { lines.push(`<a href="${esc(ctx.privacyHref)}" style="color:inherit;text-decoration:underline">Privacy Policy</a>`); done.push("Added a link to the website's Privacy Policy page"); }
  else if (!hasPrivacy) human.push("No privacy policy page on this website: add one in the page builder (lead forms need it)");
  if (lines.length) {
    const block = `<!-- ${MARK} v1 -->\n<div id="drx-disclaimer" style="max-width:1100px;margin:16px auto;padding:12px 16px;font:12px/1.6 Arial,Helvetica,sans-serif;color:#555;border-top:1px solid #ddd;text-align:left;background:transparent">\n${lines.map((l) => `<p style="margin:4px 0">${l}</p>`).join("\n")}\n</div>\n<!-- /${MARK} -->\n`;
    let i = out.search(/<\/body\s*>/i);
    if (i < 0) i = out.search(/<\/html\s*>/i);
    out = i < 0 ? `${out}\n${block}` : out.slice(0, i) + block + out.slice(i);
  }
  return { html: out === html ? null : out, done, human };
}

// ───────────── one appeal ─────────────

type People = { actorId: string; email: string }[];
interface FixSummary { state: "running" | "done" | "failed" | "undone"; at: string; by: string; auto: boolean; sites: { website: string; pages: number; fixed: number; fine: number; failed: number; live: number }[]; done: string[]; human: string[]; error?: string }

const domainOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const pathDir = (u: string) => { try { const p = new URL(u).pathname; return (/\.[a-z0-9]{2,5}$/i.test(p) ? p.replace(/\/[^/]*$/, "") : p).replace(/^\/+|\/+$/g, ""); } catch { return ""; } };

/** Where the account's ads send people (all ads not removed): website → folders. Falls back to the hourly facts. */
async function adTargets(ws: string, accountId: string, managerId: string | null): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const add = (d: string, dir: string) => { if (!d) return; if (!out.has(d)) out.set(d, new Set()); out.get(d)!.add(dir); };
  try {
    const q = await adsCtx(ws);
    const [ads, groups] = await Promise.all([
      q(accountId, managerId, `SELECT ad_group_ad.ad.final_urls FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' LIMIT 2000`),
      q(accountId, managerId, `SELECT asset_group.final_urls FROM asset_group WHERE asset_group.status != 'REMOVED' LIMIT 500`).catch(() => []),
    ]);
    for (const u of [...ads.flatMap((x: any) => x.adGroupAd?.ad?.finalUrls ?? []), ...groups.flatMap((x: any) => x.assetGroup?.finalUrls ?? [])] as string[]) add(domainOf(u), pathDir(u));
  } catch (e) { logger.info({ accountId, err: (e as Error).message.slice(0, 160) }, "appeal fix: ads not readable, using known websites"); }
  if (!out.size) {
    const { rows } = await pool.query(`SELECT domains FROM ad_account_status WHERE workspace_id=$1 AND platform='google_ads' AND account_id=$2`, [ws, accountId]);
    for (const d of (rows[0]?.domains ?? []) as string[]) add(d, "");
  }
  return out;
}

async function liveHas(website: string, path: string, needle: string): Promise<string> {
  for (const host of [`www.${website}`, website]) {
    const r = await fetch(`https://${host}/${path}?drxcheck=${Date.now()}`, { redirect: "follow", signal: AbortSignal.timeout(12_000) }).catch(() => null);
    if (!r || !r.ok) continue;
    return (await r.text().catch(() => "")).includes(needle) ? "ok" : "old";
  }
  return "unreachable";
}

async function savePage(ws: string, appealId: number, bucket: string, o: Obj, url: string, state: string, r: Partial<FixResult>, extra: { written?: string; backup?: string; live?: string; times?: number } = {}) {
  await pool.query(`INSERT INTO appeal_fix_pages (workspace_id, appeal_id, bucket, object_name, url, state, done, human, gen_seen, gen_written, backup, live, times, fixed_at, checked_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, CASE WHEN $13::int > 0 THEN NOW() END, NOW())
    ON CONFLICT (workspace_id, appeal_id, bucket, object_name) DO UPDATE SET url=EXCLUDED.url, state=EXCLUDED.state, done=EXCLUDED.done, human=EXCLUDED.human,
      gen_seen=EXCLUDED.gen_seen, gen_written=COALESCE(EXCLUDED.gen_written, appeal_fix_pages.gen_written), backup=COALESCE(appeal_fix_pages.backup, EXCLUDED.backup),
      live=COALESCE(EXCLUDED.live, appeal_fix_pages.live), times=appeal_fix_pages.times + EXCLUDED.times, fixed_at=COALESCE(EXCLUDED.fixed_at, appeal_fix_pages.fixed_at), checked_at=NOW()`,
    [ws, appealId, bucket, o.name, url, state, JSON.stringify(r.done ?? []), JSON.stringify(r.human ?? []), extra.written ?? o.generation, extra.written ?? null, extra.backup ?? null, extra.live ?? null, extra.times ?? 0]);
}

/** Fix one website folder set: returns counts + the merged done / human lists. */
async function fixSite(ws: string, appealId: number, site: Site, dirs: Set<string>, onlyChanged: Map<string, string> | null) {
  const res = { pages: 0, fixed: 0, fine: 0, failed: 0, live: 0, done: new Set<string>(), human: new Set<string>() };
  const objs = await listObjects(site.bucket, site.folder);
  const rel = (n: string) => n.slice(site.folder ? site.folder.length + 1 : 0);
  const dirOf = (n: string) => rel(n).replace(/\/?[^/]*$/, "");
  // Facts from the same website: RERA numbers per folder, privacy page per folder (else the root).
  const pages = objs.filter((o) => dirs.has(dirOf(o.name)) && !NO_FIX.test(o.name.split("/").pop() ?? "") && !o.contentEncoding);
  const privacy = objs.filter((o) => PRIVACY_FILE.test(o.name.split("/").pop() ?? ""));
  const reraBy = new Map<string, Set<string>>();
  const texts = new Map<string, string>();
  for (const o of pages) {
    try { const h = await readObj(site.bucket, o.name, o.generation); texts.set(o.name, h); for (const r of reraNumbers(h)) { const d = dirOf(o.name); if (!reraBy.has(d)) reraBy.set(d, new Set()); reraBy.get(d)!.add(r); } }
    catch (e) { if (e instanceof SlowDown) throw e; }
  }
  for (const o of pages) {
    if (onlyChanged && onlyChanged.get(o.name) === o.generation) { res.fine++; continue; } // keeper: unchanged since our last look
    res.pages++;
    const url = `https://${site.website}/${rel(o.name)}`;
    const html = texts.get(o.name);
    if (html === undefined) { res.failed++; await savePage(ws, appealId, site.bucket, o, url, "failed", { human: ["Could not read the page file"] }); continue; }
    const d = dirOf(o.name);
    const ps = privacy.find((p) => dirOf(p.name) === d) ?? privacy.find((p) => dirOf(p.name) === "");
    const reras = [...(reraBy.get(d) ?? [])];
    const r = fixPage(html, { rera: reras.length === 1 ? reras[0] : null, reraMany: reras, privacyHref: ps ? `/${rel(ps.name)}` : null });
    r.human.forEach((x) => res.human.add(x));
    if (!r.html) { res.fine++; r.done.forEach((x) => res.done.add(x)); await savePage(ws, appealId, site.bucket, o, url, "ok", r); continue; }
    try {
      if (tagSeq(stripFix(r.html)) !== tagSeq(stripFix(html))) throw new Error("Safety check: the page structure would change");
      const pub = await isPublic(site.bucket, o.name);
      const backup = join(BACKUP_DIR, site.bucket, `${o.name}.${o.generation}.html`);
      if (!existsSync(backup)) { mkdirSync(dirname(backup), { recursive: true }); writeFileSync(backup, html, { mode: 0o600 }); }
      const gen = await writeObj(site.bucket, o, r.html, pub);
      const back = await readObj(site.bucket, o.name, gen);
      if (back !== r.html || (pub && !(await isPublic(site.bucket, o.name)))) {
        await writeObj(site.bucket, { ...o, generation: gen }, html, pub).catch(() => null);
        throw new Error("Read-back check failed: the original page was put back");
      }
      const live = await liveHas(site.website, rel(o.name), r.html.includes(MARK) ? MARK : "roject ");
      if (live === "ok") res.live++;
      res.fixed++; r.done.forEach((x) => res.done.add(x));
      await savePage(ws, appealId, site.bucket, o, url, "fixed", r, { written: gen, backup, live, times: 1 });
      await sleep(150);
    } catch (e) {
      if (e instanceof SlowDown) throw e;
      res.failed++;
      await savePage(ws, appealId, site.bucket, o, url, "failed", { human: [`Could not change this page: ${(e as Error).message.slice(0, 160)}`] });
    }
  }
  return res;
}

async function runFix(ws: string, appealId: number, by: string, keeper: boolean): Promise<FixSummary> {
  const { rows } = await pool.query(`SELECT a.account_id, a.status, a.fix, COALESCE(s.manager_id, a.manager_id) AS mgr FROM account_appeals a
    LEFT JOIN ad_account_status s ON s.workspace_id=a.workspace_id AND s.platform=a.platform AND s.account_id=a.account_id WHERE a.id=$1 AND a.workspace_id=$2`, [appealId, ws]);
  const a = rows[0]; if (!a) throw new Error("Appeal not found.");
  const targets = await adTargets(ws, a.account_id, a.mgr);
  const sites = (await readSites(ws)).filter((s) => s.website);
  const summary: FixSummary = { state: "done", at: new Date().toISOString(), by, auto: true, sites: [], done: [], human: [] };
  const done = new Set<string>(), human = new Set<string>();
  if (!targets.size) human.add("The panel could not find which websites this account's ads use: check the landing pages by hand");
  const prev = keeper ? new Map((await pool.query(`SELECT object_name, gen_seen FROM appeal_fix_pages WHERE appeal_id=$1`, [appealId])).rows.map((r: any) => [r.object_name, r.gen_seen])) : null;
  for (const [website, dirs] of targets) {
    const own = sites.filter((s) => s.website === website);
    if (!own.length) { human.add(`${website} is not in the panel's Google Cloud list (Landing pages → Setup): fix its pages by hand`); continue; }
    for (const s of own) {
      const r = await fixSite(ws, appealId, s, dirs, prev);
      r.done.forEach((x) => done.add(x)); r.human.forEach((x) => human.add(x));
      summary.sites.push({ website, pages: r.pages, fixed: r.fixed, fine: r.fine, failed: r.failed, live: r.live });
    }
  }
  summary.done = [...done]; summary.human = [...human];
  return summary;
}

const busy = new Set<number>();
/** The button. Runs in the background; afterwards the report and the appeal text are written again from the fixed pages. */
export async function startFix(ws: string, actor: { actorId: string; email: string }, appealId: number, people: People, rewrite: (id: number) => Promise<void>): Promise<{ error?: string }> {
  if (!keyStatus().connected) return { error: "Google Cloud is not connected (Landing pages → Setup), so the panel cannot change the pages." };
  const { rows } = await pool.query(`SELECT status FROM account_appeals WHERE id=$1 AND workspace_id=$2`, [appealId, ws]);
  if (!rows[0]) return { error: "Appeal not found." };
  if (!KEEP_OPEN.includes(rows[0].status)) return { error: "This appeal is closed." };
  if (busy.has(appealId)) return {};
  busy.add(appealId);
  await pool.query(`UPDATE account_appeals SET fix = $2, updated_at = NOW() WHERE id = $1`, [appealId, JSON.stringify({ state: "running", at: new Date().toISOString(), by: actor.email, auto: true, sites: [], done: [], human: [] })]);
  void (async () => {
    try {
      const s = await runFix(ws, appealId, actor.email, false);
      await pool.query(`UPDATE account_appeals SET fix = $2, updated_at = NOW() WHERE id = $1`, [appealId, JSON.stringify(s)]);
      const { rows: st } = await pool.query(`SELECT status FROM account_appeals WHERE id=$1`, [appealId]);
      if (["ready", "failed"].includes(st[0]?.status) && s.sites.some((x) => x.fixed)) await rewrite(appealId);
    } catch (e) {
      await pool.query(`UPDATE account_appeals SET fix = jsonb_set(COALESCE(fix,'{}'::jsonb), '{state}', '"failed"') || jsonb_build_object('error', $2::text), updated_at = NOW() WHERE id = $1`,
        [appealId, e instanceof SlowDown ? "Google Cloud asked to slow down: press the button again in a few minutes" : (e as Error).message.slice(0, 300)]);
    } finally { busy.delete(appealId); }
  })();
  void people;
  return {};
}

/** Undo: each page gets its backup back if nobody changed it since; else only our block is taken out. Upkeep stops. */
export async function undoFix(ws: string, appealId: number): Promise<{ restored: number; error?: string }> {
  const { rows } = await pool.query(`SELECT bucket, object_name, gen_written, backup FROM appeal_fix_pages WHERE workspace_id=$1 AND appeal_id=$2 AND state='fixed'`, [ws, appealId]);
  let restored = 0;
  const byBucket = new Map<string, any[]>();
  for (const r of rows) { if (!byBucket.has(r.bucket)) byBucket.set(r.bucket, []); byBucket.get(r.bucket)!.push(r); }
  for (const [bucket, list] of byBucket) {
    const objs = new Map((await listObjects(bucket, "")).map((o) => [o.name, o]));
    for (const r of list) {
      const o = objs.get(r.object_name); if (!o) continue;
      const pub = await isPublic(bucket, o.name);
      if (o.generation === r.gen_written && r.backup && existsSync(r.backup)) await writeObj(bucket, o, readFileSync(r.backup, "utf8"), pub);
      else { const h = await readObj(bucket, o.name, o.generation); if (h.includes(MARK)) await writeObj(bucket, o, stripFix(h), pub); }
      restored++;
      await pool.query(`UPDATE appeal_fix_pages SET state='undone', checked_at=NOW() WHERE workspace_id=$1 AND appeal_id=$2 AND bucket=$3 AND object_name=$4`, [ws, appealId, bucket, o.name]);
    }
  }
  await pool.query(`UPDATE account_appeals SET fix = jsonb_set(COALESCE(fix,'{}'::jsonb), '{state}', '"undone"') || '{"auto": false}'::jsonb, updated_at = NOW() WHERE id = $1`, [appealId]);
  return { restored };
}

export async function fixPages(ws: string, appealId: number) {
  const { rows } = await pool.query(`SELECT object_name AS "objectName", url, state, done, human, live, times, fixed_at AS "fixedAt", checked_at AS "checkedAt"
    FROM appeal_fix_pages WHERE workspace_id=$1 AND appeal_id=$2 ORDER BY url`, [ws, appealId]);
  return rows;
}

/** Every 2 hours: open appeals with fixes on → pages a new upload changed are fixed again. One process (DB lock). */
export function startAppealFixKeeper(): void {
  let running = false;
  const round = async () => {
    if (running || !keyStatus().connected) return;
    running = true;
    const c = await pool.connect();
    try {
      const { rows: [l] } = await c.query(`SELECT pg_try_advisory_lock(774412) AS ok`);
      if (!l?.ok) return;
      try {
        const { rows } = await pool.query(`SELECT id, workspace_id FROM account_appeals WHERE status = ANY($1::text[]) AND fix->>'auto' = 'true' AND fix->>'state' = 'done'`, [KEEP_OPEN]);
        for (const a of rows) {
          try {
            const s = await runFix(a.workspace_id, a.id, "keeper", true);
            const again = s.sites.reduce((n, x) => n + x.fixed, 0);
            if (again) await pool.query(`UPDATE account_appeals SET fix = fix || jsonb_build_object('refixedAt', $2::text, 'refixed', COALESCE((fix->>'refixed')::int, 0) + $3::int), updated_at = NOW() WHERE id = $1`, [a.id, new Date().toISOString(), again]);
          } catch (e) { if (e instanceof SlowDown) break; logger.warn({ id: a.id, err: (e as Error).message.slice(0, 200) }, "appeal fix keeper"); }
        }
      } finally { await c.query(`SELECT pg_advisory_unlock(774412)`); }
    } finally { c.release(); running = false; }
  };
  setInterval(() => void round().catch(() => null), 2 * 3600_000).unref();
}

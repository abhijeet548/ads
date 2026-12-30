import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { and, desc, eq, gt, lt } from "drizzle-orm";
import { db, chatFiles, creativeJobs, type CreativeJob } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { fetchPublicBytes, fetchPublicPage } from "../lib/safeFetch.js";
import { findLandingMedia, imageSize, SHAPES, storeImage, storePng, storeVideo, type Shape } from "./landingMedia.js";
import { renderVideo, videoAvailable, VIDEO_SHAPES, type VideoShape } from "./videoEngine.js";
import { creativeFacts, fitReadyCreative, renderCreativeBest, type CreativeFacts, type QrMark, type RenderOpts } from "./creatives.js";
import { eyePhotos, eyeReview, type PhotoEye } from "./creativeEye.js";
import { prepareLogo } from "./logoPrep.js";
import { representativePhotos } from "./stockPhotos.js";
import { aiImage, aiImageAvailable, illustration, scenePrompts, type Aspect, type SceneFacts } from "./imageGen.js";
import { findOfficialSite } from "./agents/researcher.js";
import type { Brief } from "./types.js";
import { complianceRegion, findCompliance, REGULATOR, userQr, type ComplianceRegion, type QrFound } from "./compliance.js";

/**
 * Creative engine (owner, 23 Dec 2026): makes the ad pictures of a project by itself, in the background, while the chat
 * goes on, so nobody waits for or hunts for images.
 *
 * Where pictures come from, in this order (the first that gives real photos wins; branding is taken in any case):
 *   1. the user's own uploads for this project (Library) and links they gave;
 *   2. the project's own pages: landing page and project websites the user named;
 *   3. the developer's official website: its page about THIS project (photos of other projects are never used, that would
 *      mislead buyers); the home page gives only the branding (logo, colour);
 *   4. brochures (PDF): uploaded for the project, linked on those pages, or given as links; the photos inside are used;
 *   5. nothing public at all: an artistic impression from the brief's details: an AI image when an image key is set,
 *      otherwise a drawn illustration.
 * Then 4 creatives (project name, developer, configuration, price, location, call to action) in every Google size, with
 * "Artistic impression" (and the RERA number when given) printed very small in a corner. Everything is saved in the
 * Library for the project and reused by the campaign build.
 */

export interface CreativeRequest {
  project: string; builder?: string; landingPageUrl?: string; officialWebsite?: string;
  projectUrls?: string[]; pdfUrls?: string[]; imageUrls?: string[]; logoUrl?: string;
  /** Finished creatives (pictures that already carry their own text): used as they are, never written over or cut. */
  readyCreativeUrls?: string[];
  typology?: string; startingPrice?: string; sublocation?: string; city?: string; amenities?: string[];
  reraNumber?: string; reraWebsite?: string; count?: number; cta?: string; disclaimer?: string;
  /** The regulator's QR code (picture link), when the user gives it; else it is looked for on the project's pages. */
  qrCodeUrl?: string;
  /** Targeted places / market: tell UAE and Maharashtra projects (compliance). */
  locations?: string[]; market?: string;
  /** Also make video ads (16:9, 1:1, 9:16) from the same photos and facts (Demand Gen video ads; videoEngine.ts). */
  video?: boolean;
}
export interface CreativeVideo { shape: VideoShape; label: string; url: string; seconds: number }

export type CreativeSource = "free photo (representative)" | "your ready creatives" | "your uploads" | "project website" | "developer's project page" | "brochure (PDF)" | "AI artistic impression" | "drawn artistic impression";
export interface CreativeCompliance {
  region: ComplianceRegion; reraNumber?: string; agentNumber?: string; reraWebsite?: string; qrFrom?: string; qrText?: string; qrUrl?: string;
  /** What is mandatory and could not be found ("registration number", "QR code"). */
  missing: string[];
  /** The question for the chat when something is missing. */
  ask: string;
}
export interface CreativeResult {
  /** UAE / Maharashtra: registration number + QR code (mandatory on the creatives). */
  compliance?: CreativeCompliance;
  source: CreativeSource; sourceUrls: string[];
  logo: string | null; accent: string | null; brandFrom: string | null;
  /** Base pictures used (real photos, or the made artistic impressions). */
  photos: string[];
  /** True when the pictures are artistic impressions made by the engine (no real photo was found). */
  made: boolean;
  creatives: Record<Shape, string[]>;
  /** Video ads (when asked for): one per size. */
  videos?: CreativeVideo[];
  facts: CreativeFacts | null;
  notes: string[];
  log: string[];
}

// Same folders as chat uploads (chat/assistant.ts), without importing the chat (it imports this engine).
const UPLOAD_DIR = process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), "uploads");
const PRIVATE_UPLOADS = path.join(UPLOAD_DIR, "private"), PUBLIC_UPLOADS = path.join(UPLOAD_DIR, "public");
/** Our own uploads (…/uploads/<name>) are read from disk; anything else is fetched from the web. */
async function getBytes(u: string, max: number): Promise<{ url: string; bytes: Buffer; truncated: boolean }> {
  const m = /^https?:\/\/[^/]+\/uploads\/([a-f0-9]{32}\.(?:jpe?g|png|webp|gif))$/i.exec(u);
  if (m) {
    const bytes = await fs.readFile(path.join(PUBLIC_UPLOADS, m[1])).catch(() => null);
    if (bytes) return { url: u, bytes, truncated: bytes.length > max };
  }
  return fetchPublicBytes(u, max);
}

const ENGINE_NAMES = /^(Landing page|Creative|AI ·|Drawn ·|Brochure ·|Project site ·|Developer page ·)/;
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !["the", "and", "by", "new", "phase", "tower", "towers"].includes(w));

// ── Picture checks ──
/** Uploads that are a regulator's QR code (never used as photos). */
const QR_NAME = /\bqr\b|qr[\s_-]?code|rera|permit|trakheesi/i;

interface Pic { url: string; bytes: Buffer; w: number; h: number; from: CreativeSource; hash: bigint; q?: number; eye?: PhotoEye }

/**
 * How good a photo is for an ad (0-1): sharp, well exposed, colourful, big enough. Pictures that are mostly white or
 * grey (plans, brochure pages, blank walls) and dark or washed-out ones score low.
 */
const SHARP_FULL = 0.1;
export async function photoQuality(bytes: Buffer, debug?: (x: unknown) => void): Promise<number> {
  const { data, info } = await sharp(bytes).rotate().resize(320, 320, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height;
  let sumL = 0, sumL2 = 0, col = 0, white = 0;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
    const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; lum[i] = l; sumL += l; sumL2 += l * l;
    col += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    if (l > 0.9 && Math.max(r, g, b) - Math.min(r, g, b) < 18) white++;
  }
  const mean = sumL / n, contrast = Math.sqrt(Math.max(0, sumL2 / n - mean * mean)), colour = col / n, whiteShare = white / n;
  // Sharpness, on a big copy (a small one hides blur): the share of fine detail (strong neighbour differences).
  const big = await sharp(bytes).rotate().resize(1100, 1100, { fit: "inside", withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = big.info.width, H = big.info.height, g = big.data;
  let sharpPx = 0, cnt = 0;
  for (let y = 1; y < H - 1; y += 2) for (let x = 1; x < W - 1; x += 2) { const i = y * W + x; cnt++; if (Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W]) > 40) sharpPx++; }
  const edge = cnt ? sharpPx / cnt : 0;
  const s = imageSize(bytes);
  const size = s ? Math.min(1, Math.min(s.w, s.h) / 1200) : 0.5;
  const exposure = 1 - Math.min(1, Math.abs(mean - 0.45) / 0.4);
  const q = 0.35 * Math.min(1, edge / SHARP_FULL) + 0.2 * exposure + 0.15 * Math.min(1, contrast / 0.22) + 0.1 * Math.min(1, colour / 0.25) + 0.2 * size - 0.5 * Math.max(0, whiteShare - 0.3);
  debug?.({ edge: +edge.toFixed(3), exposure: +exposure.toFixed(2), contrast: +contrast.toFixed(2), colour: +colour.toFixed(2), whiteShare: +whiteShare.toFixed(2), size });
  return Math.max(0, Math.min(1, q));
}
/** 64-bit difference hash: near-identical pictures (same photo in two sizes) are kept once. */
async function dHash(bytes: Buffer): Promise<bigint> {
  const px = await sharp(bytes).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let h = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h = (h << 1n) | (px[y * 9 + x] > px[y * 9 + x + 1] ? 1n : 0n);
  return h;
}
const hamming = (a: bigint, b: bigint) => { let x = a ^ b, n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; };
/** Floor plans, maps, price sheets and text pages are mostly white: not ad photos. */
async function looksLikePhoto(bytes: Buffer): Promise<boolean> {
  const px = await sharp(bytes).rotate().greyscale().resize(32, 32, { fit: "fill" }).raw().toBuffer();
  let white = 0; for (const v of px) if (v > 232) white++;
  return white / px.length < 0.5;
}

/**
 * Share of small cells with letter-like edges (very sharp light/dark steps). Renders and photos score ≤ 0.10;
 * finished creatives, banners and posters with their own text score ≥ 0.15.
 */
export async function textScore(bytes: Buffer): Promise<number> {
  const { data, info } = await sharp(bytes).rotate().greyscale().resize(640, 640, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height; let cells = 0, texty = 0;
  for (let cy = 0; cy + 8 <= H; cy += 8) for (let cx = 0; cx + 8 <= W; cx += 8) {
    cells++; let strong = 0, min = 255, max = 0;
    for (let y = cy; y < cy + 8; y++) for (let x = cx; x < cx + 7; x++) {
      const v = data[y * W + x]; if (Math.abs(v - data[y * W + x + 1]) > 70) strong++; if (v < min) min = v; if (v > max) max = v;
    }
    if (strong >= 4 && max - min > 120) texty++;
  }
  return cells ? texty / cells : 0;
}
const HAS_TEXT = 0.13;

/** Pictures with their own text found by the engine (yours, via `ready`): kept as ready creatives, never written over. */
async function judge(url: string, bytes: Buffer, from: CreativeSource, pics: Pic[], ready?: string[]): Promise<boolean> {
  const s = imageSize(bytes);
  if (!s || s.w < 800 || s.h < 450 || s.w / s.h > 2.6 || s.w / s.h < 0.45) return false;
  if (!(await looksLikePhoto(bytes).catch(() => false))) return false;
  // A picture that already carries text: the user's own → a ready creative; a website's / brochure's → skipped (it may
  // carry someone else's phone, offer or old price, and our text on top of it would overlap).
  if ((await textScore(bytes).catch(() => 0)) >= HAS_TEXT) { if (ready && from === "your uploads" && !ready.includes(url)) ready.push(url); return false; }
  const hash = await dHash(bytes).catch(() => null);
  if (hash == null || pics.some((p) => hamming(p.hash, hash) <= 6)) return false;
  pics.push({ url, bytes, w: s.w, h: s.h, from, hash, q: await photoQuality(bytes).catch(() => 0.5) });
  return true;
}

async function fetchPics(urls: string[], from: CreativeSource, pics: Pic[], max = 12, ready?: string[]): Promise<number> {
  let n = 0;
  for (const u of [...new Set(urls)].slice(0, max * 2)) {
    if (n >= max) break;
    const r = await getBytes(u, 12_000_000).catch(() => null);
    if (r && !r.truncated && await judge(ready ? u : r.url, r.bytes, from, pics, ready)) n++;
  }
  return n;
}

/** Photos inside a brochure PDF (pages 1-20), biggest first. */
async function pdfPhotos(bytes: Buffer, max = 10): Promise<Buffer[]> {
  const { getDocumentProxy, extractImages } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const out: { buf: Buffer; px: number }[] = [];
  const seen = new Set<string>();
  for (let p = 1; p <= Math.min(pdf.numPages, 20) && out.length < max * 3; p++) {
    const imgs = await extractImages(pdf, p, { format: "png" }).catch(() => []);
    for (const im of imgs) {
      if (im.width < 800 || im.height < 450 || (im.key && seen.has(im.key))) continue;
      if (im.key) seen.add(im.key);
      out.push({ buf: await sharp(Buffer.from(im.data)).jpeg({ quality: 90 }).toBuffer(), px: im.width * im.height });
    }
  }
  return out.sort((a, b) => b.px - a.px).slice(0, max * 2).map((x) => x.buf);
}

/** Developer's brand colour from the logo: its most common strong colour (white / grey / black and faint pixels ignored). */
async function brandColour(bytes: Buffer): Promise<string | null> {
  const { data, info } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).resize(96, 96, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const buckets = Array.from({ length: 12 }, () => ({ n: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < data.length; i += info.channels) {
    const R = data[i], G = data[i + 1], B = data[i + 2];
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
    if (mx < 50 || d / mx < 0.35) continue;   // dark, grey or pale
    const h = d === 0 ? 0 : mx === R ? ((G - B) / d + 6) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
    const k = buckets[Math.floor(h * 2) % 12];
    k.n++; k.r += R; k.g += G; k.b += B;
  }
  const top = buckets.sort((a, b) => b.n - a.n)[0];
  if (top.n < 15) return null;
  return "#" + [top.r, top.g, top.b].map((v) => Math.round(v / top.n).toString(16).padStart(2, "0")).join("");
}

// ── The job ──
const POLICY_NOTES = [
  "RERA: ads of a registered project must show its RERA registration number and the state RERA website (RERA Act, section 11(2)); give reraNumber and reraWebsite and they are printed on every creative.",
  "Google Ads (Misrepresentation) and Meta (advertising standards) refuse pictures that mislead: a creative must not show towers, views, amenities or finishes the project does not have, or another project's photos.",
  "Copyright: pictures come only from your uploads, the project's / developer's own pages and brochures, never from property portals or other developers.",
  "\"Artistic impression\" is printed small on every creative (renders and drawings are not photos of the finished project); keep it readable, as ASCI asks of disclaimers.",
  "A price with * needs its terms (e.g. \"*plus taxes and charges\") on the landing page.",
];

/** Bump when the look of the creatives changes (creatives.ts). */
const CREATIVE_DESIGN = "premium-2026-12-31-eye-light";
/** Bump when the look of the videos changes (videoEngine.ts). */
const VIDEO_DESIGN = "video-2026-12-25a";

function factsKey(req: CreativeRequest): string {
  // Only what is printed on the creatives: a chat's job (which may know more sources) is then reused by the build.
  const norm = (x: unknown) => String(x ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  // CREATIVE_DESIGN: a new design never reuses creatives drawn in the old one.
  const k = [CREATIVE_DESIGN, req.project, req.builder, req.typology, req.startingPrice, req.sublocation, req.reraNumber, req.reraWebsite, req.qrCodeUrl, req.count ?? 4, req.cta, req.disclaimer, req.video ? VIDEO_DESIGN : ""].map(norm).join("|");
  return createHash("sha256").update(k).digest("hex").slice(0, 40);
}

async function setStep(id: string, step: string) {
  await db.update(creativeJobs).set({ step, updatedAt: new Date() }).where(eq(creativeJobs.id, id));
}

export async function runCreativeJob(id: string): Promise<void> {
  const [job] = await db.select().from(creativeJobs).where(eq(creativeJobs.id, id));
  if (!job) return;
  const req = job.input as CreativeRequest;
  const userId = job.userId; const project = job.project;
  const log: string[] = []; const pics: Pic[] = []; const sourceUrls: string[] = [];
  const note = (m: string) => { log.push(m); void setStep(id, m); };
  try {
    // 1. The user's own pictures.
    note("Looking at your uploads for this project");
    const uploads = await db.select().from(chatFiles).where(and(eq(chatFiles.userId, userId), eq(chatFiles.project, project))).orderBy(desc(chatFiles.createdAt)).limit(80);
    const READY = /creative|banner|\bpost\b|\bads?\b|flyer|hoarding|poster|booking open|launch/i;
    const own = uploads.filter((f) => f.mime.startsWith("image/") && f.publicUrl && !ENGINE_NAMES.test(f.name) && !/logo/i.test(f.name) && !QR_NAME.test(f.name));
    const readyUrls: string[] = [...new Set([...(req.readyCreativeUrls ?? []), ...own.filter((f) => READY.test(f.name)).map((f) => f.publicUrl!)])];
    const userImgs = [...(req.imageUrls ?? []), ...own.filter((f) => !readyUrls.includes(f.publicUrl!)).map((f) => f.publicUrl!)].filter((u) => !readyUrls.includes(u));
    if (await fetchPics(userImgs, "your uploads", pics, 12, readyUrls)) sourceUrls.push("your uploads");

    // Branding: logo + colour (the user's logo first, then the pages').
    let logo = req.logoUrl ?? uploads.find((f) => /logo/i.test(f.name) && f.publicUrl)?.publicUrl ?? null;
    let brandFrom: string | null = logo ? "your logo" : null;
    const pdfLinks = new Set<string>(req.pdfUrls ?? []);

    // 2. The project's own pages.
    const pages = [...new Set([req.landingPageUrl, ...(req.projectUrls ?? [])].filter(Boolean) as string[])].slice(0, 4);
    for (const u of pages) {
      note(`Reading the project page ${u}`);
      const m = await findLandingMedia(u, { userId, project }).catch(() => null);
      if (!m) continue;
      (m.pdfs ?? []).forEach((p) => pdfLinks.add(p));
      if (!logo && m.logo) { logo = m.logo; brandFrom = new URL(u).hostname; }
      if (pics.length < 4 && await fetchPics(m.originals ?? [], "project website", pics)) sourceUrls.push(u);
    }

    // 3. The developer's official website: branding, and photos only from its page about this project.
    let official = req.officialWebsite ?? null;
    if (!official && req.builder) {
      note("Finding the developer's official website");
      official = await findOfficialSite({ builderName: req.builder, businessName: req.builder, landingPageUrl: req.landingPageUrl ?? "" } as Brief).catch(() => null);
    }
    if (official) {
      note(`Reading the developer's website ${official}`);
      const home = await fetchPublicPage(official, 2000, true).catch(() => null);
      const homeMedia = !logo ? await findLandingMedia(official, { userId, project }, 12).catch(() => null) : null;
      if (!logo && homeMedia?.logo) { logo = homeMedia.logo; brandFrom = new URL(official).hostname; }
      const want = words(req.project);
      if (home?.html && want.length && pics.length < 4) {
        const links = [...home.html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
          .map((m) => ({ href: m[1], text: m[2].replace(/<[^>]+>/g, " ") }))
          .filter((l) => want.every((w) => (l.href + " " + l.text).toLowerCase().includes(w)))
          .map((l) => { try { return new URL(l.href, home.url).toString(); } catch { return ""; } })
          .filter((u) => u && !/\.(pdf|jpe?g|png|webp)(\?|$)/i.test(u));
        for (const u of [...new Set(links)].slice(0, 2)) {
          note(`Reading the developer's page about ${req.project}`);
          const m = await findLandingMedia(u, { userId, project }).catch(() => null);
          if (!m) continue;
          (m.pdfs ?? []).forEach((p) => pdfLinks.add(p));
          if (await fetchPics(m.originals ?? [], "developer's project page", pics)) sourceUrls.push(u);
        }
      }
    }

    // 4. Brochures: uploaded PDFs for this project and PDF links found or given.
    if (pics.length < 4) {
      const files = uploads.filter((f) => f.mime === "application/pdf");
      const buffers: { name: string; bytes: Buffer }[] = [];
      for (const f of files.slice(0, 3)) {
        const bytes = await fs.readFile(path.join(PRIVATE_UPLOADS, f.storedName)).catch(() => fs.readFile(path.join(PUBLIC_UPLOADS, f.storedName)).catch(() => null));
        if (bytes) buffers.push({ name: f.name, bytes });
      }
      for (const u of [...pdfLinks].slice(0, 3)) {
        const r = await fetchPublicBytes(u, 40_000_000).catch(() => null);
        if (r && !r.truncated && /pdf/i.test(r.type + u)) buffers.push({ name: u, bytes: r.bytes });
      }
      for (const b of buffers) {
        note(`Taking the photos out of the brochure ${b.name.split("/").pop()}`);
        const imgs = await pdfPhotos(b.bytes).catch((e) => { log.push(`Brochure ${b.name} unreadable: ${(e as Error).message}`); return []; });
        let n = 0;
        for (const [i, buf] of imgs.entries()) {
          if (pics.length >= 8) break;
          const url = await storeImage(userId, project, `Brochure · ${req.project} · photo ${i + 1}`, buf);
          if (await judge(url, buf, "brochure (PDF)", pics)) n++;
        }
        if (n) sourceUrls.push(b.name);
      }
    }

    // Branding colour from the logo.
    let accent: string | null = null;
    if (logo) {
      const r = await getBytes(logo, 3_000_000).catch(() => null);
      accent = r && !r.truncated ? await brandColour(r.bytes).catch(() => null) : null;
    }
    const logoRaw = logo ? await getBytes(logo, 3_000_000).then((r) => (r.truncated ? null : r.bytes)).catch(() => null) : null;
    // Transparent PNG of the logo itself (background removed when it is plain); saved so the reviewer sees it.
    const logoBytes = logoRaw ? await prepareLogo(logoRaw).catch(() => null) : null;
    const logoPng = logoBytes ? await storePng(userId, project, `Logo · ${req.project} (transparent)`, logoBytes.png).catch(() => null) : null;

    // Compliance (UAE / Maharashtra): the regulator's number + QR code are mandatory on every creative. The user's QR
    // (link or an upload named qr / rera / permit) first, else the one on the project's pages, once it reads as the
    // regulator's code. What cannot be found is asked for: the build stops with the question (pipeline).
    const region = complianceRegion({ city: req.city, sublocation: req.sublocation, locations: req.locations, landingPageUrl: req.landingPageUrl, reraNumber: req.reraNumber, market: req.market, project: req.project });
    let compliance: CreativeCompliance | undefined; let qrMark: QrMark | null = null;
    if (region) {
      const reg = REGULATOR[region];
      note(`${region === "uae" ? "UAE" : "Maharashtra"} project: looking for the ${reg.name} number and QR code (mandatory on the ads)`);
      let qr: QrFound | null = null;
      const qrUploads = [req.qrCodeUrl, ...uploads.filter((f) => f.mime.startsWith("image/") && f.publicUrl && QR_NAME.test(f.name)).map((f) => f.publicUrl!)].filter(Boolean) as string[];
      for (const u of qrUploads) { const b = (await getBytes(u, 8_000_000).catch(() => null))?.bytes; if (b && (qr = await userQr(b, u).catch(() => null))) break; }
      const found = await findCompliance([...pages, ...(official ? [official] : [])], region, async (u) => (await getBytes(u, 6_000_000).catch(() => null))?.bytes ?? null).catch(() => null);
      if (!qr && found?.qr) qr = found.qr;
      const reraNumber = req.reraNumber?.trim() || found?.reraNumber;
      const reraWebsite = req.reraWebsite?.trim() || found?.reraWebsite || reg.website;
      const missing = [!reraNumber ? `${reg.name} registration / permit number` : "", !qr ? `${reg.name} QR code` : ""].filter(Boolean);
      let qrUrl: string | undefined;
      if (qr) { qrUrl = await storePng(userId, project, `QR · ${req.project} (${reg.name})`, qr.bytes).catch(() => undefined); qrMark = { png: qr.bytes, label: region === "maharashtra" ? "MahaRERA" : "DLD Permit" }; }
      const ask = missing.length
        ? `${req.project} is ${region === "uae" ? "in the UAE" : "in Maharashtra"}: the ${missing.join(" and ")} must be on every ad, and the project's pages do not show ${missing.length > 1 ? "them" : "it"}. Send ${missing.length > 1 ? "them" : "it"} in the chat (upload the QR code picture), then build again.`
        : "";
      compliance = { region, reraNumber, reraWebsite, qrFrom: qr?.from, qrText: qr?.text, qrUrl, missing, ask, agentNumber: found?.agentNumber };
      req.reraNumber = reraNumber; req.reraWebsite = reraWebsite;
      note(missing.length ? `Mandatory and not found: ${missing.join(", ")}` : `${reg.name} number ${reraNumber} and QR code found (${qr?.from ?? "your upload"})`);
    }
    const count = Math.max(1, Math.min(5, req.count ?? 4));
    const brief = { projectName: req.project, product: req.project, builderName: req.builder, typology: req.typology, startingPrice: req.startingPrice,
      sublocation: req.sublocation, reraNumber: req.reraNumber, reraWebsite: req.reraWebsite } as Brief;
    const facts0 = creativeFacts(brief, { cta: req.cta, disclaimer: req.disclaimer, accent: accent ?? undefined, reraLabel: region ? REGULATOR[region].number : undefined });
    // Maharashtra: the agent's (channel partner's) MahaRERA number too, when the page shows it.
    const facts = facts0 && compliance?.agentNumber ? { ...facts0, fine: `${facts0.fine} · Agent MahaRERA No. ${compliance.agentNumber}` } : facts0;
    if (!facts) throw new Error("No project name");
    const creatives = { landscape: [], square: [], portrait: [], tall: [] } as Record<Shape, string[]>;
    // Each creative's quality score (creatives.ts renderCreativeBest): every size is ordered best first at the end.
    const scores = { landscape: [], square: [], portrait: [], tall: [] } as Record<Shape, number[]>;
    // Every drawn creative is kept in memory until the eye has looked at it; only the final ones are saved.
    interface Made { shape: Shape; label: string; bytes: Buffer; score: number; f: CreativeFacts; photo?: Pic; opt: RenderOpts; side?: string; look?: string; eye?: number; problems?: string[]; redraw?: (w: number, h: number) => Promise<Buffer> }
    const drawnAll: Made[] = [];
    const draw = async (shape: Shape, label: string, bytes: Buffer, f: CreativeFacts, redraw?: (w: number, h: number) => Promise<Buffer>, photo?: Pic) => {
      const opt: RenderOpts = photo?.eye?.focusX != null && photo.eye.focusY != null ? { focus: { x: photo.eye.focusX, y: photo.eye.focusY } } : {};
      const r = await renderCreativeBest(bytes, shape, f, logoBytes, redraw, qrMark, opt);
      drawnAll.push({ shape, label, bytes: r.bytes, score: r.score, f, photo, opt, side: r.side, look: r.look, redraw });
    };
    const shapes = Object.keys(SHAPES) as Shape[];
    let source: CreativeSource = "drawn artistic impression"; let made = false; const photos: string[] = []; let realSlots = 0, repSlots = 0;

    // Order of preference among what was found: uploads, project pages, developer page, brochure; biggest first.
    const rank: CreativeSource[] = ["your uploads", "project website", "developer's project page", "brochure (PDF)"];
    // Within a source, the best photos first (sharp, well lit, colourful; not plans / blank walls).
    pics.sort((a, b) => rank.indexOf(a.from) - rank.indexOf(b.from) || (b.q ?? 0.5) - (a.q ?? 0.5) || b.w * b.h - a.w * a.h);
    // The eye: which photos are this project's real pictures, sharp enough for an ad, and where the subject is.
    const eyeNotes: string[] = [];
    let eyeOn = false;
    if (pics.length) {
      note(`Looking at the ${Math.min(pics.length, 12)} photo(s) as a designer (Claude)`);
      const looked = pics.slice(0, 12);
      const seen = await eyePhotos(userId, req.project, looked.map((p) => p.bytes)).catch(() => null);
      if (seen) {
        eyeOn = true;
        for (const v of seen) looked[v.n - 1].eye = v;
        const notProject = looked.filter((p) => p.eye && p.eye.project === false);
        const good = looked.filter((p) => p.eye && p.eye.project !== false && p.eye.usable);
        const weak = looked.filter((p) => p.eye && p.eye.project !== false && !p.eye.usable);
        // Plans, maps, logos and other non-project pictures never go behind the text. Blurry / weak project photos only
        // when there are not enough good ones (a real project photo still beats a stock picture).
        const keep = good.length >= Math.min(count, 2) ? good : [...good, ...weak.sort((a, b) => (b.eye!.quality) - (a.eye!.quality))];
        const out = looked.filter((p) => !keep.includes(p));
        pics.splice(0, pics.length, ...keep.sort((a, b) => (b.eye!.usable ? 1 : 0) - (a.eye!.usable ? 1 : 0) || b.eye!.quality - a.eye!.quality || rank.indexOf(a.from) - rank.indexOf(b.from)));
        eyeNotes.push(`Photos checked by eye: ${good.length} good${weak.length ? `, ${weak.length} weak (${[...new Set(weak.map((p) => p.eye!.reason).filter(Boolean))].slice(0, 3).join("; ")})` : ""}${notProject.length ? `, ${notProject.length} not project photos (${[...new Set(notProject.map((p) => p.eye!.kind).filter(Boolean))].join(", ")})` : ""}.`);
        if (out.length) log.push(`Eye left out: ${out.map((p) => `${p.url.split("/").pop()} (${p.eye?.kind ?? "?"}, ${p.eye?.reason ?? "not good enough"})`).join("; ")}`);
        if (!good.length && weak.length) eyeNotes.push("None of the project photos is sharp enough for a premium ad: the best ones were used. Upload the developer's high-resolution renders (brochure or the sales team) and make the creatives again.");
      } else eyeNotes.push("The eye (Claude) was not available, so the photos and creatives were checked by the engine's own rules only.");
    }
    const used: CreativeSource[] = [];
    let slot = 0;
    // The pictures behind the text (never the user's finished creatives, which carry their own text): for the videos.
    const videoPhotos: Buffer[] = [];
    // 1. The user's finished creatives, as they are (fitted to each size, nothing cut, nothing written over).
    if (readyUrls.length) {
      note(`Fitting your ${readyUrls.length} ready creative(s) to the 4 sizes`);
      for (const u of readyUrls.slice(0, count)) {
        const r = await getBytes(u, 15_000_000).catch(() => null);
        if (!r || r.truncated || !imageSize(r.bytes)) continue;
        photos.push(u); slot++;
        for (const shape of shapes) { creatives[shape].push(await storeImage(userId, project, `Creative ${slot} · ${facts.project} · yours (${SHAPES[shape].label})`, await fitReadyCreative(r.bytes, shape))); scores[shape].push(100); }
      }
      if (slot) used.push("your ready creatives");
    }
    // 2. Real photos with the facts on them.
    if (slot < count && pics.length) {
      note(`Making ${Math.min(count - slot, pics.length)} creatives in 4 sizes from ${pics.length} photo(s)`);
      const n = Math.min(count - slot, pics.length);
      const chosen = pics.slice(0, n);
      // Each size gets the photos whose shape fits it best (a portrait photo cut to 1.91:1 becomes a thin, enlarged strip).
      const pool = pics.slice(0, n + 2);
      const fit = (p: Pic, shape: Shape) => (p.eye?.quality ?? (p.q ?? 0.5) * 10) - 4 * Math.abs(Math.log((p.w / p.h) / (SHAPES[shape].w / SHAPES[shape].h)));
      const per = Object.fromEntries(shapes.map((sh) => [sh, [...pool].sort((a, b) => fit(b, sh) - fit(a, sh)).slice(0, n)])) as Record<Shape, Pic[]>;
      for (let k = 0; k < n; k++) {
        photos.push(chosen[k].url); slot++; videoPhotos.push(chosen[k].bytes);
        for (const shape of shapes) { const p = per[shape][k]; await draw(shape, `Creative ${slot} · ${facts.project} (${SHAPES[shape].label})`, p.bytes, facts, undefined, p); }
      }
      used.push(...[...new Set(pics.slice(0, count).map((p) => p.from))]);
    }
    realSlots = slot;
    const scene: SceneFacts = { project: req.project, typology: req.typology, city: req.city ?? (req.sublocation ?? "").split(",").map((x) => x.trim()).filter(Boolean).pop(), amenities: req.amenities, accent: accent ?? undefined };
    // 3. Still short: real free photos (CC0 / public domain, no key) of interiors, amenities and lifestyle, never a
    //    building exterior; printed "Representative image". Before any AI key (owner: keys are the last resort).
    if (slot < count) {
      note(`Looking for free real photos (interiors / amenities) for ${count - slot} more creative(s)`);
      const cands = await representativePhotos(scene, (count - slot) * 2).catch(() => []);
      const repPics: Pic[] = [];
      for (const c of cands) {
        if (repPics.length >= count - slot) break;
        const seen = [...pics, ...repPics];   // judge dedupes against everything already used and appends the new one
        if (await judge(c.page, c.bytes, "free photo (representative)", seen)) repPics.push(seen[seen.length - 1]);
      }
      const repFacts = { ...facts, fine: /artistic impression/i.test(facts.fine ?? "") ? facts.fine!.replace(/artistic impression/i, "Representative image") : ["Representative image", facts.fine].filter(Boolean).join(" · ") };
      for (const p of repPics) {
        photos.push(p.url); slot++; repSlots++; videoPhotos.push(p.bytes);
        for (const shape of shapes) await draw(shape, `Creative ${slot} · ${facts.project} · representative (${SHAPES[shape].label})`, p.bytes, repFacts, undefined, p);
      }
      if (repPics.length) { used.push("free photo (representative)"); sourceUrls.push(...repPics.map((p) => p.url)); note(`${repPics.length} free real photo(s) from the built-in library`); }
    }
    // 4. Last resort: artistic impressions (AI key when one is added, else drawn).
    if (slot < count) {
      made = true;
      const missing = count - slot;
      const ai = await aiImageAvailable(userId);
      used.push(ai ? "AI artistic impression" : "drawn artistic impression");
      note(`${slot ? `Only ${slot} real picture(s)` : "No project photos found anywhere"}: ${ai ? `making ${missing} artistic impression(s) with AI (${ai})` : `drawing ${missing} artistic impression(s) (no AI image key set)`}`);
      const prompts = scenePrompts(scene, 4);
      for (let i = 0; i < missing; i++) {
        // AI: one wide and one tall picture per scene; square / 4:5 are cut from them. Drawing: each size drawn as it is.
        const base: Partial<Record<Shape, Buffer>> = {};
        if (ai) {
          for (const [aspect, forShapes] of [["16:9", ["landscape", "square"]], ["9:16", ["tall", "portrait"]]] as [Aspect, Shape[]][]) {
            const r = await aiImage(userId, prompts[i % prompts.length], aspect).catch(() => null);
            if (r) forShapes.forEach((sh) => { base[sh] = r.bytes; });
          }
        }
        slot++;
        for (const shape of shapes) {
          const b = base[shape] ?? await illustration(scene, SHAPES[shape].w, SHAPES[shape].h, i);
          if (shape === "landscape") videoPhotos.push(b);
          if (shape === "landscape") photos.push(await storeImage(userId, project, `${base[shape] ? "AI" : "Drawn"} · ${req.project} · artistic impression ${i + 1}`, b));
          const redraw = base[shape] ? undefined : (rw: number, rh: number) => illustration(scene, rw, rh, i);
          await draw(shape, `Creative ${slot} · ${facts.project} (${SHAPES[shape].label})`, b, facts, redraw);
        }
        if (ai && !base.landscape) log.push(`AI image ${i + 1} failed; a drawing was used instead`);
      }
    }
    source = used[0] ?? "drawn artistic impression";
    // The eye's review of every finished creative; a weak one is drawn again once with the fix it names.
    if (drawnAll.length && eyeOn !== null) {
      note(`Reviewing the ${drawnAll.length} finished creatives as an art director (Claude)`);
      const ids = drawnAll.map((m, i) => `${m.shape[0].toUpperCase()}${i + 1}`);
      const rev = await eyeReview(userId, req.project, drawnAll.map((m, i) => ({ id: ids[i], label: `${SHAPES[m.shape].label}, ${m.label}`, bytes: m.bytes }))).catch(() => null);
      if (rev) {
        eyeOn = true;
        for (const r of rev) { const i = ids.indexOf(r.id); if (i >= 0) { drawnAll[i].eye = r.score; drawnAll[i].problems = r.problems; } }
        const redo: { i: number; m: (typeof drawnAll)[number] }[] = [];
        const other = (sd?: string) => ({ left: "right", right: "left", top: "bottom", bottom: "top" } as Record<string, RenderOpts["side"]>)[sd ?? ""];
        for (const r of rev) {
          const i = ids.indexOf(r.id); const m = drawnAll[i];
          if (i < 0 || r.score >= 7 || !r.fix || r.fix === "keep") continue;
          let photo = m.photo, bytes = m.photo?.bytes; const opt: RenderOpts = { ...m.opt };
          if (r.fix === "light" || r.fix === "dark") opt.look = r.fix;
          else if (r.fix === "other-side") opt.side = other(m.side);
          else if (r.fix === "other-photo") {
            const usedHere = new Set(drawnAll.filter((x) => x.shape === m.shape).map((x) => x.photo));
            photo = pics.find((p) => !usedHere.has(p) && p.eye?.usable !== false) ?? pics.find((p) => !usedHere.has(p));
            bytes = photo?.bytes;
            if (photo?.eye?.focusX != null && photo.eye.focusY != null) opt.focus = { x: photo.eye.focusX, y: photo.eye.focusY }; else delete opt.focus;
          }
          if (!bytes || m.redraw) continue;
          const d = await renderCreativeBest(bytes, m.shape, m.f, logoBytes, undefined, qrMark, opt).catch(() => null);
          if (d) redo.push({ i, m: { ...m, bytes: d.bytes, score: d.score, side: d.side, look: d.look, photo, opt } });
        }
        if (redo.length) {
          note(`Drawing ${redo.length} weak creative(s) again with the fixes, and looking once more`);
          const again = await eyeReview(userId, req.project, redo.map((x, k) => ({ id: `R${k + 1}`, label: `${SHAPES[x.m.shape].label}, ${x.m.label}`, bytes: x.m.bytes }))).catch(() => null);
          for (const [k, x] of redo.entries()) {
            const s2 = again?.find((r) => r.id === `R${k + 1}`);
            if (s2 && s2.score > (drawnAll[x.i].eye ?? 0)) drawnAll[x.i] = { ...x.m, eye: s2.score, problems: s2.problems };
          }
        }
        const avg = drawnAll.reduce((a, m) => a + (m.eye ?? 0), 0) / drawnAll.length;
        const weakOnes = drawnAll.filter((m) => (m.eye ?? 10) < 6);
        eyeNotes.push(`Creatives reviewed by eye: average ${avg.toFixed(1)}/10${redo.length ? `, ${redo.length} drawn again with the eye's fix` : ""}${weakOnes.length ? `; still weak: ${weakOnes.map((m) => `${m.label} (${(m.problems ?? []).slice(0, 2).join(", ")})`).slice(0, 4).join("; ")}` : ""}.`);
      }
    }
    // Saved now (only the final versions). Weak ones are left out when the size still has enough good ones: under 6
    // when 2+ score 6 or more, else under 4 when one scores 4 or more.
    const dropped: string[] = [];
    for (const shape of shapes) {
      const mine = drawnAll.filter((m) => m.shape === shape);
      const good = mine.filter((m) => (m.eye ?? 10) >= 6);
      const keepers = good.length >= 2 ? good : mine.some((m) => (m.eye ?? 10) >= 4) ? mine.filter((m) => (m.eye ?? 10) >= 4) : mine;
      dropped.push(...mine.filter((m) => !keepers.includes(m)).map((m) => `${m.label} (${(m.problems ?? []).slice(0, 2).join(", ") || `eye ${m.eye}/10`})`));
      for (const m of keepers) { creatives[shape].push(await storeImage(userId, project, m.label, m.bytes)); scores[shape].push(m.eye != null ? m.eye * 10 + m.score : m.score); }
    }
    if (dropped.length) eyeNotes.push(`Left out by the eye: ${dropped.join("; ")}.`);
    // Best first in every size (the ad uses the first one of each size; the user's own ready creatives stay first).
    for (const shape of shapes) {
      const order = creatives[shape].map((u, i) => ({ u, s: scores[shape][i] ?? 0, i })).sort((a, b) => b.s - a.s || a.i - b.i);
      creatives[shape] = order.map((o) => o.u);
    }

    // Video ads (Demand Gen video): the same photos, facts, logo and QR code as the images, one video per size.
    let videos: CreativeVideo[] | undefined; const videoNotes: string[] = [];
    if (req.video) {
      videos = [];
      if (!(await videoAvailable())) videoNotes.push("Videos not made: the video tool (ffmpeg) is not installed on the server.");
      else if (!videoPhotos.length) videoNotes.push("Videos not made: no photo of the project to make them from (only your finished creatives, which carry their own text). Upload renders or the brochure.");
      else {
        const vf = repSlots && !realSlots ? { ...facts, fine: facts.fine?.replace(/artistic impression/i, "Representative image") } : facts;
        for (const vs of Object.keys(VIDEO_SHAPES) as VideoShape[]) {
          note(`Making the ${VIDEO_SHAPES[vs].label} video`);
          try {
            const v = await renderVideo(videoPhotos.slice(0, 4), vs, vf, logoBytes, qrMark);
            videos.push({ shape: vs, label: VIDEO_SHAPES[vs].label, url: await storeVideo(userId, project, `Video · ${facts.project} (${VIDEO_SHAPES[vs].label})`, v.bytes), seconds: v.seconds });
          } catch (e) { videoNotes.push(`The ${VIDEO_SHAPES[vs].label} video could not be made: ${(e as Error).message.slice(0, 200)}`); }
        }
        if (videos.length) videoNotes.push(`${videos.length} video ad(s) of ${videos[0].seconds} s (${videos.map((v) => v.label).join(", ")}) from the same photos, with the logo, project name, configuration, location, price, call to action${qrMark ? ", the QR code" : ""} and the legal line. Silent (no music or voice). Google shows video ads only from YouTube: upload them to the advertiser's YouTube channel as Unlisted and give the links.`);
      }
    }
    const notes = [
      ...eyeNotes,
      ...videoNotes,
      `Pictures from: ${[...new Set([source, ...used])].join(" + ")}${sourceUrls.length ? ` (${sourceUrls.slice(0, 4).join(", ")})` : ""}. Branding: ${brandFrom ? `logo from ${brandFrom}` : "no logo found"}${accent ? `, colour ${accent}` : ""}.`,
      ...(made && !realSlots && !repSlots ? [`No photo of this project was found on your uploads, the project's pages, the developer's website or a brochure, so these are artistic impressions made from the brief${source === "AI artistic impression" ? " with an AI image model (they may carry an invisible AI watermark; keep it)" : " (drawn; add a Gemini key in Campaigns → Settings → AI keys for photo-like renders)"}. Upload real renders or the brochure when you get them and make the creatives again.`] : []),
      ...(made && (realSlots || repSlots) ? [`Only ${realSlots + repSlots} real picture(s) found; the other creative(s) are artistic impressions made from the brief. Upload more renders or the brochure to replace them.`] : []),
      ...(repSlots ? [`${repSlots} creative(s) use free real photos (CC0 / public domain from Wikimedia Commons: business use allowed, no credit needed) of interiors / amenities, not of this project, so they say "Representative image". Swap them for the project's own renders when you get them; never use them to show something the project does not have.`] : []),
      ...(readyUrls.length ? ["Your ready creatives are used as they are: check they show the RERA number and \"artistic impression\" if they need it."] : []),
      ...(logoBytes ? [logoBytes.transparent ? `Logo used as a transparent PNG${logoPng ? ` (${logoPng})` : ""}.` : "The logo has a busy background that could not be removed: it sits on a panel of its own colour. Upload a transparent PNG logo for the best look."] : []),
      ...(!req.reraNumber ? ["No RERA number given: add it (with the RERA website) if the project is registered."] : []),
      ...POLICY_NOTES,
    ];
    if (compliance) notes.unshift(compliance.missing.length ? `MANDATORY (${compliance.region === "uae" ? "UAE" : "Maharashtra"}): ${compliance.ask}` : `${REGULATOR[compliance.region].name}: number ${compliance.reraNumber} and the QR code are printed on every creative (QR from ${compliance.qrFrom}; it opens ${compliance.qrText?.slice(0, 80)}).${readyUrls.length ? " Your ready creatives are used as they are: check they show the QR code too." : ""}`);
    const result: CreativeResult = { compliance, source, sourceUrls, logo, accent, brandFrom, photos, made, creatives, videos, facts, notes, log };
    await db.update(creativeJobs).set({ status: "done", step: `Done: ${creatives.square.length} creatives in 4 sizes${videos ? `, ${videos.length} video(s)` : ""}`, result: result as never, updatedAt: new Date() }).where(eq(creativeJobs.id, id));
  } catch (e) {
    logger.warn({ err: (e as Error).message, id }, "creative job failed");
    await db.update(creativeJobs).set({ status: "failed", error: (e as Error).message.slice(0, 500), result: { log } as never, updatedAt: new Date() }).where(eq(creativeJobs.id, id));
  }
}

// Two jobs at a time; more wait their turn (each one downloads and draws a lot).
let active = 0; const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

let cleaned = false;
async function cleanStale() {
  if (cleaned) return; cleaned = true;
  // A restart stops running jobs: mark them failed so they can be started again.
  await db.update(creativeJobs).set({ status: "failed", error: "Stopped by a server restart; start it again." })
    .where(and(eq(creativeJobs.status, "running"), lt(creativeJobs.updatedAt, new Date(Date.now() - 10 * 60_000)))).catch(() => {});
}

/** Starts (or reuses) a job and returns at once; the work goes on in the background. */
export async function startCreativeJob(userId: string, req: CreativeRequest, opts: { fresh?: boolean } = {}): Promise<{ job: CreativeJob; reused: boolean }> {
  await cleanStale();
  const project = req.project.trim().slice(0, 120);
  const key = factsKey(req);
  if (!opts.fresh) {
    const [same] = await db.select().from(creativeJobs).where(and(eq(creativeJobs.userId, userId), eq(creativeJobs.project, project), eq(creativeJobs.factsKey, key),
      gt(creativeJobs.createdAt, new Date(Date.now() - 7 * 86400_000)))).orderBy(desc(creativeJobs.createdAt)).limit(1);
    if (same && (same.status === "done" || same.status === "running")) return { job: same, reused: true };
  }
  const id = randomUUID();
  await db.insert(creativeJobs).values({ id, userId, project, factsKey: key, status: "running", step: "Queued", input: req as never });
  void slot(() => runCreativeJob(id)).catch((e) => logger.error({ err: e, id }, "creative job crashed"));
  const [job] = await db.select().from(creativeJobs).where(eq(creativeJobs.id, id));
  return { job, reused: false };
}

export async function getCreativeJob(userId: string, opts: { jobId?: string; project?: string }): Promise<CreativeJob | null> {
  if (opts.jobId) return (await db.select().from(creativeJobs).where(and(eq(creativeJobs.id, opts.jobId), eq(creativeJobs.userId, userId))))[0] ?? null;
  if (opts.project) return (await db.select().from(creativeJobs).where(and(eq(creativeJobs.userId, userId), eq(creativeJobs.project, opts.project.trim().slice(0, 120))))
    .orderBy(desc(creativeJobs.createdAt)).limit(1))[0] ?? null;
  return null;
}

export async function waitCreativeJob(id: string, ms: number): Promise<CreativeJob | null> {
  const until = Date.now() + ms;
  for (;;) {
    const [j] = await db.select().from(creativeJobs).where(eq(creativeJobs.id, id));
    if (!j || j.status !== "running" || Date.now() > until) return j ?? null;
    await new Promise((r) => setTimeout(r, 2000));
  }
}

/** What a campaign brief says about the creatives (same facts as the chat sends, so the chat's job is reused). */
export function requestFromBrief(brief: Brief, opts: { count?: number; cta?: string; disclaimer?: string; video?: boolean } = {}): CreativeRequest {
  return {
    project: (brief.projectName || brief.product || "").trim(), builder: brief.builderName ?? brief.businessName,
    landingPageUrl: brief.landingPageUrl, officialWebsite: (brief as any).officialWebsite, logoUrl: brief.logoUrl,
    typology: brief.typology, startingPrice: brief.startingPrice, sublocation: brief.sublocation, amenities: (brief as any).amenities,
    reraNumber: brief.reraNumber, reraWebsite: brief.reraWebsite, count: opts.count, cta: opts.cta, disclaimer: opts.disclaimer,
    qrCodeUrl: brief.qrCodeUrl, locations: brief.locations, market: brief.market, video: opts.video || undefined,
    city: (brief.locations ?? []).find((x) => !/^\d{6}$/.test(x.trim()) && !/radius|km/i.test(x))?.split(",")[0].trim(),
  };
}

/** Plain-words status for chats and tools. */
export function describeJob(j: CreativeJob) {
  const r = (j.result ?? {}) as Partial<CreativeResult>;
  return {
    jobId: j.id, project: j.project, status: j.status, step: j.step, error: j.error ?? undefined,
    source: r.source, made: r.made, logo: r.logo, brandColour: r.accent,
    videos: r.videos?.map((v) => ({ size: v.label, seconds: v.seconds, url: v.url })),
    creatives: r.creatives ? Object.fromEntries(Object.entries(r.creatives).map(([k, v]) => [`${k} ${SHAPES[k as Shape].label}`, v])) : undefined,
    printed: r.facts ? [r.facts.project, r.facts.builder && `by ${r.facts.builder}`, r.facts.config, r.facts.price, r.facts.place, r.facts.cta, r.facts.fine].filter(Boolean) : undefined,
    // UAE / Maharashtra: what the regulator requires on the ads, and what is still missing (ask the user for it).
    compliance: r.compliance ? { region: r.compliance.region, reraNumber: r.compliance.reraNumber, qrCode: r.compliance.qrUrl ?? null, qrOpens: r.compliance.qrText, missing: r.compliance.missing, askUser: r.compliance.ask || undefined } : undefined,
    notes: r.notes, log: r.log?.slice(-8),
  };
}

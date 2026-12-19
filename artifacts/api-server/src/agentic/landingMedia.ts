import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { and, eq, isNull } from "drizzle-orm";
import { db, chatFiles } from "@workspace/db";
import { fetchPublicBytes, fetchPublicPage } from "../lib/safeFetch.js";
import { PUBLIC_UPLOADS } from "./chat/assistant.js";

/**
 * Trainer doc (19 Dec 2026): "you can take images from the landing pages". The landing page is the client's own page
 * for THIS project, so its photos and logo are the project's own (never photos found elsewhere on the internet).
 * Google needs exact shapes: landscape 1.91:1 (≥600×314), square 1:1 (≥300×300), logo 1:1 (≥128×128).
 */

export function imageSize(b: Buffer): { w: number; h: number; type: string } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: "png" };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7), type: "jpeg" };
      i += 2 + b.readUInt16BE(i + 2);
    }
    return null;
  }
  if (b.length > 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const kind = b.toString("ascii", 12, 16);
    if (kind === "VP8X") return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3), type: "webp" };
    if (kind === "VP8 ") return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff, type: "webp" };
    if (kind === "VP8L") { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff), type: "webp" }; }
  }
  return null;
}

const near = (a: number, b: number, tol: number) => Math.abs(a - b) / b <= tol;

export interface LandingMedia { landscape: string[]; square: string[]; logo: string | null; checked: number; skipped: number; cropped: number }

/** Saves a (cropped) picture as a Library file of this project, so the reviewer and the media guard see it. Reused on re-runs. */
async function store(userId: string, project: string | null, name: string, buf: Buffer): Promise<string> {
  // Reuse only this project's own copy: two projects' sites often share the same photo files (gal-4.jpg), and a copy
  // tagged for another project is refused by the project check at build time.
  const [hit] = await db.select().from(chatFiles).where(and(eq(chatFiles.userId, userId), eq(chatFiles.name, name), eq(chatFiles.size, buf.length),
    project ? eq(chatFiles.project, project) : isNull(chatFiles.project))).limit(1);
  if (hit?.publicUrl) return hit.publicUrl;
  const storedName = `${randomUUID().replace(/-/g, "")}.jpg`;
  await fs.mkdir(PUBLIC_UPLOADS, { recursive: true });
  await fs.writeFile(path.join(PUBLIC_UPLOADS, storedName), buf);
  const publicUrl = `${(process.env.PUBLIC_URL ?? "").replace(/\/$/, "")}/uploads/${storedName}`;
  await db.insert(chatFiles).values({ id: randomUUID(), userId, name, mime: "image/jpeg", size: buf.length, storedName, publicUrl, project, sessionId: null });
  return publicUrl;
}

/**
 * Finds the landing page's photos and logo. Exact Google shapes are used as they are; bigger photos in other shapes are
 * centre-cropped to 1200×628 (landscape) or 1200×1200 (square), and a logo is padded to a white square. Crops are saved
 * in the Library for the project ("Landing page · ..."), so the reviewer sees exactly what Google gets.
 */
export async function findLandingMedia(landingPageUrl: string, opts: { userId?: string; project?: string | null } = {}, limit = 30): Promise<LandingMedia> {
  const out: LandingMedia = { landscape: [], square: [], logo: null, checked: 0, skipped: 0, cropped: 0 };
  const page = await fetchPublicPage(landingPageUrl, 1000, true);
  const html = page.html ?? "";
  const base = page.url;
  const found: { url: string; logo: boolean }[] = [];
  const add = (raw: string | undefined, logo = false) => {
    if (!raw || raw.startsWith("data:")) return;
    try {
      const u = new URL(raw.trim().replace(/&amp;/g, "&"), base).toString();
      if (!/\.(jpe?g|png|webp)(\?|$)/i.test(u) && !/format=(jpe?g|png|webp)/i.test(u)) return;
      if (!found.some((f) => f.url === u)) found.push({ url: u, logo: logo || /logo/i.test(u) });
    } catch { /* bad URL */ }
  };
  for (const m of html.matchAll(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*>/gi)) add(m[0].match(/content=["']([^"']+)/i)?.[1]);
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const isLogo = /logo/i.test(tag);
    // Lazy-loaded pages keep the real picture in data-src (src is a placeholder).
    add(tag.match(/\s(?:data-src|data-lazy-src|data-original)=["']([^"']+)/i)?.[1] ?? tag.match(/\ssrc=["']([^"']+)/i)?.[1], isLogo);
    const set = tag.match(/\ssrcset=["']([^"']+)/i)?.[1];
    if (set) add(set.split(",").map((x) => x.trim().split(/\s+/)[0]).pop(), isLogo);
  }
  // Gallery links and preloads (<a href="amenities/gym.jpg">, <link rel=preload href="...webp">).
  for (const m of html.matchAll(/\shref=["']([^"']+\.(?:jpe?g|png|webp)(?:\?[^"']*)?)["']/gi)) { if (!/favicon|icon/i.test(m[1])) add(m[1], /logo/i.test(m[1])); }
  // Site icons last: a real logo image on the page wins over the favicon.
  for (const m of html.matchAll(/<link[^>]+rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/gi)) add(m[0].match(/href=["']([^"']+)/i)?.[1], true);
  for (const m of html.matchAll(/background(?:-image)?\s*:\s*url\(["']?([^"')]+)/gi)) add(m[1]);

  const canStore = Boolean(opts.userId);
  const label = (u: string) => `Landing page · ${decodeURIComponent(u.split("/").pop()?.split("?")[0] ?? "photo").replace(/\.[a-z]+$/i, "").slice(0, 80)}`;
  const big: { url: string; w: number; h: number; bytes: Buffer }[] = [];
  // Download 6 at a time (was one by one); the pictures are then judged in page order, as before.
  const list = found.slice(0, limit);
  const fetched: (Awaited<ReturnType<typeof fetchPublicBytes>> | null)[] = new Array(list.length).fill(null);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(6, list.length) }, async () => {
    while (next < list.length) { const k = next++; fetched[k] = await fetchPublicBytes(list[k].url, 8_000_000).catch(() => null); }
  }));
  for (const [k, f] of list.entries()) {
    try {
      const r = fetched[k];
      if (!r) { out.checked++; out.skipped++; continue; }
      out.checked++;
      if (r.truncated) { out.skipped++; continue; }
      const size = imageSize(r.bytes);
      if (!size) { out.skipped++; continue; }
      const ratio = size.w / size.h;
      if (f.logo) {
        if (out.logo) { out.skipped++; continue; }
        if (near(ratio, 1, 0.02) && size.w >= 128) out.logo = r.url;
        else if (canStore && Math.max(size.w, size.h) >= 128) {
          const side = Math.max(size.w, size.h, 256);
          const buf = await sharp(r.bytes).resize(side, side, { fit: "contain", background: "#ffffff" }).flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
          out.logo = await store(opts.userId!, opts.project ?? null, `${label(r.url)} (logo, square)`, buf); out.cropped++;
        } else out.skipped++;
        continue;
      }
      if (near(ratio, 1.91, 0.03) && size.w >= 600 && out.landscape.length < 5) out.landscape.push(r.url);
      else if (near(ratio, 1, 0.02) && size.w >= 300 && out.square.length < 5) out.square.push(r.url);
      else if (size.w >= 600 && size.h >= 314) big.push({ url: r.url, w: size.w, h: size.h, bytes: r.bytes });
      else out.skipped++;
    } catch { out.skipped++; }
  }
  // Fill the missing shapes from the biggest remaining photos (centre crop).
  if (canStore) {
    big.sort((a, b) => b.w * b.h - a.w * a.h);
    for (const b of big) {
      try {
        if (out.landscape.length < 5 && b.w / b.h >= 1.25) {
          const buf = await sharp(b.bytes).resize(1200, 628, { fit: "cover", position: "centre" }).jpeg({ quality: 88 }).toBuffer();
          out.landscape.push(await store(opts.userId!, opts.project ?? null, `${label(b.url)} (1.91:1)`, buf)); out.cropped++;
        }
        if (out.square.length < 5 && Math.min(b.w, b.h) >= 300) {
          const side = Math.min(1200, b.w, b.h);
          const buf = await sharp(b.bytes).resize(side, side, { fit: "cover", position: "centre" }).jpeg({ quality: 88 }).toBuffer();
          out.square.push(await store(opts.userId!, opts.project ?? null, `${label(b.url)} (1:1)`, buf)); out.cropped++;
        }
      } catch { out.skipped++; }
    }
  }
  return out;
}

import sharp from "sharp";
import { fetchPublicBytes } from "../lib/safeFetch.js";
import { imageSize, SHAPES, storeImage, type Shape } from "./landingMedia.js";
import type { Brief } from "./types.js";

/**
 * Ad creatives with the project's facts on the photo (team, 22 Dec 2026: "create 4 creatives … also mention the name of
 * project, configuration and price"). Each creative is one of the project's own photos (cropped around the main subject)
 * with a dark band at the bottom: project name, "by <builder>", configuration, starting price, location and a call to
 * action, plus the logo in a white chip. Made in every Google shape (1200×628, 1200×1200, 960×1200, 1080×1920).
 *
 * Text comes ONLY from brief fields the user gave (projectName, builderName, typology, startingPrice, sublocation);
 * nothing is invented. Text stays in the bottom band so the photo still reads as the main picture.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "FreeSans, Liberation Sans, sans-serif";

/** Rough text width for FreeSans (bold ≈ 0.58 em per char): used to shrink a line until it fits. */
const fit = (text: string, max: number, size: number, bold = false) => {
  const per = bold ? 0.58 : 0.52;
  return Math.max(Math.round(size * 0.55), Math.min(size, Math.floor(max / Math.max(1, text.length * per))));
};

/** Splits a long line into at most `lines` lines near `chars` characters each (on spaces / commas). */
function wrap(text: string, chars: number, lines: number): string[] {
  const words = text.split(/\s+/); const out: string[] = []; let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > chars && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/[,\s]*$/, "") + "…"; }
  return out;
}

export interface CreativeFacts { project: string; builder?: string; config?: string; price?: string; place?: string; cta: string }

export function creativeFacts(brief: Brief): CreativeFacts | null {
  const project = (brief.projectName ?? "").trim() || (brief.product ?? "").split(/[-–|,]/)[0].trim();
  if (!project) return null;
  const builder = (brief.builderName ?? "").trim();
  const price = (brief.startingPrice ?? "").trim();
  return {
    project,
    builder: builder && !project.toLowerCase().includes(builder.toLowerCase()) ? builder : undefined,
    config: (brief.typology ?? "").trim() || undefined,
    price: price ? (/^(starting|from|starts)/i.test(price) ? price : `Starting ${price}`) : undefined,
    place: (brief.sublocation ?? "").trim() || undefined,
    cta: "Book a Site Visit",
  };
}

/** The text band (SVG) for one shape: lines are stacked from the bottom up, so nothing overlaps on any shape. */
function overlay(f: CreativeFacts, w: number, h: number, logo: boolean): string {
  const wide = w / h > 1.5;
  const pad = Math.round(Math.min(w, h) * 0.06);
  const maxW = wide ? Math.round(w * 0.62) : w - pad * 2;
  const base = Math.round((wide ? h : Math.min(w, h * 0.75)) * 0.085);
  type Item = { size: number; gap: number; svg: (y: number) => string };
  const items: Item[] = [];
  const line = (t: string, size: number, color: string, bold = false, gap = 0.35): Item =>
    ({ size, gap, svg: (y) => `<text x="${pad}" y="${y}" font-family="${FONT}"${bold ? ' font-weight="700"' : ""} font-size="${size}" fill="${color}">${esc(t)}</text>` });
  const name = f.project.toUpperCase();
  items.push(line(name, fit(name, maxW, Math.round(base * 1.25), true), "#ffffff", true, 0.25));
  if (f.builder) items.push(line(`by ${f.builder}`, Math.round(base * 0.55), "#f5d48a"));
  if (f.config) { const s = Math.round(base * 0.62); for (const l of wrap(f.config, Math.floor(maxW / (s * 0.52)), 2)) items.push(line(l, fit(l, maxW, s), "#ffffff", false, 0.25)); }
  if (f.price) items.push(line(f.price, fit(f.price, maxW, Math.round(base * 0.9), true), "#f5d48a", true, 0.45));
  if (f.place) { const s = Math.round(base * 0.5); const l = wrap(f.place, Math.floor(maxW / (s * 0.52)), 1)[0]; items.push(line(l, fit(l, maxW, s), "#e6e6e6", false, 0.4)); }
  // Call to action: a gold pill (bottom right on wide shapes, under the text otherwise).
  const cs = Math.round(base * 0.55); const cw = Math.round(f.cta.length * cs * 0.6 + cs * 1.6); const ch = Math.round(cs * 2);
  const ctaGap = wide ? 0 : Math.round(cs * 0.9) + ch;
  const textH = items.reduce((a, it, i) => a + it.size + (i ? Math.round(it.size * it.gap) : 0), 0);
  let y = h - pad - ctaGap - textH;
  const out: string[] = [];
  items.forEach((it, i) => { y += (i ? Math.round(it.size * it.gap) : 0) + it.size; out.push(it.svg(y - Math.round(it.size * 0.2))); });
  const cx = wide ? w - pad - cw : pad; const cy = h - pad - ch;
  const cta = `<rect x="${cx}" y="${cy}" rx="${ch / 2}" width="${cw}" height="${ch}" fill="#f5b400"/><text x="${cx + cw / 2}" y="${cy + ch * 0.66}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${cs}" fill="#1a1a1a">${esc(f.cta)}</text>`;
  const top = h - pad - ctaGap - textH - pad;
  const chip = logo ? `<rect x="${pad * 0.6}" y="${pad * 0.6}" rx="${Math.round(pad * 0.3)}" width="${Math.round(Math.min(w, h) * 0.2)}" height="${Math.round(Math.min(w, h) * 0.2)}" fill="#ffffff" fill-opacity="0.95"/>` : "";
  const fade = Math.round((h - top) * 0.35);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.3" stop-color="#000" stop-opacity="0.6"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/></linearGradient></defs>
<rect x="0" y="${Math.max(0, top - fade)}" width="${w}" height="${h - Math.max(0, top - fade)}" fill="url(#b)"/>
${chip}${out.join("\n")}${cta}</svg>`;
}

/** One creative: photo (attention crop) + text band + logo. */
export async function renderCreative(photo: Buffer, shape: Shape, f: CreativeFacts, logo?: Buffer | null): Promise<Buffer> {
  const { w, h } = SHAPES[shape];
  const layers: { input: Buffer; top: number; left: number }[] = [{ input: Buffer.from(overlay(f, w, h, !!logo)), top: 0, left: 0 }];
  if (logo) {
    const side = Math.round(Math.min(w, h) * 0.2); const pad = Math.round(Math.min(w, h) * 0.06);
    const inner = Math.round(side * 0.84);
    const lg = await sharp(logo).resize(inner, inner, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
    layers.push({ input: lg, top: Math.round(pad * 0.6 + (side - inner) / 2), left: Math.round(pad * 0.6 + (side - inner) / 2) });
  }
  return sharp(photo).rotate().resize(w, h, { fit: "cover", position: sharp.strategy.attention }).composite(layers).jpeg({ quality: 90 }).toBuffer();
}

/**
 * Makes `count` creatives (one per photo, the biggest photos first) in every shape and saves them in the Library.
 * Returns their links by shape, and what was written on them (for the reviewer).
 */
export async function makeCreatives(userId: string, project: string | null, brief: Brief, photos: string[], count = 4):
  Promise<{ byShape: Record<Shape, string[]>; facts: CreativeFacts } | null> {
  const f = creativeFacts(brief);
  if (!f || !photos.length) return null;
  const got: { bytes: Buffer; px: number }[] = [];
  await Promise.all([...new Set(photos)].slice(0, 12).map(async (u) => {
    const r = await fetchPublicBytes(u, 8_000_000).catch(() => null);
    const s = r && !r.truncated ? imageSize(r.bytes) : null;
    if (r && s && s.w >= 600) got.push({ bytes: r.bytes, px: s.w * s.h });
  }));
  if (!got.length) return null;
  got.sort((a, b) => b.px - a.px);
  const logoRes = brief.logoUrl ? await fetchPublicBytes(brief.logoUrl, 3_000_000).catch(() => null) : null;
  const logo = logoRes && !logoRes.truncated ? logoRes.bytes : null;
  const byShape = { landscape: [], square: [], portrait: [], tall: [] } as Record<Shape, string[]>;
  for (const [i, g] of got.slice(0, count).entries()) {
    for (const shape of Object.keys(SHAPES) as Shape[]) {
      const buf = await renderCreative(g.bytes, shape, f, logo);
      byShape[shape].push(await storeImage(userId, project, `Creative ${i + 1} · ${f.project} (${SHAPES[shape].label})`, buf));
    }
  }
  return { byShape, facts: f };
}

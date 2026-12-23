import sharp from "sharp";
import { SHAPES, type Shape } from "./landingMedia.js";
import { prepareLogo, withGlow, type PreparedLogo } from "./logoPrep.js";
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

export interface CreativeFacts {
  project: string; builder?: string; config?: string; price?: string; place?: string; cta: string;
  /** Tiny line at the bottom corner: "Artistic impression · RERA No. … · <RERA website>". */
  fine?: string;
  /** Developer's brand colour (from the logo); gold when unknown. */
  accent?: string;
}

const lum = (c: string) => { const m = c.replace("#", ""); const [r, g, b] = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const lighten = (c: string, t: number) => "#" + [0, 2, 4].map((i) => { const v = parseInt(c.replace("#", "").slice(i, i + 2), 16); return Math.round(v + (255 - v) * t).toString(16).padStart(2, "0"); }).join("");
const isHex = (c?: string) => /^#[0-9a-f]{6}$/i.test(c ?? "");

export function creativeFacts(brief: Brief, opts: { cta?: string; disclaimer?: string; accent?: string } = {}): CreativeFacts | null {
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
    cta: opts.cta ?? "Book a Site Visit",
    fine: [opts.disclaimer ?? "Artistic impression", brief.reraNumber ? `RERA No. ${brief.reraNumber.trim()}` : "", (brief.reraWebsite ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "")].filter(Boolean).join(" · "),
    accent: isHex(opts.accent) ? opts.accent : undefined,
  };
}

const darken = (c: string, t: number) => "#" + [0, 2, 4].map((i) => { const v = parseInt(c.replace("#", "").slice(i, i + 2), 16); return Math.round(v * (1 - t)).toString(16).padStart(2, "0"); }).join("");

/** The facts as lines, measured at scale 1; drawn at any scale so the block always fits its space. */
interface Line { text: string; size: number; gap: number; bold: boolean; role: "name" | "by" | "config" | "price" | "place" }
function lines(f: CreativeFacts, maxW: number, base: number): Line[] {
  const out: Line[] = [];
  const name = f.project.toUpperCase();
  out.push({ text: name, size: fit(name, maxW, Math.round(base * 1.25), true), gap: 0, bold: true, role: "name" });
  if (f.builder) out.push({ text: `by ${f.builder}`, size: Math.round(base * 0.55), gap: 0.35, bold: false, role: "by" });
  if (f.config) { const s = Math.round(base * 0.62); for (const l of wrap(f.config, Math.floor(maxW / (s * 0.52)), 2)) out.push({ text: l, size: fit(l, maxW, s), gap: 0.25, bold: false, role: "config" }); }
  if (f.price) out.push({ text: f.price, size: fit(f.price, maxW, Math.round(base * 0.9), true), gap: 0.45, bold: true, role: "price" });
  if (f.place) { const s = Math.round(base * 0.5); const l = wrap(f.place, Math.floor(maxW / (s * 0.52)), 1)[0]; out.push({ text: l, size: fit(l, maxW, s), gap: 0.4, bold: false, role: "place" }); }
  return out;
}
const linesH = (ls: Line[], k: number) => ls.reduce((a, l, i) => a + l.size * k + (i ? l.size * k * l.gap : 0), 0);
const ctaBox = (f: CreativeFacts, base: number, k: number) => { const cs = Math.round(base * 0.55 * k); return { cs, cw: Math.round(f.cta.length * cs * 0.6 + cs * 1.6), ch: Math.round(cs * 2) }; };

interface Colours { main: string; soft: string; dim: string; accent: string; ctaText: string }
function drawLines(ls: Line[], x: number, yTop: number, k: number, c: Colours): string {
  let y = yTop; const out: string[] = [];
  ls.forEach((l, i) => {
    y += (i ? l.size * k * l.gap : 0) + l.size * k;
    const fill = l.role === "by" || l.role === "price" ? c.soft : l.role === "place" ? c.dim : c.main;
    out.push(`<text x="${x}" y="${Math.round(y - l.size * k * 0.2)}" font-family="${FONT}"${l.bold ? ' font-weight="700"' : ""} font-size="${Math.round(l.size * k)}" fill="${fill}">${esc(l.text)}</text>`);
  });
  return out.join("");
}
const drawCta = (f: CreativeFacts, x: number, y: number, b: { cs: number; cw: number; ch: number }, c: Colours) =>
  `<rect x="${x}" y="${y}" rx="${b.ch / 2}" width="${b.cw}" height="${b.ch}" fill="${c.accent}"/><text x="${x + b.cw / 2}" y="${y + b.ch * 0.66}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${b.cs}" fill="${c.ctaText}">${esc(f.cta)}</text>`;
/** The very small legal line; a faint shadow keeps it readable on any picture. */
const drawFine = (t: string | undefined, x: number, y: number, size: number, colour: string, anchor: "start" | "end", shadow: boolean) => !t ? "" :
  (shadow ? `<text x="${x + 1}" y="${y + 1}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" fill="#000000" fill-opacity="0.55">${esc(t)}</text>` : "") +
  `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" fill="${colour}" fill-opacity="0.85">${esc(t)}</text>`;

/** How busy (detailed) a part of the picture is: the brightness spread there, 0-128. Plain sky / ground ≈ 10-30. */
async function busy(img: Buffer, left: number, top: number, width: number, height: number): Promise<{ sd: number; lum: number }> {
  const st = await sharp(img).extract({ left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }).greyscale().stats();
  return { sd: st.channels[0].stdev, lum: st.channels[0].mean / 255 };
}

/** Puts the logo at (x, y) within maxW×maxH: plain when it stands out, with a soft glow when it would not. */
async function logoLayer(L: PreparedLogo, x: number, y: number, maxW: number, maxH: number, bgLum: number): Promise<{ input: Buffer; left: number; top: number; w: number; h: number }> {
  const k = Math.min(maxW / L.w, maxH / L.h);
  const w = Math.max(1, Math.round(L.w * k)), h = Math.max(1, Math.round(L.h * k));
  if (Math.abs(L.lum - bgLum) >= 0.33 || !L.transparent) return { input: await sharp(L.png).resize(w, h).png().toBuffer(), left: Math.round(x), top: Math.round(y), w, h };
  const g = await withGlow(L.png, w, h, L.lum < 0.5 ? "#ffffff" : "#000000", Math.abs(L.lum - bgLum) < 0.15 ? 0.95 : 0.7);
  return { input: g.png, left: Math.round(x - g.pad), top: Math.round(y - g.pad), w, h };
}

/**
 * One creative. Two layouts, chosen per picture so text, logo and the main subject never sit on each other:
 * - overlay: the photo fills the frame and the facts go on its calmest side (plain sky or ground, measured), on a soft
 *   shade; the logo takes a free corner away from the text;
 * - split: when every side is busy, or the logo cannot be cut out, the photo gets its own part of the frame and the facts
 *   and logo a panel next to it (panel = the logo's own background colour when the logo is not transparent, so no box).
 * A rounded white box behind the logo is the last resort (opaque logo on a busy overlay, never chosen while split works).
 */
export async function renderCreative(photo: Buffer, shape: Shape, f: CreativeFacts, logoIn?: PreparedLogo | Buffer | null,
  /** For drawn pictures: draws the picture at the exact size of its space, instead of cropping a bigger one. */
  redraw?: (w: number, h: number) => Promise<Buffer>): Promise<Buffer> {
  const { w, h } = SHAPES[shape];
  const L = !logoIn ? null : Buffer.isBuffer(logoIn) ? await prepareLogo(logoIn).catch(() => null) : logoIn;
  const wide = w / h > 1.5;
  const pad = Math.round(Math.min(w, h) * 0.06);
  const base = Math.round((wide ? h : Math.min(w, h * 0.75)) * 0.085);
  const accent = isHex(f.accent) ? f.accent! : "#f5b400";
  const fineSize = Math.max(12, Math.round(Math.min(w, h) * 0.016));
  const full = await sharp(photo).rotate().resize(w, h, { fit: "cover", position: sharp.strategy.attention }).jpeg({ quality: 95 }).toBuffer();

  // ── Overlay: text on the calmest side ──
  const CALM = 42;
  const maxWo = wide ? Math.round(w * 0.6) : w - pad * 2;
  const lo = lines(f, maxWo, base);
  const cb = ctaBox(f, base, 1);
  const blockH = linesH(lo, 1) + (wide ? 0 : cb.ch + cb.cs * 0.9);
  const zoneH = blockH + pad * 2;
  type Zone = { side: "bottom" | "top"; sd: number; lum: number };
  const zones: Zone[] = [];
  if (zoneH <= h * (wide ? 0.62 : 0.5)) {
    for (const side of ["bottom", "top"] as const) {
      const zx = 0, zw = wide ? maxWo + pad * 2 : w, zy = side === "bottom" ? h - zoneH : 0;
      const b1 = await busy(full, zx, zy, zw, zoneH);
      // Wide: the button sits in the other bottom/top corner; it must be calm too.
      const b2 = wide ? await busy(full, w - pad * 2 - cb.cw, side === "bottom" ? h - pad * 2 - cb.ch : 0, cb.cw + pad * 2, cb.ch + pad * 2) : b1;
      zones.push({ side, sd: Math.max(b1.sd, b2.sd), lum: b1.lum });
    }
  }
  zones.sort((a, b) => a.sd - b.sd || (a.side === "bottom" ? -1 : 1));
  const z = zones[0];
  const opaqueLogo = L && !L.transparent;

  if (z && z.sd < CALM && !opaqueLogo) {
    const c: Colours = { main: "#ffffff", soft: lum(accent) < 0.55 ? lighten(accent, 0.55) : accent, dim: "#e6e6e6", accent, ctaText: lum(accent) > 0.5 ? "#1a1a1a" : "#ffffff" };
    const top = z.side === "bottom" ? h - zoneH : 0;
    const fade = Math.round(zoneH * 0.35);
    const shade = z.side === "bottom"
      ? `<defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.3" stop-color="#000" stop-opacity="0.55"/><stop offset="1" stop-color="#000" stop-opacity="0.8"/></linearGradient></defs><rect x="0" y="${Math.max(0, top - fade)}" width="${w}" height="${h - Math.max(0, top - fade)}" fill="url(#b)"/>`
      : `<defs><linearGradient id="b" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="0.3" stop-color="#000" stop-opacity="0.55"/><stop offset="1" stop-color="#000" stop-opacity="0.8"/></linearGradient></defs><rect x="0" y="0" width="${w}" height="${zoneH + fade}" fill="url(#b)"/>`;
    const yText = top + pad;
    let svg = shade + drawLines(lo, pad, yText, 1, c);
    const ctaY = wide ? (z.side === "bottom" ? h - pad - cb.ch : pad) : yText + linesH(lo, 1) + cb.cs * 0.9;
    svg += drawCta(f, wide ? w - pad - cb.cw : pad, ctaY, cb, c);
    // Legal line in the margin on the text side (on the shade), right-aligned.
    const fy = z.side === "bottom" ? h - Math.round(pad * 0.3) : Math.round(pad * 0.3 + fineSize);
    svg += drawFine(f.fine, w - Math.round(pad * 0.5), fy, fineSize, "#ffffff", "end", true);
    const layers: { input: Buffer; left: number; top: number }[] = [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svg}</svg>`), left: 0, top: 0 }];
    if (L) {
      // Free corners on the other side from the text (wide + bottom text: the top corners; the button corner is avoided).
      const maxLW = Math.round(w * (wide ? 0.2 : 0.3)), maxLH = Math.round(Math.min(w, h) * 0.12);
      const ly = z.side === "bottom" ? pad : h - pad - maxLH - (fineSize + pad * 0.3);
      const corners = [{ x: pad, y: ly }, { x: w - pad - maxLW, y: ly }];
      const scored = await Promise.all(corners.map(async (p) => ({ ...p, ...(await busy(full, p.x, p.y, maxLW, maxLH)) })));
      // Prefer where the logo stands out most; then the calmer corner.
      scored.sort((a, b) => (Math.abs(L.lum - b.lum) - Math.abs(L.lum - a.lum)) * 100 + (a.sd - b.sd) * 0.5);
      const best = scored[0];
      const lay = await logoLayer(L, best.x, best.y, maxLW, maxLH, best.lum);
      // A right-corner logo keeps its right edge on the margin.
      if (best.x > w / 2) lay.left += maxLW - lay.w;
      layers.push(lay);
    }
    return sharp(full).composite(layers).jpeg({ quality: 90 }).toBuffer();
  }

  // ── Split: photo in its own part, facts + logo on a panel ──
  // Panel: the opaque logo's own background (so it needs no box); else light for a dark logo, deep brand-tinted dark otherwise.
  const tint = (a: string, b: string, t: number) => "#" + [0, 2, 4].map((i) => { const x = parseInt(a.slice(1 + i, 3 + i), 16), y = parseInt(b.slice(1 + i, 3 + i), 16); return Math.round(x + (y - x) * t).toString(16).padStart(2, "0"); }).join("");
  const panelBg = opaqueLogo ? L!.bg! : L && L.lum < 0.45 ? "#f6f3ec" : tint("#121821", isHex(f.accent) ? f.accent! : "#2a3a55", 0.14);
  const light = lum(panelBg) > 0.55;
  const c: Colours = light
    ? { main: "#1b1b1b", soft: lum(accent) > 0.5 ? darken(accent, 0.45) : accent, dim: "#555555", accent: lum(accent) > 0.75 ? darken(accent, 0.3) : accent, ctaText: "#ffffff" }
    : { main: "#ffffff", soft: lum(accent) < 0.55 ? lighten(accent, 0.55) : accent, dim: "#d9d9d9", accent: lum(accent) < 0.2 ? lighten(accent, 0.4) : accent, ctaText: lum(accent) > 0.5 ? "#1a1a1a" : "#ffffff" };
  if (!light) c.ctaText = lum(c.accent) > 0.5 ? "#1a1a1a" : "#ffffff";
  const panelW = wide ? Math.round(w * 0.44) : w;
  const maxWs = panelW - pad * 2;
  const ls = lines(f, maxWs, base);
  const logoH = L ? Math.round(Math.min(w, h) * (wide ? 0.11 : 0.09)) : 0;
  const logoGap = L ? Math.round(pad * 0.6) : 0;
  const needH = (k: number) => logoH + logoGap + linesH(ls, k) + ctaBox(f, base, k).ch + ctaBox(f, base, k).cs * 0.9;
  const room = wide ? h - pad * 2 - fineSize : h * 0.5 - pad * 2 - fineSize;
  const k = Math.min(1, Math.max(0.6, (room - logoH - logoGap) / Math.max(1, needH(1) - logoH - logoGap)));
  const panelH = wide ? h : Math.round(Math.min(h * 0.5, Math.max(h * 0.36, needH(k) + pad * 2 + fineSize)));
  const photoBox = wide ? { left: panelW, top: 0, width: w - panelW, height: h } : { left: 0, top: 0, width: w, height: h - panelH };
  const pic = await sharp(redraw ? await redraw(photoBox.width, photoBox.height) : photo).rotate().resize(photoBox.width, photoBox.height, { fit: "cover", position: sharp.strategy.attention }).toBuffer();
  const px0 = wide ? 0 : 0, py0 = wide ? 0 : h - panelH;
  let svg = `<rect x="${px0}" y="${py0}" width="${panelW}" height="${panelH}" fill="${panelBg}"/>`;
  svg += wide ? `<rect x="${panelW - 4}" y="0" width="4" height="${h}" fill="${c.accent}"/>` : `<rect x="0" y="${py0}" width="${w}" height="4" fill="${c.accent}"/>`;
  const cb2 = ctaBox(f, base, k);
  // Content block centred in the panel's height.
  const contentH = needH(k);
  const yStart = py0 + Math.max(pad, (panelH - contentH - fineSize) / 2);
  svg += drawLines(ls, px0 + pad, yStart + logoH + logoGap, k, c);
  svg += drawCta(f, px0 + pad, yStart + logoH + logoGap + linesH(ls, k) + cb2.cs * 0.9, cb2, c);
  svg += drawFine(f.fine, px0 + panelW - Math.round(pad * 0.5), py0 + panelH - Math.round(pad * 0.3), fineSize, light ? "#333333" : "#ffffff", "end", false);
  const layers: { input: Buffer; left: number; top: number }[] = [
    { input: pic, left: photoBox.left, top: photoBox.top },
    { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svg}</svg>`), left: 0, top: 0 },
  ];
  if (L) {
    const lay = await logoLayer(L, px0 + pad, yStart, Math.round(maxWs * 0.55), logoH, lum(panelBg));
    layers.push(lay);
  }
  return sharp({ create: { width: w, height: h, channels: 3, background: panelBg } }).composite(layers).jpeg({ quality: 90 }).toBuffer();
}

/**
 * A finished creative (a picture that already carries its own text) in one Google size, without cutting anything off:
 * the same shape is only resized; another shape gets the whole picture in the middle on a blurred, darkened copy of it.
 */
export async function fitReadyCreative(bytes: Buffer, shape: Shape): Promise<Buffer> {
  const { w, h } = SHAPES[shape];
  const { info } = await sharp(bytes).rotate().resize(400, 400, { fit: "inside" }).toBuffer({ resolveWithObject: true });
  const ow = info.width, oh = info.height;
  if (Math.abs(ow / oh - w / h) / (w / h) < 0.03) return sharp(bytes).rotate().resize(w, h, { fit: "cover" }).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
  const back = await sharp(bytes).rotate().resize(w, h, { fit: "cover" }).blur(28).modulate({ brightness: 0.6 }).flatten({ background: "#000000" }).toBuffer();
  const front = await sharp(bytes).rotate().resize(w, h, { fit: "inside" }).png().toBuffer();
  return sharp(back).composite([{ input: front, gravity: "centre" }]).jpeg({ quality: 92 }).toBuffer();
}

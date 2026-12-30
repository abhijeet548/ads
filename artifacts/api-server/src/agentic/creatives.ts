import sharp from "sharp";
import { SHAPES, type Shape } from "./landingMedia.js";
import { logoInkContrast, prepareLogo, type PreparedLogo } from "./logoPrep.js";
import type { Brief } from "./types.js";

/**
 * Ad creatives with the project's facts on the photo, in the team's premium style (sample "Trump Towers Hyderabad",
 * 24 Dec 2026): project name in large gold serif capitals, the city in spaced capitals, thin gold dividers, a pin with the
 * location, the configuration large, the starting price in a gold-framed box, a small button, the logo in a free corner and
 * a thin gold frame. Made in every Google shape (1.91:1, 1:1, 4:5, 9:16), each with its own layout.
 *
 * Nothing is ever cut off: every line is MEASURED with the real font (Pango, the same engine that draws the SVG), wrapped
 * or made smaller until it fits, and a last check keeps every text box inside the frame.
 * Text comes ONLY from brief fields the user gave (projectName, builderName, typology, startingPrice, sublocation).
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const SERIF = "FreeSerif";
const SANS = "FreeSans";

export interface CreativeFacts {
  project: string; builder?: string; config?: string;
  /** "Starting ₹2.95 Cr*" (shown in notes); the box shows priceValue under "STARTING PRICE". */
  price?: string; priceValue?: string;
  place?: string; city?: string; cta: string;
  /** Tiny line at the bottom: "Artistic impression · RERA No. … · <RERA website>". */
  fine?: string;
  /** Developer's brand colour (from the logo); gold when unknown. */
  accent?: string;
}

const lum = (c: string) => { const m = c.replace("#", ""); const [r, g, b] = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16) / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const isHex = (c?: string) => /^#[0-9a-f]{6}$/i.test(c ?? "");

/**
 * The look of a creative (team's reference creatives, 30 Dec 2026): never a black box. Ivory = cream paper, espresso
 * text, gold lines (bright photos); Emerald = deep forest green and gold (greenery); Midnight = night blue and gold
 * (dusk / night / sky photos). Boxes are framed with a thin gold double line and filled with the theme's own colour.
 */
export interface Palette {
  key: "ivory" | "pearl" | "emerald" | "midnight";
  /** Light look (cream / white paper, dark text) or dark look (deep colour, light text). */
  light: boolean;
  /** Shade / paper colour behind the text. */
  bg: string;
  /** Box fill (price, type). */
  box: string;
  /** Name colour: gradient id or a colour. */
  name: string;
  /** Main and soft text. */
  text: string; soft: string;
  /** Text edge: a soft shadow on dark themes only. */
  shadow: boolean;
  /** Call-to-action pill and its text. */
  ctaFill: string; ctaText: string;
  /** Vignette colour and strength. */
  vig: string; vigOpacity: number;
}
export const PALETTES: Record<Palette["key"], Palette> = {
  ivory: { key: "ivory", light: true, bg: "#f6efe3", box: "#fffaf1", name: "url(#ink)", text: "#3b2a1a", soft: "#6b5640", shadow: false, ctaFill: "#3b2a1a", ctaText: "#f3dca4", vig: "#e9dcc6", vigOpacity: 0.35 },
  // Owner (31 Dec 2026, The Lincoln creatives): "mostly light, only dark when required". Pearl = white paper, deep navy
  // text, gold lines: the light look for cool photos (sky, glass, blue-grey towers), where cream would look yellow.
  pearl: { key: "pearl", light: true, bg: "#f5f7fa", box: "#ffffff", name: "#1d2b45", text: "#1d2b45", soft: "#4a5873", shadow: false, ctaFill: "#1d2b45", ctaText: "#f3dca4", vig: "#e1e6ed", vigOpacity: 0.3 },
  emerald: { key: "emerald", light: false, bg: "#0d3326", box: "#0f3d2d", name: "url(#gold)", text: "#ffffff", soft: "#e9dfc6", shadow: true, ctaFill: "url(#gold)", ctaText: "#1f1806", vig: "#06211a", vigOpacity: 0.4 },
  midnight: { key: "midnight", light: false, bg: "#14244d", box: "#182b5a", name: "url(#gold)", text: "#ffffff", soft: "#e6e0cf", shadow: true, ctaFill: "url(#gold)", ctaText: "#1f1806", vig: "#0b1633", vigOpacity: 0.4 },
};

/**
 * Picks the look (owner, 31 Dec 2026: "mostly light, only dark when required"): a light look for every photo that is
 * not itself dark; Ivory (cream) on warm / neutral colours, Pearl (white) on cool ones. A dark look only when the whole
 * photo is dark (night, dusk, deep shade), where a light band would look pasted on: Emerald for greenery, else Midnight.
 * `want` = the eye's (or the user's) choice: "light" / "dark" or a look's name.
 */
export const DARK_PHOTO = 0.3;
export function pickPalette(zone: { r: number; g: number; b: number }, photoLum: number, want?: string): Palette {
  if (want && want in PALETTES) return PALETTES[want as Palette["key"]];
  const cool = zone.b > zone.r * 1.04 && zone.b >= zone.g * 0.98;
  const light = want === "light" || (want !== "dark" && photoLum >= DARK_PHOTO);
  if (light) return cool ? PALETTES.pearl : PALETTES.ivory;
  return zone.g > zone.b * 1.04 && zone.g >= zone.r * 0.95 ? PALETTES.emerald : PALETTES.midnight;
}

/** A brand colour is used as the gold only when it is a warm gold / bronze (a blue or red logo colour made blue-gold titles). */
export function warmGold(hex?: string): boolean {
  if (!isHex(hex)) return false;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex!.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.15) return false;
  const hue = mx === r ? (60 * ((g - b) / d) + 360) % 360 : mx === g ? 60 * ((b - r) / d) + 120 : 60 * ((r - g) / d) + 240;
  return hue >= 28 && hue <= 55;
}

export function creativeFacts(brief: Brief, opts: { cta?: string; disclaimer?: string; accent?: string; reraLabel?: string } = {}): CreativeFacts | null {
  const project = (brief.projectName ?? "").trim() || (brief.product ?? "").split(/[-–|,]/)[0].trim();
  if (!project) return null;
  const builder = (brief.builderName ?? "").trim();
  const price = (brief.startingPrice ?? "").trim();
  const value = price.replace(/^(starting( price)?|from|starts( at)?)\s*(:|-)?\s*/i, "").trim();
  const place = (brief.sublocation ?? "").trim();
  const city = place.split(",").map((x) => x.trim()).filter(Boolean).pop()
    ?? (brief.locations ?? []).find((x) => !/^\d{6}$/.test(x.trim()) && !/radius/i.test(x))?.split(",")[0].trim();
  return {
    project,
    builder: builder && !project.toLowerCase().includes(builder.toLowerCase()) ? builder : undefined,
    config: (brief.typology ?? "").trim() || undefined,
    price: price ? (/^(starting|from|starts)/i.test(price) ? price : `Starting ${price}`) : undefined,
    priceValue: value || undefined,
    place: place || undefined,
    city: city && !project.toLowerCase().includes(city.toLowerCase()) ? city : undefined,
    cta: opts.cta ?? "Book a Site Visit",
    fine: [opts.disclaimer ?? "Artistic impression", brief.reraNumber ? `${opts.reraLabel ?? "RERA No."} ${brief.reraNumber.trim()}` : "", (brief.reraWebsite ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "")].filter(Boolean).join(" · "),
    accent: isHex(opts.accent) ? opts.accent : undefined,
  };
}

// ───────────── Real text measurement ─────────────
const widthCache = new Map<string, number>();
/** Width in px of `text` at `size` px (Pango, same fonts as the drawing). Letter spacing in em adds per gap. */
export async function textWidth(text: string, family: string, size: number, opts: { bold?: boolean; italic?: boolean; spacing?: number } = {}): Promise<number> {
  const key = `${family}|${opts.bold ? 1 : 0}${opts.italic ? 1 : 0}|${text}`;
  let w100 = widthCache.get(key);
  if (w100 === undefined) {
    const font = `${family}${opts.bold ? " Bold" : ""}${opts.italic ? " Italic" : ""} 100`;
    try {
      const { info } = await sharp({ text: { text: esc(text) || " ", font, dpi: 72, rgba: true } }).png().toBuffer({ resolveWithObject: true });
      w100 = info.width;
    } catch { w100 = text.length * 62; }
    widthCache.set(key, w100);
  }
  return (w100 / 100) * size + Math.max(0, text.length - 1) * (opts.spacing ?? 0) * size;
}

/** Splits text into at most `max` lines, each at most `maxW` px at `size` (word wrap; balanced for 2 lines). */
async function wrapTo(text: string, family: string, size: number, maxW: number, max: number, o: { bold?: boolean; italic?: boolean; spacing?: number } = {}): Promise<string[] | null> {
  const words = text.split(/\s+/).filter(Boolean);
  const fits = async (s: string) => (await textWidth(s, family, size, o)) <= maxW;
  if (await fits(text)) return [text];
  if (max < 2 || words.length < 2) return null;
  // Best split into 2 lines: the most balanced one where both fit.
  let best: string[] | null = null; let bestW = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
    const wa = await textWidth(a, family, size, o), wb = await textWidth(b, family, size, o);
    if (wa <= maxW && wb <= maxW && Math.max(wa, wb) < bestW) { best = [a, b]; bestW = Math.max(wa, wb); }
  }
  if (best || max < 3) return best;
  for (let i = 1; i < words.length - 1; i++) for (let j = i + 1; j < words.length; j++) {
    const ls = [words.slice(0, i).join(" "), words.slice(i, j).join(" "), words.slice(j).join(" ")];
    if ((await Promise.all(ls.map(fits))).every(Boolean)) return ls;
  }
  return null;
}

/** Lines at the largest size ≤ `size` (down to `min`) that fit `maxW` in ≤ `max` lines. */
async function fitLines(text: string, family: string, size: number, min: number, maxW: number, max: number, o: { bold?: boolean; italic?: boolean; spacing?: number } = {}): Promise<{ lines: string[]; size: number }> {
  for (let s = size; s >= min; s = Math.floor(s * 0.94)) {
    const ls = await wrapTo(text, family, s, maxW, max, o);
    if (ls) return { lines: ls, size: s };
  }
  // Still too long at the smallest size: split into `max` lines by length, then the size the widest line fits (never cut).
  const words = text.split(/\s+/).filter(Boolean);
  const n = Math.min(max, words.length);
  const per = text.length / n; const ls: string[] = []; let cur = "";
  for (const wd of words) { if (cur && (cur + " " + wd).length > per * 1.08 && ls.length < n - 1) { ls.push(cur); cur = wd; } else cur = (cur + " " + wd).trim(); }
  if (cur) ls.push(cur);
  let widest = 0; for (const l of ls) widest = Math.max(widest, await textWidth(l, family, min, o));
  return { lines: ls, size: Math.max(6, Math.floor(min * Math.min(1, maxW / Math.max(1, widest)))) };
}

// ───────────── The text block ─────────────
type Item =
  | { kind: "text"; lines: string[]; size: number; family: string; bold?: boolean; italic?: boolean; spacing?: number; fill: string; gapBefore: number; pin?: boolean }
  | { kind: "rule"; width: number; gapBefore: number }
  | { kind: "price"; label: string; value: string; labelSize: number; valueSize: number; w: number; h: number; gapBefore: number }
  | { kind: "cta"; text: string; size: number; w: number; h: number; gapBefore: number };

const lineH = (size: number) => size * 1.18;
const itemH = (it: Item) => it.kind === "text" ? it.lines.length * lineH(it.size) : it.kind === "rule" ? 2 : it.h;

/** Builds the block for a column of `maxW` px with base size `u`; every width is measured. */
async function buildBlock(f: CreativeFacts, maxW: number, u: number, gold: string, pal: Palette = PALETTES.midnight): Promise<Item[]> {
  const items: Item[] = [];
  // Long names may take 3 lines rather than getting small.
  // The name as the references set it: a large serif with open letter spacing.
  const name = await fitLines(f.project.toUpperCase(), SERIF, Math.round(u * 1.7), Math.round(u * 0.9), maxW, f.project.length > 22 ? 3 : 2, { bold: true, spacing: 0.06 });
  items.push({ kind: "text", ...name, family: SERIF, bold: true, spacing: 0.06, fill: pal.name, gapBefore: 0 });
  if (f.city) {
    const c = await fitLines(f.city.toUpperCase(), SANS, Math.round(u * 0.5), Math.round(u * 0.36), maxW, 1, { spacing: 0.32 });
    items.push({ kind: "text", ...c, family: SANS, spacing: 0.32, fill: pal.soft, gapBefore: u * 0.35 });
  }
  if (f.builder) {
    const b = await fitLines(`by ${f.builder}`, SERIF, Math.round(u * 0.5), Math.round(u * 0.36), maxW, 1, { italic: true });
    items.push({ kind: "text", ...b, family: SERIF, italic: true, fill: pal.light ? pal.soft : gold, gapBefore: u * 0.22 });
  }
  items.push({ kind: "rule", width: Math.min(maxW, u * 6), gapBefore: u * 0.45 });
  if (f.place) {
    const pinW = u * 0.62;
    const p = await fitLines(f.place, SERIF, Math.round(u * 0.58), Math.round(u * 0.4), maxW - pinW, 2);
    items.push({ kind: "text", ...p, family: SERIF, fill: pal.text, gapBefore: u * 0.45, pin: true });
    items.push({ kind: "rule", width: Math.min(maxW, u * 6), gapBefore: u * 0.45 });
  }
  if (f.config) {
    const c = await fitLines(f.config, SERIF, Math.round(u * 0.95), Math.round(u * 0.5), maxW, 2, { bold: true });
    items.push({ kind: "text", ...c, family: SERIF, bold: true, fill: pal.text, gapBefore: u * 0.4 });
  }
  // Price box ("STARTING PRICE" + value; "Price on Request" when the brief has none).
  const label = f.priceValue ? "STARTING PRICE" : "PRICE";
  const value = f.priceValue ?? "On Request";
  const padX = u * 0.55;
  let vs = Math.round(u * 1.0), ls = Math.round(u * 0.36);
  for (;;) {
    const vw = await textWidth(value, SERIF, vs, { bold: true }), lw = await textWidth(label, SANS, ls, { spacing: 0.3 });
    const bw = Math.max(vw, lw) + padX * 2;
    if (bw <= maxW || vs <= u * 0.45) { items.push({ kind: "price", label, value, labelSize: ls, valueSize: vs, w: Math.min(maxW, bw), h: ls * 1.5 + vs * 1.25 + u * 0.5, gapBefore: u * 0.55 }); break; }
    vs = Math.floor(vs * 0.92); ls = Math.max(Math.round(u * 0.22), Math.floor(ls * 0.95));
  }
  // Call to action.
  let cs = Math.round(u * 0.48);
  let cw = await textWidth(f.cta, SANS, cs, { bold: true }) + cs * 2;
  while (cw > maxW && cs > 8) { cs = Math.floor(cs * 0.92); cw = await textWidth(f.cta, SANS, cs, { bold: true }) + cs * 2; }
  items.push({ kind: "cta", text: f.cta, size: cs, w: cw, h: cs * 2.1, gapBefore: u * 0.5 });
  return items;
}
const blockH = (items: Item[]) => items.reduce((a, it) => a + it.gapBefore + itemH(it), 0);
const blockW = async (items: Item[]) => {
  let m = 0;
  for (const it of items) {
    if (it.kind === "text") for (const l of it.lines) m = Math.max(m, (await textWidth(l, it.family, it.size, it)) + (it.pin ? it.size * 1.25 : 0));
    else m = Math.max(m, it.kind === "rule" ? it.width : it.w);
  }
  return m;
};

/** The largest block (base size ≤ u0) that fits maxW × maxH. */
async function fitBlock(f: CreativeFacts, maxW: number, maxH: number, u0: number, gold: string, pal: Palette = PALETTES.midnight): Promise<{ items: Item[]; u: number }> {
  const first = await buildBlock(f, maxW, u0, gold, pal);
  if (blockH(first) <= maxH) return { items: first, u: u0 };
  // The largest base size that fits (search; a smaller size can wrap differently, so each try is measured).
  let lo = 8, hi = u0; let best: { items: Item[]; u: number } | null = null;
  for (let i = 0; i < 9; i++) {
    const u = (lo + hi) / 2;
    const items = await buildBlock(f, maxW, u, gold, pal);
    if (blockH(items) <= maxH) { best = { items, u }; lo = u; } else hi = u;
  }
  return best ?? { items: await buildBlock(f, maxW, lo, gold, pal), u: lo };
}

const PIN = (x: number, y: number, s: number, c: string) =>
  `<path transform="translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${(s / 24).toFixed(3)})" fill="${c}" d="M12 0C7 0 3 4 3 9c0 6.6 9 15 9 15s9-8.4 9-15c0-5-4-9-9-9zm0 12.5A3.5 3.5 0 1 1 12 5.5a3.5 3.5 0 0 1 0 7z"/>`;

/** Draws the block at (x, y); `align` "start" (left) or "middle" (centred on x). Returns SVG and every text box drawn. */
async function drawBlock(items: Item[], x: number, y: number, align: "start" | "middle", gold: string, goldDark: string, pal: Palette = PALETTES.midnight): Promise<{ svg: string; boxes: { x: number; y: number; w: number; h: number }[] }> {
  const out: string[] = []; const boxes: { x: number; y: number; w: number; h: number }[] = [];
  let cy = y;
  const left = (w: number) => (align === "middle" ? x - w / 2 : x);
  for (const it of items) {
    cy += it.gapBefore;
    if (it.kind === "text") {
      for (const l of it.lines) {
        const tw = await textWidth(l, it.family, it.size, it);
        const pinW = it.pin ? it.size * 1.25 : 0;
        const lx = left(tw + pinW);
        if (it.pin && l === it.lines[0]) out.push(PIN(lx, cy + it.size * 0.1, it.size * 0.95, gold));
        const base = cy + it.size * 0.92;
        const attrs = `font-family="${it.family}"${it.bold ? ' font-weight="700"' : ""}${it.italic ? ' font-style="italic"' : ""}${it.spacing ? ` letter-spacing="${(it.spacing * it.size).toFixed(1)}"` : ""} font-size="${it.size}"`;
        // A soft shadow and a thin dark edge keep white / gold readable on any photo (even a bright one).
        // Dark themes: a soft shadow in the theme's own deep colour (not black). Ivory: clean ink on paper.
        const sh = Math.max(1.2, it.size * 0.035);
        if (pal.shadow) out.push(`<text x="${(lx + pinW + sh).toFixed(1)}" y="${(base + sh * 1.2).toFixed(1)}" ${attrs} fill="${pal.vig}" fill-opacity="0.55">${esc(l)}</text>`);
        out.push(`<text x="${(lx + pinW).toFixed(1)}" y="${base.toFixed(1)}" ${attrs} fill="${it.fill}"${pal.shadow ? ` stroke="${pal.vig}" stroke-opacity="0.45" stroke-width="${Math.max(0.6, it.size * 0.022).toFixed(1)}" paint-order="stroke" stroke-linejoin="round"` : ""}>${esc(l)}</text>`);
        boxes.push({ x: lx, y: cy, w: tw + pinW, h: lineH(it.size) });
        cy += lineH(it.size);
      }
    } else if (it.kind === "rule") {
      // Gold hairline with a small diamond in the middle (as the references).
      const rx0 = left(it.width), d = 3.2;
      out.push(`<rect x="${rx0.toFixed(1)}" y="${cy.toFixed(1)}" width="${it.width.toFixed(1)}" height="1.4" fill="url(#rule)"/>`);
      out.push(`<rect x="${(rx0 + it.width / 2 - d).toFixed(1)}" y="${(cy + 0.7 - d).toFixed(1)}" width="${(d * 2).toFixed(1)}" height="${(d * 2).toFixed(1)}" fill="${gold}" transform="rotate(45 ${(rx0 + it.width / 2).toFixed(1)} ${(cy + 0.7).toFixed(1)})"/>`);
      cy += 2;
    } else if (it.kind === "price") {
      const bx = left(it.w);
      // Price card in the theme's colour, framed by a gold double line (outer line + fine inner line).
      const r = it.h * 0.16, ins = Math.max(3, it.h * 0.07);
      out.push(`<rect x="${bx.toFixed(1)}" y="${cy.toFixed(1)}" width="${it.w.toFixed(1)}" height="${it.h.toFixed(1)}" rx="${r.toFixed(1)}" fill="${pal.box}" fill-opacity="${pal.light ? 0.96 : 0.9}" stroke="${gold}" stroke-width="2"/>`);
      out.push(`<rect x="${(bx + ins).toFixed(1)}" y="${(cy + ins).toFixed(1)}" width="${(it.w - 2 * ins).toFixed(1)}" height="${(it.h - 2 * ins).toFixed(1)}" rx="${Math.max(1, r - ins).toFixed(1)}" fill="none" stroke="${gold}" stroke-opacity="0.55" stroke-width="1"/>`);
      const mid = bx + it.w / 2;
      out.push(`<text x="${mid.toFixed(1)}" y="${(cy + it.labelSize * 1.55).toFixed(1)}" text-anchor="middle" font-family="${SANS}" letter-spacing="${(it.labelSize * 0.3).toFixed(1)}" font-size="${it.labelSize}" font-weight="700" fill="${pal.soft}">${esc(it.label)}</text>`);
      out.push(`<text x="${mid.toFixed(1)}" y="${(cy + it.labelSize * 1.5 + it.valueSize * 1.12).toFixed(1)}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${it.valueSize}" fill="${pal.light ? pal.name : "url(#gold)"}">${esc(it.value)}</text>`);
      boxes.push({ x: bx, y: cy, w: it.w, h: it.h });
      cy += it.h;
    } else {
      const bx = left(it.w);
      out.push(`<rect x="${bx.toFixed(1)}" y="${cy.toFixed(1)}" width="${it.w.toFixed(1)}" height="${it.h.toFixed(1)}" rx="${(it.h / 2).toFixed(1)}" fill="${pal.ctaFill}"${pal.light ? ` stroke="${gold}" stroke-width="1.5"` : ""}/>`);
      out.push(`<text x="${(bx + it.w / 2).toFixed(1)}" y="${(cy + it.h * 0.67).toFixed(1)}" text-anchor="middle" font-family="${SANS}" font-weight="700" letter-spacing="${(it.size * 0.06).toFixed(1)}" font-size="${it.size}" fill="${pal.light ? pal.ctaText : goldDark}">${esc(it.text)}</text>`);
      boxes.push({ x: bx, y: cy, w: it.w, h: it.h });
      cy += it.h;
    }
  }
  return { svg: out.join(""), boxes };
}

const defs = (gold: string, goldLight: string, goldDeep: string) =>
  `<defs><linearGradient id="gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${goldLight}"/><stop offset="0.55" stop-color="${gold}"/><stop offset="1" stop-color="${goldDeep}"/></linearGradient>` +
  `<linearGradient id="ink" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5a3d22"/><stop offset="1" stop-color="#2e1f12"/></linearGradient>` +
  `<linearGradient id="rule" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${gold}" stop-opacity="0"/><stop offset="0.2" stop-color="${gold}"/><stop offset="0.8" stop-color="${gold}"/><stop offset="1" stop-color="${gold}" stop-opacity="0"/></linearGradient></defs>`;

/** How busy (detailed) a part of the picture is: the brightness spread there, 0-128. Plain sky / ground ≈ 10-30. */
async function busy(img: Buffer, left: number, top: number, width: number, height: number): Promise<{ sd: number; lum: number }> {
  // stats() reads the input image, not the cropped one: crop to a buffer first.
  const meta = await sharp(img).metadata();
  const L0 = Math.max(0, Math.min(Math.round(left), (meta.width ?? 1) - 1)), T0 = Math.max(0, Math.min(Math.round(top), (meta.height ?? 1) - 1));
  const crop = await sharp(img).extract({ left: L0, top: T0, width: Math.max(1, Math.min(Math.round(width), (meta.width ?? 1) - L0)), height: Math.max(1, Math.min(Math.round(height), (meta.height ?? 1) - T0)) }).greyscale().png().toBuffer();
  const st = await sharp(crop).stats();
  return { sd: st.channels[0].stdev, lum: st.channels[0].mean / 255 };
}

/** Average colour of a part of the picture (0-255 per channel). */
async function meanRgb(img: Buffer, left: number, top: number, width: number, height: number): Promise<{ r: number; g: number; b: number }> {
  const meta = await sharp(img).metadata();
  const L0 = Math.max(0, Math.min(Math.round(left), (meta.width ?? 1) - 1)), T0 = Math.max(0, Math.min(Math.round(top), (meta.height ?? 1) - 1));
  const crop = await sharp(img).extract({ left: L0, top: T0, width: Math.max(1, Math.min(Math.round(width), (meta.width ?? 1) - L0)), height: Math.max(1, Math.min(Math.round(height), (meta.height ?? 1) - T0)) }).removeAlpha().png().toBuffer();
  const st = await sharp(crop).stats();
  return { r: st.channels[0].mean, g: st.channels[1].mean, b: st.channels[2].mean };
}

/** Puts the logo at (x, y) within maxW×maxH: plain when it stands out, with a soft glow when it would not. */
/** Enough contrast between the logo and the background for it to read plainly (no box, no shadow). */
const LOGO_CONTRAST = 0.3;
/** …and a calm enough spot (grey-level spread): on a busy patch (buildings, trees) a plain logo gets lost. */
const LOGO_BUSY = 42;
/** The logo reads plainly when nearly all of its ink (not just its average) differs enough from the background. */
const logoReads = (L: PreparedLogo, bgLum: number) => logoInkContrast(L, bgLum, LOGO_CONTRAST) >= 0.8;

async function logoLayer(L: PreparedLogo, x: number, y: number, maxW: number, maxH: number, bgLum: number, bgSd = 0, gold = "#b0843a"): Promise<{ input: Buffer; left: number; top: number; w: number; h: number }> {
  // Team (24 Dec 2026): the logo sits plainly on the picture, no plate and no shadow, in the corner where it stands out.
  // Only when it would not read there (too little contrast, or a logo whose own background could not be removed) it
  // goes on a clean white box: the last resort.
  const plain = L.transparent && logoReads(L, bgLum) && bgSd <= LOGO_BUSY;
  if (plain) {
    const k = Math.min(maxW / L.w, maxH / L.h);
    const w = Math.max(1, Math.round(L.w * k)), h = Math.max(1, Math.round(L.h * k));
    return { input: await sharp(L.png).resize(w, h).png().toBuffer(), left: Math.round(x), top: Math.round(y), w, h };
  }
  const pad = Math.round(Math.min(maxW, maxH) * 0.12);
  const k = Math.min((maxW - pad * 2) / L.w, (maxH - pad * 2) / L.h);
  const w = Math.max(1, Math.round(L.w * k)), h = Math.max(1, Math.round(L.h * k));
  const W = w + pad * 2, H = h + pad * 2;
  // A logo with its own dark background keeps that colour (a white box around it would look pasted).
  // Otherwise a soft ivory card with a fine gold edge (as the references' logo plates), not a plain white box.
  const own = !L.transparent && L.bg && lum(L.bg) < 0.5;
  const fill = own ? L.bg! : "#fbf6ec";
  const edge = own ? "" : ` stroke="${gold}" stroke-opacity="0.7" stroke-width="1.5"`;
  const box = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="${Math.round(pad * 0.8)}" fill="${fill}"${edge}/></svg>`);
  const img = await sharp(box).composite([{ input: await sharp(L.png).resize(w, h).png().toBuffer(), left: pad, top: pad }]).png().toBuffer();
  return { input: img, left: Math.round(x), top: Math.round(y), w: W, h: H };
}

/**
 * One creative in the premium style. Layout per shape:
 * - 1.91:1 and 1:1: a text column on the left (or right, whichever side of the photo is calmer) on a deep navy shade;
 * - 4:5 and 9:16: the text centred in the top or bottom part (the calmer one), shade fading into the photo.
 * The shade is darker when the photo behind the text is busy, so the text always reads. The logo goes in a free corner
 * away from the text. Every text box is checked to sit inside the gold frame.
 */
/** A regulator's QR code to print (Maharashtra: MahaRERA; UAE: DLD / Trakheesi): the code only, and a short label. */
export interface QrMark { png: Buffer; label: string }

export async function renderCreative(photo: Buffer, shape: Shape, f: CreativeFacts, logoIn?: PreparedLogo | Buffer | null,
  /** For drawn pictures: draws the picture at the exact size of the frame, instead of cropping a bigger one. */
  redraw?: (w: number, h: number) => Promise<Buffer>, qr?: QrMark | null): Promise<Buffer> {
  return (await renderCreativeBest(photo, shape, f, logoIn, redraw, qr)).bytes;
}

/**
 * Every creative is drawn in both layouts of its size (text left / right, or top / bottom) and the better one is kept:
 * bigger text, a calmer background behind it, the logo plain on the picture, a sharp (not blown-up) photo. The score
 * also orders a project's creatives, so the ad gets the best one of each size.
 */
/** A drawn creative: the picture, the engine's own score, why, and the side / look it used (for the eye's fixes). */
export interface Drawn { bytes: Buffer; score: number; why: string; side?: "left" | "right" | "top" | "bottom"; look?: string }
/** The eye's fixes for one picture: look ("light" / "dark" / a look's name), the subject's spot (0-1) to keep in the crop, text side. */
export interface RenderOpts { look?: string; focus?: { x: number; y: number }; side?: "left" | "right" | "top" | "bottom" }
export async function renderCreativeBest(photo: Buffer, shape: Shape, f: CreativeFacts, logoIn?: PreparedLogo | Buffer | null,
  redraw?: (w: number, h: number) => Promise<Buffer>, qr?: QrMark | null, opt: RenderOpts = {}): Promise<Drawn> {
  const L = !logoIn ? null : Buffer.isBuffer(logoIn) ? await prepareLogo(logoIn).catch(() => null) : logoIn;
  const { w, h } = SHAPES[shape];
  // A drawn picture is made for one layout only (drawing again costs time / AI credit).
  if (redraw) return renderOne(photo, shape, f, L, redraw, undefined, qr, opt);
  const all: ("left" | "right" | "top" | "bottom")[] = w / h >= 0.95 ? ["left", "right"] : ["top", "bottom"];
  const sides = opt.side && all.includes(opt.side) ? [opt.side] : all;
  const tries = (await Promise.all(sides.map((sd) => renderOne(photo, shape, f, L, undefined, sd, qr, opt).catch((e: Error) => e)))).filter((t): t is Drawn => !(t instanceof Error));
  if (!tries.length) return renderOne(photo, shape, f, L, undefined, undefined, qr, opt); // throws the real reason
  return tries.sort((a, b) => b.score - a.score)[0];
}

async function renderOne(photo: Buffer, shape: Shape, f: CreativeFacts, L: PreparedLogo | null,
  redraw?: (w: number, h: number) => Promise<Buffer>, forceSide?: "left" | "right" | "top" | "bottom", qr?: QrMark | null, opt: RenderOpts = {}): Promise<Drawn> {
  const { w, h } = SHAPES[shape];
  const ratio = w / h;
  const column = ratio >= 0.95; // 1.91:1 and 1:1
  const m = Math.round(Math.min(w, h) * 0.055); // frame margin
  const pad = Math.round(Math.min(w, h) * 0.075); // text margin inside the frame
  const accent = warmGold(f.accent) && lum(f.accent!) > 0.35 && lum(f.accent!) < 0.85 ? f.accent! : "#d9ad5b";
  let gold = accent, goldLight = "#f7e4a8", goldDeep = "#a8792e";
  const goldDark = "#241a08";
  const fineSize = Math.max(12, Math.round(Math.min(w, h) * 0.019));
  const src = redraw ? await redraw(w, h) : photo;
  // Project photos often carry their own fine print / watermark on the edges: trim 6% off each side first (not for
  // drawn pictures). Then a little more colour and contrast, so the background looks rich, not flat.
  let base = sharp(src).rotate();
  if (!redraw) {
    const meta = await sharp(src).rotate().toBuffer({ resolveWithObject: true });
    const tw = Math.round(meta.info.width * 0.06), th = Math.round(meta.info.height * 0.06);
    if (meta.info.width - 2 * tw > 300 && meta.info.height - 2 * th > 300) base = sharp(meta.data).extract({ left: tw, top: th, width: meta.info.width - 2 * tw, height: meta.info.height - 2 * th });
  }
  // The crop keeps the subject the eye pointed at; without it, "attention" (the busiest, most colourful part).
  if (opt.focus && !redraw) {
    const b = await base.toBuffer({ resolveWithObject: true });
    const sc = Math.max(w / b.info.width, h / b.info.height);
    const cw = Math.min(b.info.width, Math.round(w / sc)), ch = Math.min(b.info.height, Math.round(h / sc));
    const fx = Math.max(0, Math.min(1, opt.focus.x)), fy = Math.max(0, Math.min(1, opt.focus.y));
    const left = Math.max(0, Math.min(b.info.width - cw, Math.round(fx * b.info.width - cw / 2)));
    const top = Math.max(0, Math.min(b.info.height - ch, Math.round(fy * b.info.height - ch / 2)));
    base = sharp(b.data).extract({ left, top, width: cw, height: ch });
  }
  const full = await base.resize(w, h, { fit: "cover", position: sharp.strategy.attention }).modulate({ saturation: 1.2, brightness: 1.02 }).linear(1.1, -10).sharpen({ sigma: 0.8 }).jpeg({ quality: 95 }).toBuffer();

  // Where the text goes: the calmer side.
  const colW = Math.round(w * (ratio > 1.5 ? 0.46 : 0.56));
  const bandH = Math.round(h * (ratio < 0.7 ? 0.58 : 0.6));
  const sides = column
    ? [{ side: "left" as const, ...(await busy(full, 0, 0, colW, h)) }, { side: "right" as const, ...(await busy(full, w - colW, 0, colW, h)) }]
    : [{ side: "top" as const, ...(await busy(full, 0, 0, w, bandH)) }, { side: "bottom" as const, ...(await busy(full, 0, h - bandH, w, bandH)) }];
  // Left / top win ties (reads first; the sample's look).
  sides.sort((a, b) => a.sd - b.sd + (a.side === "left" || a.side === "top" ? -4 : 4));
  const z = (forceSide && sides.find((x) => x.side === forceSide)) || sides[0];
  // Shade strength by how busy the photo is there.
  const strong = Math.min(0.95, 0.82 + Math.max(0, z.sd - 25) / 160);
  // The look from the real colours behind the text (team references: ivory, emerald, midnight; never black).
  const zone = column ? { x: z.side === "left" ? 0 : w - colW, y: 0, w: colW, h } : { x: 0, y: z.side === "top" ? 0 : h - bandH, w, h: bandH };
  const whole = await meanRgb(full, 0, 0, w, h);
  const pal = pickPalette(await meanRgb(full, zone.x, zone.y, zone.w, zone.h), (0.2126 * whole.r + 0.7152 * whole.g + 0.0722 * whole.b) / 255, opt.look);
  // On cream paper the gold goes a shade deeper so lines and frames still read.
  if (pal.light) { gold = "#b0843a"; goldLight = "#d9b46a"; goldDeep = "#8a6428"; }
  const navy = pal.bg;

  // Text area.
  const area = column
    ? { x: (z.side === "left" ? m : w - colW) + pad * 0.6, y: m + pad, w: colW - m - pad * 1.4, h: h - 2 * (m + pad) - fineSize * 1.6 }
    : { x: m + pad, y: (z.side === "top" ? m + pad : h - bandH + pad * 0.4), w: w - 2 * (m + pad), h: bandH - m - pad * 1.6 - (z.side === "bottom" ? fineSize * 1.6 : 0) };
  // Logo space (kept off the text): reserved in the text area's far corner side.
  const logoMaxW = Math.round(w * (column ? 0.2 : 0.3)), logoMaxH = Math.round(Math.min(w, h) * 0.13);
  // The logo's own spot (like the team's sample): just above the text, on the dark shade, where a light or gold logo
  // reads plainly without any box. The text area gives up that much height.
  const slotH = Math.round(Math.min(w, h) * (column ? 0.1 : 0.085)), slotGap = Math.round(pad * 0.45);
  if (L) { area.y += slotH + slotGap; area.h -= slotH + slotGap; }
  const u0 = Math.round(Math.min(w, h) * (column ? (ratio > 1.5 ? 0.078 : 0.06) : ratio < 0.7 ? 0.098 : 0.08));
  const { items, u } = await fitBlock(f, area.w, area.h, u0, gold, pal);
  const bh = blockH(items);
  const align: "start" | "middle" = column ? "start" : "middle";
  const bx = column ? area.x : w / 2;
  // Column: centred vertically; band: pushed to the outer edge (top band from the top, bottom band to the bottom).
  const by = column ? area.y + Math.max(0, (area.h - bh) / 2) : z.side === "top" ? area.y : area.y + Math.max(0, area.h - bh);
  const drawn = await drawBlock(items, bx, by, align, gold, goldDark, pal);

  // Shade.
  const shade = column
    ? `<linearGradient id="sh" x1="${z.side === "left" ? 0 : 1}" y1="0" x2="${z.side === "left" ? 1 : 0}" y2="0"><stop offset="0" stop-color="${navy}" stop-opacity="${strong.toFixed(2)}"/><stop offset="${(colW / w).toFixed(2)}" stop-color="${navy}" stop-opacity="${(strong * 0.88).toFixed(2)}"/><stop offset="${Math.min(1, (colW / w) * (ratio > 1.5 ? 1.45 : 1.28)).toFixed(2)}" stop-color="${navy}" stop-opacity="0"/></linearGradient>`
    : `<linearGradient id="sh" x1="0" y1="${z.side === "top" ? 0 : 1}" x2="0" y2="${z.side === "top" ? 1 : 0}"><stop offset="0" stop-color="${navy}" stop-opacity="${strong.toFixed(2)}"/><stop offset="${(bandH / h).toFixed(2)}" stop-color="${navy}" stop-opacity="${(strong * 0.85).toFixed(2)}"/><stop offset="${Math.min(1, (bandH / h) * 1.35).toFixed(2)}" stop-color="${navy}" stop-opacity="0"/></linearGradient>`;
  // Soft edge in the theme's own colour (a black vignette made pictures look heavy).
  const vig = `<radialGradient id="vg" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="${pal.vig}" stop-opacity="0"/><stop offset="1" stop-color="${pal.vig}" stop-opacity="${pal.vigOpacity}"/></radialGradient>`;
  // The legal line (RERA number: mandatory in Maharashtra / UAE) must always read: a soft dark fade at the bottom.
  const footH = Math.round(m + fineSize * 5);
  const foot = `<linearGradient id="ft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${navy}" stop-opacity="0"/><stop offset="0.55" stop-color="${navy}" stop-opacity="0.72"/><stop offset="1" stop-color="${navy}" stop-opacity="0.9"/></linearGradient>`;
  let svg = defs(gold, goldLight, goldDeep).replace("</defs>", `${shade}${vig}${foot}</defs>`) + `<rect width="${w}" height="${h}" fill="url(#vg)"/><rect width="${w}" height="${h}" fill="url(#sh)"/>${f.fine ? `<rect y="${h - footH}" width="${w}" height="${footH}" fill="url(#ft)"/>` : ""}`;
  // Gold frame: a line and a fine inner line (double frame, as the references).
  const fw = Math.max(1.5, Math.min(w, h) * 0.0025), fi = Math.max(4, Math.round(Math.min(w, h) * 0.008));
  svg += `<rect x="${m}" y="${m}" width="${w - 2 * m}" height="${h - 2 * m}" rx="${Math.round(m * 0.8)}" fill="none" stroke="${gold}" stroke-opacity="0.8" stroke-width="${fw.toFixed(1)}"/>`;
  svg += `<rect x="${m + fi}" y="${m + fi}" width="${w - 2 * (m + fi)}" height="${h - 2 * (m + fi)}" rx="${Math.max(1, Math.round(m * 0.8) - fi)}" fill="none" stroke="${gold}" stroke-opacity="0.4" stroke-width="1"/>`;
  svg += drawn.svg;
  // Legal line, bottom, inside the frame (on the text side in columns; centred in bands).
  if (f.fine) {
    const fx = column ? (z.side === "left" ? m + pad * 0.6 : w - m - pad * 0.6) : w / 2;
    const anchor = column ? (z.side === "left" ? "start" : "end") : "middle";
    let fs = fineSize; const maxFw = column ? colW - pad : w - 2 * (m + pad);
    while (fs > 8 && (await textWidth(f.fine, SANS, fs)) > maxFw) fs--;
    svg += `<text x="${fx.toFixed(1)}" y="${(h - m - fineSize * 0.6).toFixed(1)}" text-anchor="${anchor}" font-family="${SANS}" font-size="${fs}" fill="${pal.light ? pal.text : "#ffffff"}" fill-opacity="0.95">${esc(f.fine)}</text>`;
  }

  // Nothing outside the frame (last check: every text box inside the inner frame).
  for (const b of drawn.boxes) {
    if (b.x < m - 1 || b.y < m - 1 || b.x + b.w > w - m + 1 || b.y + b.h > h - m + 1) throw new Error(`creative text outside the frame (${shape})`);
  }

  const layers: { input: Buffer; left: number; top: number }[] = [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${svg}</svg>`), left: 0, top: 0 }];
  // Regulator's QR code (mandatory in Maharashtra / UAE): on a white square (a QR needs it to scan) with a short label,
  // in the corner away from the text, big enough to scan from a phone screen; drawn crisp (no smoothing).
  let qrBox: { x: number; y: number; w: number; h: number } | null = null;
  if (qr) {
    const qs = Math.round(Math.min(w, h) * (column ? 0.19 : 0.17));
    const qp = Math.round(qs * 0.07), lab = Math.max(11, Math.round(qs * 0.1));
    const bw = qs + 2 * qp, bh = qs + 2 * qp + Math.round(lab * 1.3);
    const insetQ = m + Math.round(pad * 0.5), insetQB = insetQ + (f.fine ? Math.round(fineSize * 1.8) : 0);
    const qx = column ? (z.side === "left" ? w - insetQ - bw : insetQ) : w - insetQ - bw;
    const qy = column ? h - insetQB - bh : z.side === "top" ? h - insetQB - bh : insetQ;
    qrBox = { x: qx, y: qy, w: bw, h: bh };
    const code = await sharp(qr.png).resize(qs, qs, { kernel: "nearest", fit: "contain", background: "#ffffff" }).png().toBuffer();
    const card = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}"><rect width="${bw}" height="${bh}" rx="${Math.round(qp * 1.2)}" fill="#ffffff"/><text x="${bw / 2}" y="${bh - Math.round(lab * 0.45)}" text-anchor="middle" font-family="${SANS}" font-weight="bold" font-size="${lab}" fill="#111111">${esc(qr.label)}</text></svg>`);
    layers.push({ input: await sharp(card).composite([{ input: code, left: qp, top: qp }]).png().toBuffer(), left: qx, top: qy });
    for (const b of drawn.boxes) if (b.x < qx + bw && b.x + b.w > qx && b.y < qy + bh && b.y + b.h > qy) throw new Error(`creative text under the QR code (${shape})`);
  }
  // Measured on the finished background (photo + shade), where the text and the logo really sit.
  const under = await sharp(full).composite([layers[0]]).jpeg({ quality: 90 }).toBuffer();
  let logoState: "plain" | "box" | "none" = "none";
  if (L) {
    // Logo: corner away from the text block; the candidate that does not touch any text box and stands out most.
    const inset = m + Math.round(pad * 0.5);
    // Bottom spots stay above the legal line.
    const insetB = inset + (f.fine ? Math.round(fineSize * 1.8) : 0);
    // First choice: the spot above the text (on the shade); then the free corners.
    const slot = { x: column ? area.x : w / 2 - logoMaxW / 2, y: by - slotH - slotGap, slot: true, mh: slotH };
    const cands: { x: number; y: number; slot?: boolean; mh?: number }[] = [slot, ...(column
      ? [{ x: z.side === "left" ? w - inset - logoMaxW : inset, y: inset }, { x: z.side === "left" ? w - inset - logoMaxW : inset, y: h - insetB - logoMaxH }]
      : [{ x: w - inset - logoMaxW, y: z.side === "top" ? h - insetB - logoMaxH : inset }, { x: inset, y: z.side === "top" ? h - insetB - logoMaxH : inset }])];
    const offQr = (c: { x: number; y: number; mh?: number }) => !qrBox || !(c.x < qrBox.x + qrBox.w && c.x + logoMaxW > qrBox.x && c.y < qrBox.y + qrBox.h && c.y + (c.mh ?? logoMaxH) > qrBox.y);
    const clear = (c: { x: number; y: number; mh?: number }) => c.y >= m && offQr(c) && !drawn.boxes.some((b) => c.x < b.x + b.w && c.x + logoMaxW > b.x && c.y < b.y + b.h && c.y + (c.mh ?? logoMaxH) > b.y);
    const scored = await Promise.all(cands.filter(clear).map(async (c) => ({ ...c, ...(await busy(under, c.x, c.y, logoMaxW, c.mh ?? logoMaxH)) })));
    // Most contrast wins (the spot above the text gets a small bonus: it is the designed place); a spot where the logo
    // reads plainly always beats one that would need the white box.
    const score = (c: { lum: number; sd: number; slot?: boolean }) => { const ct = Math.abs(L.lum - c.lum) + (c.slot ? 0.08 : 0); return (L.transparent && logoReads(L, c.lum) && c.sd <= LOGO_BUSY ? 10 : 0) + ct * 10 - c.sd * 0.03; };
    scored.sort((a, b) => score(b) - score(a));
    const best = scored[0];
    if (best) {
      const lay = await logoLayer(L, best.x, best.y, logoMaxW, best.mh ?? logoMaxH, best.lum, best.sd, gold);
      logoState = L.transparent && logoReads(L, best.lum) && best.sd <= LOGO_BUSY ? "plain" : "box";
      if (best.slot) {
        // Above the text: centred in bands, on the text's left edge in columns; bottom edge just above the text.
        if (!column) lay.left = Math.round(w / 2 - lay.w / 2);
        lay.top = Math.round(best.y + slotH - lay.h);
      } else {
        // Right-corner logos keep their right edge on the margin; bottom ones their bottom edge.
        if (best.x > w / 2) lay.left = Math.round(best.x + logoMaxW - lay.w);
        if (best.y > h / 2) lay.top = Math.round(best.y + logoMaxH - lay.h);
      }
      layers.push(lay);
    }
  }
  // Score: text size reached (of the planned size), calm background behind the text, logo plain, photo not blown up.
  const tb = drawn.boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x), y0: Math.min(a.y0, b.y), x1: Math.max(a.x1, b.x + b.w), y1: Math.max(a.y1, b.y + b.h) }), { x0: w, y0: h, x1: 0, y1: 0 });
  const calm = tb.x1 > tb.x0 ? (await busy(under, tb.x0, tb.y0, tb.x1 - tb.x0, tb.y1 - tb.y0)).sd : 40;
  const srcMeta = await sharp(src).metadata();
  const blowUp = Math.max(w / ((srcMeta.width ?? w) * 0.88), h / ((srcMeta.height ?? h) * 0.88));
  const fill = Math.min(1, u / u0);
  const score = 4 * fill + 2 * (1 - Math.min(1, calm / 70)) + (logoState === "plain" ? 1 : logoState === "box" ? -0.6 : 0) - (blowUp > 1.6 ? 1.2 : blowUp > 1.25 ? 0.5 : 0);
  const why = `look ${pal.key} · text ${Math.round(fill * 100)}% · background calm ${Math.round((1 - Math.min(1, calm / 70)) * 100)}% · logo ${logoState} · photo ${blowUp > 1.25 ? `enlarged ×${blowUp.toFixed(1)}` : "sharp"}`;
  // HD: no colour subsampling (keeps text and gold edges crisp), high quality.
  return { bytes: await sharp(full).composite(layers).jpeg({ quality: 93, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer(), score, why, side: z.side, look: pal.key };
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

// Shared with the video maker (videoEngine.ts): same fonts, measuring, text block, logo and look.
export { SERIF, SANS, fitLines, drawBlock, defs, busy, logoLayer, blockH, lineH, lum, isHex, LOGO_CONTRAST, LOGO_BUSY };
export type { Item as CreativeItem };

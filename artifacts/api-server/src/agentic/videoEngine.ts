import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import {
  SERIF, SANS, fitLines, drawBlock, defs, busy, logoLayer, blockH, lum, isHex, textWidth,
  type CreativeFacts, type CreativeItem, type QrMark,
} from "./creatives.js";
import type { PreparedLogo } from "./logoPrep.js";

/**
 * Video ads made by the engine (owner, 25 Dec 2026): the same Demand Gen campaigns, with a video instead of the
 * images. Made from the same things as the image creatives (the project's own photos, logo, project name, developer,
 * configuration, location, price, call to action, the RERA line and, in Maharashtra / UAE, the regulator's QR code),
 * in the same premium look, as a short animated film:
 *   1. the project: logo, name, developer, city (slow zoom in);
 *   2. the configuration and the location (slow pan);
 *   3. the starting price (slow zoom out);
 *   4. the end card: logo, name, configuration, price and the call to action on a darkened photo.
 * Text fades and rises in; scenes cross-fade. The gold frame, the legal line and the QR code stay on screen all the
 * time. Every text line is measured (never cut) and kept off the QR code. Sizes: 16:9, 1:1 and 9:16 (vertical keeps
 * the text in the middle, clear of the phone's buttons). No music or voice (no licensed track / voice key): the video
 * is silent with a quiet audio track, which YouTube accepts.
 */

export type VideoShape = "landscape" | "square" | "tall";
export const VIDEO_SHAPES: Record<VideoShape, { w: number; h: number; label: string }> = {
  landscape: { w: 1920, h: 1080, label: "16:9" },
  square: { w: 1080, h: 1080, label: "1:1" },
  tall: { w: 1080, h: 1920, label: "9:16" },
};
const FPS = 30;
const XF = 0.6;        // cross-fade between scenes, seconds
const TEXT_IN = 0.35;  // text starts appearing, seconds into a scene
const TEXT_D = 0.7;    // and takes this long

let ff: Promise<boolean> | null = null;
/** ffmpeg on the server (installed by scripts/deploy-vps.sh). */
export function videoAvailable(): Promise<boolean> {
  ff ??= new Promise((res) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-version"], { stdio: "ignore" });
    p.on("error", () => res(false)); p.on("close", (c) => res(c === 0));
  });
  return ff;
}

type Kind = "intro" | "details" | "price" | "end";
interface Scene { kind: Kind; dur: number; motion: "in" | "out" | "pan" | "still" }

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The largest base size (≤ u0) whose block fits maxH (each size measured; a smaller size can wrap differently). */
async function fitItems(build: (u: number) => Promise<CreativeItem[]>, maxH: number, u0: number): Promise<{ items: CreativeItem[]; u: number }> {
  const first = await build(u0);
  if (blockH(first) <= maxH) return { items: first, u: u0 };
  let lo = 8, hi = u0; let best: { items: CreativeItem[]; u: number } | null = null;
  for (let i = 0; i < 9; i++) {
    const u = (lo + hi) / 2; const items = await build(u);
    if (blockH(items) <= maxH) { best = { items, u }; lo = u; } else hi = u;
  }
  return best ?? { items: await build(lo), u: lo };
}

/** Text of one scene, in the creatives' style (same items, same measuring). */
async function sceneItems(kind: Kind, f: CreativeFacts, maxW: number, u: number, gold: string, compact = false): Promise<CreativeItem[]> {
  const it: CreativeItem[] = [];
  const name = async (k: number, gap: number) => {
    const n = await fitLines(f.project.toUpperCase(), SERIF, Math.round(u * k), Math.round(u * 0.8), maxW, f.project.length > 22 ? 3 : 2, { bold: true });
    it.push({ kind: "text", ...n, family: SERIF, bold: true, fill: "url(#gold)", gapBefore: gap });
  };
  const rule = (gap: number) => it.push({ kind: "rule", width: Math.min(maxW, u * 6), gapBefore: gap });
  const place = async (gap: number) => {
    if (!f.place) return;
    const p = await fitLines(f.place, SERIF, Math.round(u * 0.6), Math.round(u * 0.36), maxW - u * 0.75, 2);
    it.push({ kind: "text", ...p, family: SERIF, fill: "#ffffff", gapBefore: gap, pin: true });
  };
  const config = async (k: number, gap: number) => {
    if (!f.config) return;
    const c = await fitLines(f.config, SERIF, Math.round(u * k), Math.round(u * 0.5), maxW, 2, { bold: true });
    it.push({ kind: "text", ...c, family: SERIF, bold: true, fill: "#ffffff", gapBefore: gap });
  };
  const price = async (k: number, gap: number) => {
    const label = f.priceValue ? "STARTING PRICE" : "PRICE";
    const value = f.priceValue ?? "On Request";
    let vs = Math.round(u * k), ls = Math.round(u * 0.32);
    for (;;) {
      const vw = await textWidth(value, SERIF, vs, { bold: true }), lw = await textWidth(label, SANS, ls, { spacing: 0.3 });
      const bw = Math.max(vw, lw) + u * 1.1;
      if (bw <= maxW || vs <= u * 0.45) { it.push({ kind: "price", label, value, labelSize: ls, valueSize: vs, w: Math.min(maxW, bw), h: ls * 1.5 + vs * 1.25 + u * 0.5, gapBefore: gap }); return; }
      vs = Math.floor(vs * 0.92); ls = Math.max(Math.round(u * 0.22), Math.floor(ls * 0.95));
    }
  };
  const cta = async (gap: number) => {
    let cs = Math.round(u * 0.45);
    let cw = await textWidth(f.cta, SANS, cs, { bold: true }) + cs * 2;
    while (cw > maxW && cs > 8) { cs = Math.floor(cs * 0.92); cw = await textWidth(f.cta, SANS, cs, { bold: true }) + cs * 2; }
    it.push({ kind: "cta", text: f.cta, size: cs, w: cw, h: cs * 2.1, gapBefore: gap });
  };
  if (kind === "intro") {
    await name(1.9, 0);
    if (f.city) { const c = await fitLines(f.city.toUpperCase(), SANS, Math.round(u * 0.46), Math.round(u * 0.3), maxW, 1, { spacing: 0.32 }); it.push({ kind: "text", ...c, family: SANS, spacing: 0.32, fill: "#ffffff", gapBefore: u * 0.4 }); }
    if (f.builder) { const b = await fitLines(`by ${f.builder}`, SERIF, Math.round(u * 0.5), Math.round(u * 0.3), maxW, 1, { italic: true }); it.push({ kind: "text", ...b, family: SERIF, italic: true, fill: gold, gapBefore: u * 0.25 }); }
  } else if (kind === "details") {
    await config(1.25, 0);
    rule(u * 0.5);
    await place(u * 0.5);
  } else if (kind === "price") {
    await price(1.25, 0);
    if (f.config) { const c = await fitLines(f.config, SERIF, Math.round(u * 0.55), Math.round(u * 0.34), maxW, 2); it.push({ kind: "text", ...c, family: SERIF, fill: "#ffffff", gapBefore: u * 0.5 }); }
  } else {
    await name(1.3, 0);
    await config(0.7, u * 0.35);
    rule(u * 0.45);
    // Short of room (1:1 with the QR code on top): the location was shown in scene 2 already.
    if (!compact) await place(u * 0.4);
    await price(0.85, u * 0.5);
    await cta(u * 0.55);
  }
  return it;
}

/** The photo for a scene at twice the frame size (smooth slow zoom / pan), graded like the image creatives. */
async function scenePhoto(photo: Buffer, w: number, h: number, end: boolean): Promise<Buffer> {
  const meta = await sharp(photo).rotate().toBuffer({ resolveWithObject: true });
  let base = sharp(meta.data);
  const tw = Math.round(meta.info.width * 0.06), th = Math.round(meta.info.height * 0.06);
  if (meta.info.width - 2 * tw > 300 && meta.info.height - 2 * th > 300) base = sharp(meta.data).extract({ left: tw, top: th, width: meta.info.width - 2 * tw, height: meta.info.height - 2 * th });
  let img = base.resize(w * 2, h * 2, { fit: "cover", position: sharp.strategy.attention }).modulate({ saturation: 1.2, brightness: 1.02 }).linear(1.1, -10);
  if (end) img = img.blur(24).modulate({ brightness: 0.62 });
  else img = img.sharpen({ sigma: 1 });
  return img.jpeg({ quality: 94, chromaSubsampling: "4:4:4" }).toBuffer();
}

export interface MadeVideo { bytes: Buffer; seconds: number; scenes: number }

/**
 * One video in one size. `photos`: the project's best photos (1-4; reused in turn when fewer). Throws when ffmpeg
 * fails; the caller keeps the image creatives in any case.
 */
export async function renderVideo(photos: Buffer[], shape: VideoShape, f: CreativeFacts, L: PreparedLogo | null, qr: QrMark | null): Promise<MadeVideo> {
  if (!photos.length) throw new Error("no photo for the video");
  const { w, h } = VIDEO_SHAPES[shape];
  const min = Math.min(w, h);
  const column = shape === "landscape";
  const m = Math.round(min * 0.05), pad = Math.round(min * 0.07);
  const accent = isHex(f.accent) && lum(f.accent!) > 0.35 && lum(f.accent!) < 0.85 ? f.accent! : "#d9ad5b";
  const gold = accent, goldLight = "#f7e4a8", goldDeep = "#a8792e", goldDark = "#241a08", navy = "#08122a";
  const fineSize = Math.max(16, Math.round(min * 0.021));

  const scenes: Scene[] = [
    { kind: "intro", dur: 4, motion: "in" },
    ...(f.config || f.place ? [{ kind: "details" as const, dur: 3.5, motion: "pan" as const }] : []),
    ...(f.priceValue ? [{ kind: "price" as const, dur: 3.5, motion: "out" as const }] : []),
    { kind: "end", dur: 4.5, motion: "in" },
  ];
  const total = scenes.reduce((a, s) => a + s.dur, 0) - XF * (scenes.length - 1);

  // Persistent layer: gold frame, legal line on a soft fade, QR code (Maharashtra / UAE: on screen the whole time).
  let qrBox: Box | null = null; const persistLayers: OverlayOptions[] = [];
  const footH = Math.round(m + fineSize * 5);
  let psvg = defs(gold, goldLight, goldDeep).replace("</defs>", `<linearGradient id="ft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${navy}" stop-opacity="0"/><stop offset="0.55" stop-color="${navy}" stop-opacity="0.72"/><stop offset="1" stop-color="${navy}" stop-opacity="0.9"/></linearGradient></defs>`);
  if (f.fine) psvg += `<rect y="${h - footH}" width="${w}" height="${footH}" fill="url(#ft)"/>`;
  psvg += `<rect x="${m}" y="${m}" width="${w - 2 * m}" height="${h - 2 * m}" rx="${Math.round(m * 0.8)}" fill="none" stroke="${gold}" stroke-opacity="0.8" stroke-width="${Math.max(2, min * 0.003).toFixed(1)}"/>`;
  if (f.fine) {
    let fs = fineSize; const maxFw = w - 2 * (m + pad);
    while (fs > 10 && (await textWidth(f.fine, SANS, fs)) > maxFw) fs--;
    psvg += `<text x="${w / 2}" y="${(h - m - fineSize * 0.7).toFixed(1)}" text-anchor="middle" font-family="${SANS}" font-size="${fs}" fill="#ffffff" fill-opacity="0.95">${f.fine.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`;
  }
  const insetQ = m + Math.round(pad * 0.5), insetQB = insetQ + (f.fine ? Math.round(fineSize * 1.8) : 0);
  if (qr) {
    const qs = Math.round(min * (column ? 0.18 : 0.2));
    const qp = Math.round(qs * 0.07), lab = Math.max(14, Math.round(qs * 0.1));
    const bw = qs + 2 * qp, bh = qs + 2 * qp + Math.round(lab * 1.3);
    // 16:9: bottom right (text column on the left); 1:1 and 9:16: top right (text in the lower part).
    const qx = w - insetQ - bw;
    const qy = column ? h - insetQB - bh : shape === "tall" ? Math.round(h * 0.09) : insetQ;
    qrBox = { x: qx, y: qy, w: bw, h: bh };
    const code = await sharp(qr.png).resize(qs, qs, { kernel: "nearest", fit: "contain", background: "#ffffff" }).png().toBuffer();
    const card = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${bw}" height="${bh}"><rect width="${bw}" height="${bh}" rx="${Math.round(qp * 1.2)}" fill="#ffffff"/><text x="${bw / 2}" y="${bh - Math.round(lab * 0.45)}" text-anchor="middle" font-family="${SANS}" font-weight="bold" font-size="${lab}" fill="#111111">${qr.label.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text></svg>`);
    persistLayers.push({ input: await sharp(card).composite([{ input: code, left: qp, top: qp }]).png().toBuffer(), left: qx, top: qy });
  }
  const persist = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${psvg}</svg>`), left: 0, top: 0 }, ...persistLayers]).png().toBuffer();

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "drx-video-"));
  try {
    const args: string[] = ["-hide_banner", "-loglevel", "error", "-y"];
    const filters: string[] = [];
    let input = 0;
    for (const [i, sc] of scenes.entries()) {
      const end = sc.kind === "end";
      const photo = photos[end ? 0 : i % photos.length];
      const big = await scenePhoto(photo, w, h, end);
      const frame = await sharp(big).resize(w, h).jpeg().toBuffer();   // the first frame, for measuring

      // Text area per size. 16:9: a column on the calmer side; 1:1: the lower half; 9:16: the middle-lower part (clear
      // of the phone's top bar, side buttons and caption).
      const colW = Math.round(w * 0.5);
      let side: "left" | "right" = "left";
      if (column && !end) {
        const a = await busy(frame, 0, 0, colW, h), b = await busy(frame, w - colW, 0, colW, h);
        side = b.sd + 4 < a.sd && !qrBox ? "right" : "left";
      }
      const area: Box = end
        ? { x: m + pad, y: m + pad, w: w - 2 * (m + pad), h: h - 2 * (m + pad) - (f.fine ? fineSize * 2 : 0) }
        : column
          ? { x: (side === "left" ? m : w - colW) + pad * 0.7, y: m + pad, w: colW - m - pad * 1.6, h: h - 2 * (m + pad) - fineSize * 2 }
          : shape === "tall"
            ? { x: m + pad, y: Math.round(h * 0.46), w: w - 2 * (m + pad), h: Math.round(h * 0.34) }
            : { x: m + pad, y: Math.round(h * 0.5), w: w - 2 * (m + pad), h: Math.round(h * 0.5) - m - pad * 0.6 - (f.fine ? fineSize * 2 : 0) };
      // The QR code's corner is kept free.
      if (qrBox && !column && overlaps(area, qrBox)) { const cut = qrBox.y + qrBox.h + pad * 0.4 - area.y; area.y += cut; area.h -= cut; }
      // 16:9 end card (centred): equal room on both sides so the text stays centred and clear of the QR code.
      if (qrBox && column && end) { const side2 = w - qrBox.x + pad * 0.6; area.x = side2; area.w = w - 2 * side2; }

      // Logo: big above the text in the first and last scenes, small in a top corner in between.
      const logoH = Math.round(min * (sc.kind === "intro" || end ? 0.12 : 0.075));
      const logoGap = Math.round(pad * 0.5);
      const withLogo = !!L;
      const textArea = { ...area };
      if (withLogo && (sc.kind === "intro" || end)) { textArea.y += logoH + logoGap; textArea.h -= logoH + logoGap; }
      const u0 = Math.round(min * (column ? 0.06 : shape === "tall" ? 0.075 : 0.065));
      const { items } = await fitItems((u) => sceneItems(sc.kind, f, textArea.w, u, gold, shape === "square" && !!qrBox), textArea.h, u0);
      const bh = blockH(items);
      const align: "start" | "middle" = column && !end ? "start" : "middle";
      const bx = align === "start" ? textArea.x : textArea.x + textArea.w / 2;
      const by = end || column ? textArea.y + Math.max(0, (textArea.h - bh) / 2) : textArea.y + Math.max(0, textArea.h - bh) * (shape === "tall" ? 0.5 : 1);
      const drawn = await drawBlock(items, bx, by, align, gold, goldDark);
      for (const b of drawn.boxes) {
        if (b.x < m - 1 || b.y < m - 1 || b.x + b.w > w - m + 1 || b.y + b.h > h - m + 1) throw new Error(`video text outside the frame (${shape}, ${sc.kind})`);
        if (qrBox && overlaps(b, qrBox)) throw new Error(`video text under the QR code (${shape}, ${sc.kind})`);
      }

      // Shade behind the text (darker where the photo is busy), on the photo, not moving with it.
      const tb = drawn.boxes.reduce((a, b) => ({ x0: Math.min(a.x0, b.x), y0: Math.min(a.y0, b.y), x1: Math.max(a.x1, b.x + b.w), y1: Math.max(a.y1, b.y + b.h) }), { x0: w, y0: h, x1: 0, y1: 0 });
      const sd = tb.x1 > tb.x0 ? (await busy(frame, tb.x0, tb.y0, tb.x1 - tb.x0, tb.y1 - tb.y0)).sd : 30;
      const strong = end ? 0.35 : Math.min(0.94, 0.74 + Math.max(0, sd - 25) / 140);
      let shade: string;
      if (end) shade = `<rect width="${w}" height="${h}" fill="${navy}" fill-opacity="${strong}"/>`;
      else if (column) {
        const sx = side === "left" ? 0 : 1;
        shade = `<defs><linearGradient id="sh" x1="${sx}" y1="0" x2="${1 - sx}" y2="0"><stop offset="0" stop-color="${navy}" stop-opacity="${strong.toFixed(2)}"/><stop offset="0.5" stop-color="${navy}" stop-opacity="${(strong * 0.75).toFixed(2)}"/><stop offset="0.75" stop-color="${navy}" stop-opacity="0"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#sh)"/>`;
      } else {
        const top = Math.max(0, (tb.y0 - pad * 2.5) / h);
        shade = `<defs><linearGradient id="sh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${navy}" stop-opacity="0"/><stop offset="${top.toFixed(2)}" stop-color="${navy}" stop-opacity="0"/><stop offset="${Math.min(1, top + 0.14).toFixed(2)}" stop-color="${navy}" stop-opacity="${(strong * 0.8).toFixed(2)}"/><stop offset="1" stop-color="${navy}" stop-opacity="${strong.toFixed(2)}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#sh)"/>`;
      }
      const vig = `<defs><radialGradient id="vg" cx="0.5" cy="0.5" r="0.75"><stop offset="0.6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.35"/></radialGradient></defs><rect width="${w}" height="${h}" fill="url(#vg)"/>`;
      const shadePng = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${vig}${shade}</svg>`)).png().toBuffer();

      // Text layer (+ logo).
      const textLayers: OverlayOptions[] = [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${defs(gold, goldLight, goldDeep)}${drawn.svg}</svg>`), left: 0, top: 0 }];
      if (L) {
        const under = await sharp(frame).composite([{ input: shadePng, left: 0, top: 0 }]).jpeg().toBuffer();
        const maxW = Math.round(w * (column && !end ? 0.22 : 0.34));
        let lx: number, ly: number;
        if (sc.kind === "intro" || end) { ly = by - logoGap - logoH; lx = align === "start" ? textArea.x : Math.round(w / 2 - maxW / 2); }
        else {
          // Small, in the top corner away from the QR code.
          ly = m + Math.round(pad * 0.5);
          lx = qrBox && qrBox.x > w / 2 && qrBox.y < h / 2 ? m + Math.round(pad * 0.5) : column && side === "left" ? m + Math.round(pad * 0.5) : w - m - Math.round(pad * 0.5) - maxW;
        }
        const spot = await busy(under, lx, Math.max(0, ly), maxW, logoH);
        const lay = await logoLayer(L, lx, ly, maxW, logoH, spot.lum, spot.sd);
        if (align === "middle" && (sc.kind === "intro" || end)) lay.left = Math.round(w / 2 - lay.w / 2);
        if (sc.kind === "intro" || end) lay.top = Math.round(ly + logoH - lay.h);
        else if (lx > w / 2) lay.left = Math.round(lx + maxW - lay.w);
        const lb = { x: lay.left, y: lay.top, w: lay.w, h: lay.h };
        if (!(qrBox && overlaps(lb, qrBox)) && !drawn.boxes.some((b) => overlaps(b, lb))) textLayers.push(lay);
      }
      const textPng = await sharp({ create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(textLayers).png().toBuffer();

      const pP = path.join(dir, `p${i}.jpg`), sP = path.join(dir, `s${i}.png`), tP = path.join(dir, `t${i}.png`);
      await fs.writeFile(pP, big); await fs.writeFile(sP, shadePng); await fs.writeFile(tP, textPng);
      args.push("-i", pP, "-loop", "1", "-t", String(sc.dur), "-i", sP, "-loop", "1", "-t", String(sc.dur), "-i", tP);
      const n = Math.round(sc.dur * FPS);
      const z = sc.motion === "in" ? `1+0.12*on/${n}` : sc.motion === "out" ? `1.12-0.12*on/${n}` : sc.motion === "pan" ? "1.1" : "1";
      const x = sc.motion === "pan" ? `(iw-iw/zoom)*on/${n}` : "iw/2-(iw/zoom/2)";
      filters.push(`[${input}:v]zoompan=z='${z}':x='${x}':y='ih/2-(ih/zoom/2)':d=${n}:s=${w}x${h}:fps=${FPS},setsar=1[b${i}]`);
      filters.push(`[${input + 2}:v]format=rgba,fade=t=in:st=${TEXT_IN}:d=${TEXT_D}:alpha=1[tx${i}]`);
      filters.push(`[b${i}][${input + 1}:v]overlay=0:0[c${i}]`);
      // Text rises 2.5% of the height while it fades in.
      filters.push(`[c${i}][tx${i}]overlay=x=0:y='H*0.025*max(0\\,1-(t-${TEXT_IN})/${TEXT_D})',trim=end_frame=${n},setpts=PTS-STARTPTS,fps=${FPS},format=yuv420p,settb=AVTB[v${i}]`);
      input += 3;
    }
    const persP = path.join(dir, "persist.png");
    await fs.writeFile(persP, persist);
    args.push("-loop", "1", "-t", total.toFixed(2), "-i", persP);
    const persIn = input++;
    args.push("-f", "lavfi", "-t", total.toFixed(2), "-i", "anullsrc=r=48000:cl=stereo");
    const audIn = input++;
    // Cross-fades: a soft fade, a smooth slide, a soft fade into the end card.
    const looks = ["fade", "smoothleft", "fade"];
    let last = "v0"; let offset = 0;
    for (let i = 1; i < scenes.length; i++) {
      offset += scenes[i - 1].dur - XF;
      const out = `x${i}`;
      filters.push(`[${last}][v${i}]xfade=transition=${looks[(i - 1) % looks.length]}:duration=${XF}:offset=${offset.toFixed(2)}[${out}]`);
      last = out;
    }
    filters.push(`[${last}][${persIn}:v]overlay=0:0,format=yuv420p[vout]`);
    const outP = path.join(dir, "out.mp4");
    args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", `${audIn}:a`,
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-c:a", "aac", "-b:a", "128k", "-t", total.toFixed(2), "-movflags", "+faststart", "-threads", "2", outP);
    await new Promise<void>((res, rej) => {
      const p = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      const t = setTimeout(() => p.kill("SIGKILL"), 8 * 60_000);
      p.on("error", (e) => { clearTimeout(t); rej(e); });
      p.on("close", (c) => { clearTimeout(t); c === 0 ? res() : rej(new Error(`ffmpeg failed (${c}): ${err.trim().split("\n").pop()}`)); });
    });
    return { bytes: await fs.readFile(outP), seconds: Math.round(total * 10) / 10, scenes: scenes.length };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

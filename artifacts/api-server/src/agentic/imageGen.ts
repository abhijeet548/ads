import sharp from "sharp";
import { logger } from "../lib/logger.js";
import { chatKeys } from "./llm/gateway.js";

/**
 * Artistic-impression pictures for a project that has no photos anywhere (creative engine, last tier).
 *
 * 1. An AI image model, when a key is set: Gemini (a Gemini key in Administration → Keys & integrations, or GEMINI_API_KEY;
 *    image model GEMINI_IMAGE_MODEL, else the newest one the key lists) or OpenAI (OPENAI_API_KEY; OPENAI_IMAGE_MODEL,
 *    default gpt-image-1). Prompts describe only what the brief says (type of project, typology, city, amenities given);
 *    they forbid text, logos, real brands, recognisable people and landmarks, so the picture cannot claim anything false.
 * 2. Otherwise a drawn illustration (SVG, no key, no cost): sky, buildings of the right kind, greenery, in the
 *    developer's brand colour. Always available, so the engine never stops for lack of pictures.
 *
 * Every picture made here is an artistic impression; the creative maker prints that on it.
 */

export type SceneKind = "residential" | "commercial" | "villa" | "plot";
export interface SceneFacts { project: string; typology?: string; city?: string; amenities?: string[]; accent?: string }
export type Aspect = "16:9" | "9:16" | "1:1" | "4:5";

export function sceneKind(typology?: string): SceneKind {
  const t = (typology ?? "").toLowerCase();
  if (/shop|retail|office|commercial|food|restaurant|showroom|mall|studio|sco\b|plaza/.test(t)) return "commercial";
  if (/plot|land/.test(t)) return "plot";
  if (/villa|independent|bungalow|row ?house|builder floor|floors?\b/.test(t)) return "villa";
  return "residential";
}

/** Scene ideas per kind: only generic architecture; amenities are added only when the brief lists them. */
const SCENES: Record<SceneKind, string[]> = {
  residential: ["exterior of modern high-rise residential towers at dusk with warm lit windows", "landscaped central podium garden between residential towers, morning light",
    "grand entrance gate and driveway of a gated residential community", "bright spacious living room of a premium apartment with large windows"],
  commercial: ["modern commercial building with glass facade and retail shopfronts at street level, evening", "lively double-height retail arcade with shopfronts and a food court",
    "premium restaurant and cafe frontage with outdoor seating in a commercial complex", "aerial view of a modern mixed-use commercial complex in a growing city"],
  villa: ["row of contemporary independent villas with gardens at golden hour", "tree-lined internal street of a gated villa community",
    "modern villa front elevation with landscaped lawn", "clubhouse and pool area of a villa community"],
  plot: ["aerial view of a planned plotted township with wide roads and green belts", "landscaped entrance gate of a gated plotted development",
    "wide internal roads with street lights and avenue trees in a new township", "park and jogging track inside a planned township"],
};

export function scenePrompts(f: SceneFacts, n: number): string[] {
  const kind = sceneKind(f.typology);
  const am = (f.amenities ?? []).filter(Boolean).slice(0, 3);
  const place = f.city ? ` in ${f.city}, India` : " in India";
  return SCENES[kind].slice(0, n).map((s, i) => [
    `Photorealistic architectural visualization (artist's impression) of a ${s}${place}.`,
    i === 1 && am.length ? `Show only these amenities: ${am.join(", ")}.` : "",
    "Contemporary Indian architecture, clean and premium, natural colours, realistic scale.",
    "No text, no letters, no numbers, no logos, no signage with words, no watermark, no brand names, no recognisable people or faces, no famous landmarks.",
  ].filter(Boolean).join(" "));
}

// ── AI providers ──
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
let geminiImageModel: { name: string | null; at: number } | null = null;

async function pickGeminiImageModel(key: string): Promise<string | null> {
  if (process.env.GEMINI_IMAGE_MODEL) return process.env.GEMINI_IMAGE_MODEL;
  if (geminiImageModel && Date.now() - geminiImageModel.at < 6 * 3600_000) return geminiImageModel.name;
  let name: string | null = null;
  try {
    const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(15_000) });
    if (r.ok) {
      const models = (((await r.json()) as any).models ?? []) as { name: string; supportedGenerationMethods?: string[] }[];
      const ids = models.filter((m) => /image/i.test(m.name) && m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
      // Stable before preview, newest version first.
      name = ids.sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || b.localeCompare(a, undefined, { numeric: true }))[0] ?? null;
    }
  } catch { /* none */ }
  geminiImageModel = { name, at: Date.now() };
  return name;
}

async function geminiImage(userId: string, prompt: string, aspect: Aspect): Promise<Buffer | null> {
  for (const k of await chatKeys(userId, "gemini")) {
    const model = await pickGeminiImageModel(k.secret);
    if (!model) continue;
    try {
      const r = await fetch(`${GEMINI}/models/${model}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": k.secret }, signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspect } } }),
      });
      const j: any = await r.json().catch(() => ({}));
      if (!r.ok) { if (r.status === 429) await k.cool(60, "image rate limit"); logger.warn({ status: r.status, msg: j?.error?.message }, "gemini image failed"); continue; }
      const part = (j.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data);
      if (part) { k.used(); return Buffer.from(part.inlineData.data, "base64"); }
    } catch (e) { logger.warn({ err: (e as Error).message }, "gemini image error"); }
  }
  return null;
}

async function openaiImage(prompt: string, aspect: Aspect): Promise<Buffer | null> {
  const key = (process.env.OPENAI_API_KEY ?? "").trim();
  if (!key) return null;
  const size = aspect === "16:9" ? "1536x1024" : aspect === "1:1" ? "1024x1024" : "1024x1536";
  try {
    const r = await fetch("https://api.openai.com/v1/images/generations", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({ model: process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-1", prompt, size, n: 1 }),
    });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) { logger.warn({ status: r.status, msg: j?.error?.message }, "openai image failed"); return null; }
    const b64 = j.data?.[0]?.b64_json;
    return b64 ? Buffer.from(b64, "base64") : null;
  } catch (e) { logger.warn({ err: (e as Error).message }, "openai image error"); return null; }
}

/** True when an AI image model can be used (a key exists); the engine says which way the pictures were made. */
export async function aiImageAvailable(userId: string): Promise<"gemini" | "openai" | null> {
  if ((process.env.OPENAI_API_KEY ?? "").trim()) return "openai";
  for (const k of await chatKeys(userId, "gemini")) if (await pickGeminiImageModel(k.secret)) return "gemini";
  return null;
}

export async function aiImage(userId: string, prompt: string, aspect: Aspect): Promise<{ bytes: Buffer; by: string } | null> {
  const g = await geminiImage(userId, prompt, aspect);
  if (g) return { bytes: g, by: "Gemini" };
  const o = await openaiImage(prompt, aspect);
  return o ? { bytes: o, by: "OpenAI" } : null;
}

// ── Drawn illustration (no key) ──
const hex = (c: string) => { const m = c.replace("#", ""); return [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16)); };
const mix = (a: string, b: string, t: number) => "#" + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
/** Small seeded random, so the same project always gets the same drawing. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

export async function illustration(f: SceneFacts, w: number, h: number, variant = 0): Promise<Buffer> {
  const kind = sceneKind(f.typology);
  const accent = /^#[0-9a-f]{6}$/i.test(f.accent ?? "") ? f.accent! : "#c8a24a";
  const rand = rng([...f.project].reduce((a, c) => a + c.charCodeAt(0), 0) * 31 + variant * 977);
  const skies = [["#1d2b4f", "#e9a46a"], ["#3a6ea5", "#f3d9b1"], ["#22304a", "#f0b27a"], ["#5b8cc8", "#e8f1f8"]];
  const [top, bottom] = skies[variant % skies.length];
  const night = variant % 2 === 0;
  const ground = h * (kind === "plot" ? 0.62 : 0.8);
  const parts: string[] = [];
  parts.push(`<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3f5a3a"/><stop offset="1" stop-color="#22331f"/></linearGradient></defs>`);
  parts.push(`<rect width="${w}" height="${h}" fill="url(#s)"/>`);
  parts.push(`<circle cx="${w * (0.15 + rand() * 0.7)}" cy="${h * (w / h < 1 ? 0.1 : 0.2)}" r="${Math.min(w, h) * 0.06}" fill="${night ? "#fdf3d0" : "#fff6dc"}" opacity="0.85"/>`);
  // Far skyline (soft).
  for (let x = 0; x < w; x += w / 14) {
    const bh = h * (0.12 + rand() * 0.18);
    parts.push(`<rect x="${x}" y="${ground - bh}" width="${w / 16}" height="${bh}" fill="${mix(top, bottom, 0.45)}" opacity="0.55"/>`);
  }
  const win = (x: number, y: number, bw: number, bh: number, cols: number, rows: number) => {
    const out: string[] = [];
    const cw = bw / (cols * 2 + 1), rh = bh / (rows * 2 + 1);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const lit = night ? rand() > 0.35 : rand() > 0.85;
      out.push(`<rect x="${x + cw * (1 + c * 2)}" y="${y + rh * (1 + r * 2)}" width="${cw}" height="${rh}" fill="${lit ? "#ffd98a" : "#9fb4c8"}" opacity="${lit ? 0.95 : 0.55}"/>`);
    }
    return out.join("");
  };
  const body = mix("#e9e4da", accent, 0.12), side = mix("#bdb6aa", accent, 0.18);
  if (kind === "residential") {
    const n = w / h > 1.3 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const bw = w / (n + 1.4), bx = w * 0.06 + i * (w * 0.88 / n), bh = h * (0.45 + rand() * 0.3), by = ground - bh;
      parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${body}"/><rect x="${bx + bw * 0.82}" y="${by}" width="${bw * 0.18}" height="${bh}" fill="${side}"/>`);
      parts.push(`<rect x="${bx - bw * 0.03}" y="${by - h * 0.012}" width="${bw * 1.06}" height="${h * 0.014}" fill="${accent}"/>`);
      parts.push(win(bx, by, bw * 0.8, bh, 4, Math.max(8, Math.round(bh / (h * 0.035)))));
    }
  } else if (kind === "commercial") {
    const bx = w * 0.08, bw = w * 0.84, bh = h * (w / h > 1.3 ? 0.5 : 0.42), by = ground - bh;
    parts.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${mix("#8fb3c9", accent, 0.1)}"/>`);
    for (let x = bx; x < bx + bw; x += bw / 10) parts.push(`<rect x="${x}" y="${by}" width="${bw / 10 - 3}" height="${bh * 0.62}" fill="${night ? "#2b3d55" : "#a8c6d9"}" opacity="0.9"/>`);
    parts.push(`<rect x="${bx}" y="${by + bh * 0.62}" width="${bw}" height="${h * 0.012}" fill="${accent}"/>`);
    for (let x = bx; x < bx + bw; x += bw / 6) {
      parts.push(`<rect x="${x + 6}" y="${by + bh * 0.66}" width="${bw / 6 - 12}" height="${bh * 0.34}" fill="${night ? "#ffd98a" : "#f6efe0"}" opacity="0.9"/>`);
      parts.push(`<path d="M${x + 4} ${by + bh * 0.66} h${bw / 6 - 8} l-${bw * 0.012} ${h * 0.03} h-${bw / 6 - 8 - bw * 0.024} z" fill="${mix(accent, "#000000", 0.15)}"/>`);
    }
  } else if (kind === "villa") {
    const n = w / h > 1.3 ? 4 : 2;
    for (let i = 0; i < n; i++) {
      const bw = w / (n + 0.8), bx = w * 0.05 + i * (w * 0.9 / n), bh = h * 0.2, by = ground - bh;
      parts.push(`<rect x="${bx}" y="${by}" width="${bw * 0.9}" height="${bh}" fill="${body}"/><rect x="${bx + bw * 0.45}" y="${by - bh * 0.6}" width="${bw * 0.45}" height="${bh * 0.6}" fill="${side}"/>`);
      parts.push(`<rect x="${bx - 4}" y="${by - bh * 0.62}" width="${bw * 0.98}" height="${h * 0.012}" fill="${accent}"/>`);
      parts.push(win(bx, by, bw * 0.9, bh, 3, 2));
    }
  } else {
    for (let r = 0; r < 4; r++) parts.push(`<rect x="0" y="${ground + r * h * 0.09}" width="${w}" height="${h * 0.012}" fill="#d9d3c4" opacity="0.8"/>`);
    for (let x = 0; x < w; x += w / 8) parts.push(`<rect x="${x}" y="${ground}" width="${w * 0.006}" height="${h - ground}" fill="#d9d3c4" opacity="0.7"/>`);
  }
  parts.push(`<rect x="0" y="${ground}" width="${w}" height="${h - ground}" fill="url(#g)" opacity="${kind === "plot" ? 0.75 : 1}"/>`);
  // Trees along the front.
  for (let x = -20; x < w + 20; x += Math.min(w, h) * (0.05 + rand() * 0.04)) {
    const r = Math.min(w, h) * (0.03 + rand() * 0.03), y = ground + r * 0.3;
    parts.push(`<rect x="${x - 3}" y="${y}" width="6" height="${r * 1.2}" fill="#3a2a1a"/><circle cx="${x}" cy="${y}" r="${r}" fill="${mix("#2f6b3a", "#6aa05a", rand())}"/>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${parts.join("")}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer();
}

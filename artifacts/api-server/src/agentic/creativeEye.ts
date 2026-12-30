import sharp from "sharp";
import { z } from "zod";
import { pool } from "@workspace/db";
import { claudeLook } from "./chat/claudeCode.js";
import { extractJson } from "./llm/gateway.js";
import { logger } from "../lib/logger.js";

/**
 * The creative engine's eye and brain (owner, 31 Dec 2026: "creative module has no human eye now"). Claude (the
 * workspace's Claude plan, through Claude Code: pictures inside the message, no tools, no files, no connector) looks at
 *  1. the project photos the engine found: which are this project's real pictures, sharp enough for an ad, and where
 *     the subject is (so the crop keeps it);
 *  2. every finished creative, as a designer: readable text, a good crop, light colours, nothing ugly; a weak one is
 *     drawn again with the fix it names (light look, other side, other photo) and the best go first.
 * Claude only scores and names fixes from a fixed list; the engine draws. When Claude is not available (no plan,
 * limit reached) the engine keeps its own checks, and says so in the notes.
 */

const MAX_SIDE = 640;
async function small(bytes: Buffer, max = MAX_SIDE): Promise<Buffer> {
  return sharp(bytes).rotate().resize(max, max, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
}

async function people(userId: string): Promise<{ actorId: string; email: string }[]> {
  const { rows } = await pool.query<{ id: string; email: string }>(`SELECT id, email FROM users WHERE id = $1`, [userId]);
  return rows.map((r) => ({ actorId: r.id, email: r.email }));
}

function parse<T>(text: string | null, schema: z.ZodType<T>): T | null {
  if (!text) return null;
  try { const r = schema.safeParse(extractJson(text)); return r.success ? r.data : null; } catch { return null; }
}

// ── 1. Photos ──
const PhotoVerdict = z.object({
  photos: z.array(z.object({
    n: z.coerce.number().int(),
    kind: z.string().max(40).optional(),
    project: z.boolean().optional(),
    usable: z.boolean(),
    quality: z.coerce.number().min(0).max(10),
    bright: z.boolean().optional(),
    focusX: z.coerce.number().min(0).max(1).optional(),
    focusY: z.coerce.number().min(0).max(1).optional(),
    reason: z.string().max(300).optional(),
  })),
});
export type PhotoEye = z.infer<typeof PhotoVerdict>["photos"][number];

const PHOTO_SYSTEM = `You are a senior real-estate ad designer checking pictures before they become ad backgrounds.
Judge only what you see. Reply with ONE JSON object and nothing else.`;

export async function eyePhotos(userId: string, project: string, photos: Buffer[]): Promise<PhotoEye[] | null> {
  if (!photos.length) return null;
  const parts: ({ text: string } | { image: Buffer })[] = [];
  for (const [i, b] of photos.entries()) { parts.push({ text: `Photo ${i + 1}:` }, { image: await small(b) }); }
  parts.push({ text: `These ${photos.length} pictures were found for the real-estate project "${project}" (uploads, its website, brochure).
For each photo say:
- kind: exterior / aerial / interior / amenity / lifestyle / floor plan / map / logo / text graphic / people / other
- project: true when it looks like a picture (render or photo) of a real-estate project's building, homes, interiors or amenities (not a plan, map, logo, poster, people portrait, unrelated place)
- usable: true only when it would make a good, professional ad background: sharp (not blurry, not pixelated, not blown up), well lit, no big watermark or text of its own, not cut off badly
- quality: 0-10 as an ad background (10 = magazine quality)
- bright: true when it is a light / day picture, false when dark (night, dusk, deep shade)
- focusX, focusY: where the main subject is (0-1 from the left / top), so a crop keeps it
- reason: a few words
JSON: {"photos":[{"n":1,"kind":"...","project":true,"usable":true,"quality":7,"bright":true,"focusX":0.5,"focusY":0.4,"reason":"..."}]}` });
  const t0 = Date.now();
  const v = parse(await claudeLook(await people(userId), PHOTO_SYSTEM, parts).catch(() => null), PhotoVerdict);
  logger.info({ project, n: photos.length, ok: !!v, ms: Date.now() - t0 }, "creative eye: photos");
  return v ? v.photos.filter((p) => p.n >= 1 && p.n <= photos.length) : null;
}

// ── 2. Finished creatives ──
const FIXES = ["keep", "light", "dark", "other-side", "other-photo"] as const;
const ReviewVerdict = z.object({
  creatives: z.array(z.object({
    id: z.string().max(20),
    score: z.coerce.number().min(0).max(10),
    problems: z.array(z.string().max(200)).max(8).optional(),
    fix: z.enum(FIXES).optional(),
  })),
});
export type CreativeEye = z.infer<typeof ReviewVerdict>["creatives"][number];

const REVIEW_SYSTEM = `You are the art director of a real-estate ad agency approving finished ad creatives before they go to Google Ads.
The team's taste: clean premium look, MOSTLY LIGHT colours (cream / white paper, dark text, thin gold lines); a dark look
only when the photo itself is a night / dusk picture. Never muddy dark overlays, never blurry or pixelated photos, never a
crop that shows only a wall, a ceiling or a corner. Judge only what you see. Reply with ONE JSON object and nothing else.`;

export async function eyeReview(userId: string, project: string, items: { id: string; label: string; bytes: Buffer }[]): Promise<CreativeEye[] | null> {
  if (!items.length) return null;
  const parts: ({ text: string } | { image: Buffer })[] = [];
  for (const it of items) parts.push({ text: `${it.id} (${it.label}):` }, { image: await small(it.bytes, 720) });
  parts.push({ text: `Score each creative of "${project}" 0-10 as you would before approving it (7+ = ready to run).
problems: what is wrong, in a few words each (e.g. "blurry photo", "crop shows only a wall", "title hard to read", "dark muddy colours", "logo hard to see", "text on a busy part").
fix: the ONE change that would help most:
- keep: fine as it is
- light: draw it with the light look (cream / white paper, dark text)
- dark: draw it with the dark look (only for a night / dusk photo where a light band looks pasted on)
- other-side: put the text on the other side of the picture
- other-photo: the photo itself is the problem (blurry, wrong subject, bad crop): use another photo
JSON: {"creatives":[{"id":"${items[0].id}","score":7,"problems":["..."],"fix":"keep"}]}` });
  const t0 = Date.now();
  const v = parse(await claudeLook(await people(userId), REVIEW_SYSTEM, parts).catch(() => null), ReviewVerdict);
  logger.info({ project, n: items.length, ok: !!v, ms: Date.now() - t0 }, "creative eye: review");
  return v ? v.creatives : null;
}

import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { logger } from "../lib/logger.js";
import { sceneKind, type SceneFacts } from "./imageGen.js";
import { STOCK_LIBRARY, type StockEntry } from "./stockLibrary.js";

/**
 * Built-in library of real, free-to-use photos (no key, no paid service): CC0 / public-domain photos from Wikimedia
 * Commons (mostly Unsplash's CC0 photos), checked by eye and kept on our own server (uploads/stock). Used when a
 * project has no photos of its own: before any AI key (owner: keys are the last resort) and before drawing.
 *
 * Only interiors, amenities and lifestyle scenes, never building exteriors or skylines: another building would look
 * like the project (Google / Meta Misrepresentation). Creatives from these say "Representative image".
 * stockLibrary.ts lists each photo's source page and licence; a missing file is downloaded again from its source.
 */
export interface StockPhoto extends StockEntry { bytes: Buffer }

const DIR = path.join(process.env.UPLOAD_DIR ?? path.resolve(process.cwd(), "uploads"), "stock");
const UA = "DigitalRubixAds-CreativeEngine/1.0 (internal ad tool; photo library)";

/** Scenes per kind of project, best first; amenities the brief lists come first. */
const KIND_SCENES: Record<ReturnType<typeof sceneKind>, string[]> = {
  residential: ["living", "bedroom", "kitchen", "pool", "garden", "clubhouse", "gym"],
  villa: ["living", "pool", "garden", "bedroom", "kitchen"],
  plot: ["garden", "pool", "clubhouse"],
  commercial: ["mall", "foodcourt", "cafe", "office", "clubhouse"],
};
const AMENITY: [RegExp, string][] = [
  [/pool/i, "pool"], [/gym|fitness/i, "gym"], [/club|lounge|lobby/i, "clubhouse"], [/garden|park|green|landscap|lawn/i, "garden"],
  [/food ?court|restaurant|dining/i, "foodcourt"], [/cafe|coffee/i, "cafe"], [/office|cowork/i, "office"], [/mall|shop|retail/i, "mall"],
];

async function bytesOf(e: StockEntry): Promise<Buffer | null> {
  const file = path.join(DIR, `${e.id}.jpg`);
  const have = await fs.readFile(file).catch(() => null);
  if (have) return have;
  try {
    const r = await fetch(e.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    await fs.mkdir(DIR, { recursive: true });
    await fs.writeFile(file, b);
    return b;
  } catch (err) {
    logger.warn({ id: e.id, err: (err as Error).message }, "Library photo could not be fetched");
    return null;
  }
}

/** Photos for this project, mixed across its scenes; one project always gets the same set, another project a different one. */
export async function representativePhotos(scene: SceneFacts, want: number): Promise<StockPhoto[]> {
  if (!STOCK_LIBRARY.length || want <= 0) return [];
  const kind = sceneKind(scene.typology);
  // What the project is (typology, e.g. "Retail Shops & Food Court") and what it has (amenities) pick the scenes first.
  const fromAmenities = [scene.typology ?? "", ...(scene.amenities ?? [])].flatMap((a) => AMENITY.filter(([re]) => re.test(a)).map(([, s]) => s));
  const scenes = [...new Set([...fromAmenities, ...KIND_SCENES[kind]])].filter((s) => STOCK_LIBRARY.some((e) => e.scene === s));
  const seed = createHash("sha256").update(scene.project.toLowerCase().trim()).digest();
  const order = (e: StockEntry) => createHash("sha256").update(seed).update(e.id).digest().readUInt32BE(0);
  const lists = scenes.map((s) => STOCK_LIBRARY.filter((e) => e.scene === s).sort((a, b) => order(a) - order(b)));
  const picked: StockEntry[] = [];
  for (let i = 0; picked.length < want * 2 && i < 50; i++) for (const l of lists) if (l[i] && picked.length < want * 2) picked.push(l[i]);
  const out: StockPhoto[] = [];
  for (const e of picked) {
    if (out.length >= want) break;
    const b = await bytesOf(e);
    if (b) out.push({ ...e, bytes: b });
  }
  return out;
}

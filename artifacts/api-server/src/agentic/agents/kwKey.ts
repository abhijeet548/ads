/** Keyword compare keys shared by the validator and the process layer. */

/** "L&T Aravista - Price" → "l t aravista price". */
export const kwKey = (t: unknown) => String(t ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** One word in singular form: "reviews" → "review", "amenities" → "amenity"; "address", "status", "gurugram" unchanged. */
export const singular = (w: string) =>
  w.length > 4 && w.endsWith("ies") ? `${w.slice(0, -3)}y`
  : w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1)
  : w;

/**
 * Same key for a keyword and its plural ("aravista floor plans" = "aravista floor plan"). Google matches plurals as close
 * variants in every match type, so both in one campaign is a duplicate (trainer, 22 Dec 2026).
 */
export const kwSingKey = (t: unknown) => kwKey(t).split(" ").filter(Boolean).map(singular).join(" ");

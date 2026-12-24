import { fetchPublicPage } from "../lib/safeFetch.js";
import type { Brief } from "./types.js";

/** The project's exact spot on the map, for "10 km around the project" (team rule for Discovery). */
export interface ProjectPoint { lat: number; lng: number; source: string; label: string }

const ok = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(Math.abs(lat) < 0.5 && Math.abs(lng) < 0.5);

/** Distance in km between two points. */
export function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Coordinates written in map links / embeds / page data: "28.40,77.06", Google Maps "@lat,lng", "!3dLAT!4dLNG", embed "!2dLNG!3dLAT", "q=lat,lng", schema.org geo. */
export function pointsIn(text: string): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = [];
  const add = (a: string, b: string) => { const lat = Number(a), lng = Number(b); if (ok(lat, lng)) out.push({ lat, lng }); };
  const t = text.replace(/%2C/gi, ",").replace(/&amp;/g, "&");
  for (const m of t.matchAll(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/g)) add(m[1], m[2]);
  for (const m of t.matchAll(/!2d(-?\d{1,3}\.\d{3,})!3d(-?\d{1,2}\.\d{3,})/g)) add(m[2], m[1]);
  for (const m of t.matchAll(/@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/g)) add(m[1], m[2]);
  for (const m of t.matchAll(/[?&](?:q|ll|center|destination|query|daddr|sll)=(-?\d{1,2}\.\d{3,}),\s*(-?\d{1,3}\.\d{3,})/g)) add(m[1], m[2]);
  for (const m of t.matchAll(/"latitude"\s*:\s*"?(-?\d{1,2}\.\d{3,})"?\s*,\s*"longitude"\s*:\s*"?(-?\d{1,3}\.\d{3,})/g)) add(m[1], m[2]);
  for (const m of t.matchAll(/data-lat(?:itude)?=["'](-?\d{1,2}\.\d{3,})["'][^>]*data-(?:lng|lon|longitude)=["'](-?\d{1,3}\.\d{3,})/g)) add(m[1], m[2]);
  return out;
}

/** "28.4011, 77.0664" or a Google Maps link (short links are opened to read the place). */
async function fromUserValue(v: string): Promise<{ lat: number; lng: number } | null> {
  const direct = v.match(/^\s*(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\s*$/);
  if (direct && ok(Number(direct[1]), Number(direct[2]))) return { lat: Number(direct[1]), lng: Number(direct[2]) };
  const inLink = pointsIn(v)[0];
  if (inLink) return inLink;
  if (/^https?:\/\//i.test(v.trim())) {
    try { const p = await fetchPublicPage(v.trim(), 2000, true); return pointsIn(`${p.url} ${p.html ?? ""}`)[0] ?? null; } catch { return null; }
  }
  return null;
}

let lastOsm = 0;
/** OpenStreetMap search (free; one request a second, as its rules ask). */
async function osm(q: string): Promise<{ lat: number; lng: number; name: string; display: string; type: string }[]> {
  const wait = lastOsm + 1100 - Date.now(); if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastOsm = Date.now();
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
      { headers: { "User-Agent": "DigitalRubixAds/1.0 (campaign builder)", "Accept-Language": "en" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return [];
    const j = (await r.json()) as { lat: string; lon: string; name?: string; display_name?: string; type?: string }[];
    return j.map((x) => ({ lat: Number(x.lat), lng: Number(x.lon), name: x.name ?? "", display: x.display_name ?? "", type: x.type ?? "" })).filter((x) => ok(x.lat, x.lng));
  } catch { return []; }
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3 && !/^(the|and|by|phase|tower|towers|sector)$/.test(w));

/**
 * Where the project is, most exact first: the user's map link / coordinates (brief.projectLocation), a map on the
 * landing page or official site, then the project's own name on OpenStreetMap (only when it lies within 15 km of its
 * area). Null = not found: the radius then goes around the area's address (Google finds the spot).
 */
export async function findProjectPoint(brief: Brief, pages: string[]): Promise<ProjectPoint | null> {
  const project = (brief.projectName ?? brief.product ?? "").trim();
  const area = (brief.sublocation ?? "").trim();
  const city = area.split(",").map((x) => x.trim()).filter(Boolean).pop() ?? (brief.locations ?? []).find((x) => !/^\d{6}$/.test(x.trim())) ?? "";
  const label = [project, area].filter(Boolean).join(", ");

  const given = (brief as { projectLocation?: string }).projectLocation;
  if (given) { const p = await fromUserValue(given); if (p) return { ...p, source: "your map link / location", label }; }

  // The area's own spot (to check what we find is really near the project's area).
  const areaHits = area ? await osm(`${area}${city && !area.toLowerCase().includes(city.toLowerCase()) ? `, ${city}` : ""}`) : [];
  const ref = areaHits[0] ?? (city ? (await osm(city))[0] : undefined);
  const near = (p: { lat: number; lng: number }, maxKm: number) => !ref || km(p, ref) <= maxKm;

  const mapNames: string[] = [];
  for (const u of pages) {
    try {
      const p = await fetchPublicPage(u, 500, true);
      // A map searched by name ("maps?q=L&T Aravista Sector 86 Gurugram"): the name is looked up below.
      for (const m of (p.html ?? "").matchAll(/maps\.google\.[a-z.]+\/maps\?[^"'\s>]*?\bq=([^&"'\s>]+)/gi)) {
        try { const q = decodeURIComponent(m[1].replace(/\+/g, " ")).trim(); if (q && !/^-?\d/.test(q)) mapNames.push(q); } catch { /* bad link */ }
      }
      const pts = pointsIn(p.html ?? "").filter((x) => near(x, 25));
      if (pts.length) {
        // Several maps on one page (office + site): the one closest to the project's area.
        const best = ref ? pts.sort((a, b) => km(a, ref) - km(b, ref))[0] : pts[0];
        return { ...best, source: `the map on ${new URL(p.url).hostname}`, label };
      }
    } catch { /* page not readable: next source */ }
  }

  for (const q of [...new Set(mapNames)].slice(0, 2)) {
    const hit = (await osm(q)).find((h) => near(h, 15) && words(project).every((w) => words(`${h.name} ${h.display}`).includes(w)));
    if (hit) return { lat: hit.lat, lng: hit.lng, source: `the place named on the site's map ("${q.slice(0, 60)}")`, label };
  }
  if (project) {
    const want = words(project);
    const builder = (brief.builderName ?? "").trim();
    for (const q of [`${project}, ${city}`, builder && !project.toLowerCase().includes(builder.toLowerCase()) ? `${builder} ${project}, ${city}` : ""].filter(Boolean)) {
      const hit = (await osm(q)).find((h) => want.length && want.every((w) => words(`${h.name} ${h.display}`).includes(w)) && near(h, 15));
      if (hit) return { lat: hit.lat, lng: hit.lng, source: "OpenStreetMap (the project's own name)", label };
    }
  }
  return null;
}

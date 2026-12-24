import { fetchPublicPage } from "../lib/safeFetch.js";
import type { Brief } from "./types.js";

/**
 * Demand Gen audience websites (team, 24 Dec 2026): 25-30 pages that are about THIS project — property portals'
 * project pages, SEO / blog pages, other sellers' sponsored listing pages, the builder's project page.
 * Every URL is opened; only pages that name the project are kept (a portal that refuses robots is kept when its link
 * itself names the project). Duplicates and unrelated pages are dropped, with the reason, for the reviewer.
 */
export const AUDIENCE_URLS_MIN = 25;
export const AUDIENCE_URLS_MAX = 30;

const key = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
const GENERIC = new Set(["the", "and", "by", "at", "of", "in", "phase", "tower", "towers", "residences", "residency", "homes", "apartments", "project", "new", "sector", "city"]);

/** The words that identify the project ("Trump Towers Hyderabad" → trump; "The Icon" → icon). */
export function projectWords(brief: Brief): string[] {
  const name = norm(brief.projectName ?? brief.product ?? "");
  const all = name.split(" ").filter((w) => w.length >= 3);
  const special = all.filter((w) => !GENERIC.has(w));
  return (special.length ? special : all).slice(0, 3);
}

/** True when the text names the project: every identifying word (or the joined form, e.g. "trumptowers"). */
function names(text: string, words: string[], joined: string): boolean {
  const t = norm(text);
  return words.every((w) => t.includes(w)) || (joined.length >= 6 && t.replace(/ /g, "").includes(joined));
}

export async function verifyAudienceUrls(brief: Brief, candidates: string[], opts: { timeoutMs?: number; parallel?: number } = {}): Promise<{ kept: string[]; dropped: string[] }> {
  const words = projectWords(brief);
  const joined = norm(brief.projectName ?? "").replace(/ /g, "");
  const seen = new Set<string>(); const list: string[] = [];
  for (const raw of candidates) {
    const u = raw.trim();
    if (!/^https?:\/\/[^\s/]+\.[^\s]+/i.test(u) || u.length > 200) continue;
    const k = key(u); if (seen.has(k)) continue; seen.add(k); list.push(u);
  }
  if (!words.length) return { kept: list.slice(0, AUDIENCE_URLS_MAX), dropped: [] };
  const kept: string[] = []; const dropped: string[] = [];
  const check = async (u: string) => {
    const inLink = names(decodeURIComponent(u).replace(/[-_/.]+/g, " "), words, joined);
    try {
      const p = await Promise.race([fetchPublicPage(u, 15000), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), opts.timeoutMs ?? 9000))]);
      if (names(`${p.title} ${p.text}`, words, joined)) kept.push(u);
      else dropped.push(`${u} (does not mention ${brief.projectName})`);
    } catch (e) {
      // A page that does not exist is always dropped; portals that refuse robots (403, 429, timeout) are kept when
      // their link itself names the project.
      const msg = (e as Error).message;
      if (inLink && !/\b(404|410)\b|not found|ENOTFOUND|not a public website/i.test(msg)) kept.push(u);
      else dropped.push(`${u} (${msg.slice(0, 60)})`);
    }
  };
  const n = Math.max(1, opts.parallel ?? 6);
  for (let i = 0; i < list.length && kept.length < AUDIENCE_URLS_MAX; i += n) await Promise.all(list.slice(i, i + n).map(check));
  // Keep the order they were given in (the user's / chat's first), at most 30.
  const order = new Map(list.map((u, i) => [u, i]));
  return { kept: kept.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0)).slice(0, AUDIENCE_URLS_MAX), dropped };
}

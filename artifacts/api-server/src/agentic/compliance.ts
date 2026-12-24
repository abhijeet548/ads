import sharp from "sharp";
import jsQR from "jsqr";
import { fetchPublicPage } from "../lib/safeFetch.js";

/**
 * Real-estate ad compliance on the creatives (team, 24 Dec 2026):
 * - Maharashtra: the MahaRERA registration number AND the project's MahaRERA QR code on every ad (MahaRERA order);
 * - UAE: the permit number (Dubai: DLD / Trakheesi advertising permit; Abu Dhabi: ADREC) AND its QR code on every ad.
 * Both are taken from the landing page when it shows them (the QR is only used after it is read and found to point at
 * the regulator); otherwise the build asks for them. Elsewhere in India the RERA number is printed when known.
 */
export type ComplianceRegion = "maharashtra" | "uae";

const MAHA = /\b(maharashtra|mumbai|navi mumbai|thane|pune|pimpri|chinchwad|nagpur|nashik|nasik|aurangabad|sambhajinagar|kalyan|dombivli|panvel|vasai|virar|mira road|mira bhayandar|bhiwandi|kolhapur|solapur|lonavala|alibaug|alibag|khopoli|karjat|palghar|ulwe|kharghar|powai|andheri|borivali|goregaon|malad|kandivali|worli|bandra|chembur|ghatkopar|mulund|wakad|hinjewadi|baner|kharadi|hadapsar|wagholi|balewadi|hadapsar|bavdhan|dahisar|santacruz|juhu|lower parel|prabhadevi|dadar|sion|wadala|bhandup|vikhroli|kanjurmarg|ambernath|badlapur|ulhasnagar|neral|talegaon|chakan|moshi|ravet|tathawade|undri|kondhwa|nibm|viman nagar|kalyani nagar|koregaon park|aundh|pashan|sus|mahalunge|punawale)\b/i;
const UAE = /\b(uae|u\.a\.e|united arab emirates|dubai|abu dhabi|sharjah|ajman|ras al khaimah|umm al quwain|fujairah|al ain|jumeirah|jvc|jlt|business bay|downtown dubai|dubai marina|palm jumeirah|dubai hills|meydan|yas island|saadiyat|al reem|emaar|damac|sobha hartland)\b/i;
// MahaRERA project numbers: P51800012345 (old), PR11800026012, PM1180002502690 (new). Agents: A51800017775.
const MAHA_RERA_NO = /\b(P[RM]?\d{10,14})\b/;
const MAHA_AGENT_NO = /\b(A5\d{10})\b/;

export function complianceRegion(x: { city?: string | null; sublocation?: string | null; locations?: string[] | null; landingPageUrl?: string | null; reraNumber?: string | null; market?: string | null; project?: string | null }): ComplianceRegion | null {
  const text = [x.city, x.sublocation, ...(x.locations ?? []), x.project].filter(Boolean).join(" · ");
  let host = ""; try { host = x.landingPageUrl ? new URL(x.landingPageUrl).hostname : ""; } catch { /* not a link */ }
  if (UAE.test(text) || /\.ae$/i.test(host) || /^(uae|dubai)$/i.test(x.market ?? "")) return "uae";
  if (MAHA.test(text) || /maharera/i.test(x.reraNumber ?? "") || /^P[RM5]\d{10,14}$/i.test((x.reraNumber ?? "").replace(/\s/g, ""))) return "maharashtra";
  return null;
}

export const REGULATOR = {
  maharashtra: { name: "MahaRERA", website: "maharera.maharashtra.gov.in", number: "MahaRERA No." },
  uae: { name: "DLD / RERA", website: "dubailand.gov.ae", number: "Permit No." },
} as const;

/** A QR that belongs to the regulator: its link names MahaRERA / DLD / Trakheesi / RERA / ADREC. */
const REG_QR = /maharera|mahaonline|dubailand|dld\.gov|trakheesi|rera|adrec|\bdari\b|madhmoun|gov\.ae/i;

export interface QrFound { bytes: Buffer; text: string; from: string }

/** Reads a QR code in a picture (several sizes, so small and big codes both read). */
export async function readQr(bytes: Buffer): Promise<string | null> {
  for (const size of [800, 500, 1200]) {
    const { data, info } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).resize(size, size, { fit: "inside", withoutEnlargement: size > 800 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const r = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height);
    if (r?.data) return r.data;
  }
  return null;
}

/** Just the QR code, cut out with its white margin (a picture may hold more than the code). */
async function cropQr(bytes: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(bytes).rotate().flatten({ background: "#ffffff" }).resize(900, 900, { fit: "inside", withoutEnlargement: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const r = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height);
  const base = sharp(bytes).rotate().flatten({ background: "#ffffff" }).resize(900, 900, { fit: "inside", withoutEnlargement: true });
  if (!r) return base.png().toBuffer();
  const xs = [r.location.topLeftCorner.x, r.location.topRightCorner.x, r.location.bottomLeftCorner.x, r.location.bottomRightCorner.x];
  const ys = [r.location.topLeftCorner.y, r.location.topRightCorner.y, r.location.bottomLeftCorner.y, r.location.bottomRightCorner.y];
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const q = Math.max(x1 - x0, y1 - y0) * 0.12; // quiet zone
  const left = Math.max(0, Math.floor(x0 - q)), top = Math.max(0, Math.floor(y0 - q));
  const width = Math.min(info.width - left, Math.ceil(x1 - x0 + 2 * q)), height = Math.min(info.height - top, Math.ceil(y1 - y0 + 2 * q));
  return sharp(await base.png().toBuffer()).extract({ left, top, width, height }).png().toBuffer();
}

/** A QR the user gave (upload / link): used when it reads as a QR code at all (the user knows it is the right one). */
export async function userQr(bytes: Buffer, from: string): Promise<QrFound | null> {
  const text = await readQr(bytes).catch(() => null);
  return text ? { bytes: await cropQr(bytes), text, from } : null;
}

export interface ComplianceFound { reraNumber?: string; reraWebsite?: string; qr?: QrFound; checked: string[];
  /** Maharashtra: the channel partner's (agent's) MahaRERA number shown on the page, printed too. */
  agentNumber?: string }

/**
 * Looks on the project's pages for the registration / permit number and the regulator's QR code.
 * `get` downloads a picture (the creative engine's, so uploads are read from disk).
 */
export async function findCompliance(pages: string[], region: ComplianceRegion, get: (u: string) => Promise<Buffer | null>): Promise<ComplianceFound> {
  const out: ComplianceFound = { checked: [] };
  for (const u of [...new Set(pages)].slice(0, 4)) {
    const p = await fetchPublicPage(u, 60_000, true).catch(() => null);
    if (!p) continue;
    out.checked.push(p.url);
    const text = `${p.text} ${(p.html ?? "").replace(/<[^>]+>/g, " ")}`;
    if (!out.reraNumber) {
      if (region === "maharashtra") {
        const html = p.html ?? "";
        const named = /project_?rera_?(?:no|number)?["']?\s*[:=]\s*["']?(P[RM]?\d{10,14})/i.exec(html)?.[1];
        const near = /maha\s*-?\s*rera[^A-Z0-9]{0,40}(?:no\.?|number|reg(?:istration)?\.?(?:\s*no\.?)?)?[^A-Z0-9]{0,15}(P[RM]?\d{10,14})/i.exec(text) ?? /\bRERA[^A-Z0-9]{0,40}(P[RM]?\d{10,14})/i.exec(text);
        const any = named ?? near?.[1] ?? MAHA_RERA_NO.exec(text)?.[1];
        if (any) out.reraNumber = any.toUpperCase();
        if (!out.agentNumber) out.agentNumber = (/(?:channel_?partner|agent)_?rera_?(?:no|number)?["']?\s*[:=]\s*["']?(A5\d{10})/i.exec(html)?.[1] ?? MAHA_AGENT_NO.exec(text)?.[1])?.toUpperCase();
      } else {
        const m = /(?:trakheesi|dld|permit|rera|adrec|madhmoun)[^0-9]{0,40}(?:no\.?|number|#)?[^0-9]{0,10}(\d{5,14})/i.exec(text);
        if (m) out.reraNumber = m[1];
      }
    }
    if (!out.reraWebsite) {
      const w = region === "maharashtra" ? /maharera\.maharashtra\.gov\.in|maharera\.mahaonline\.gov\.in/i.exec(text) : /dubailand\.gov\.ae|adrec\.gov\.ae/i.exec(text);
      if (w) out.reraWebsite = w[0].toLowerCase();
    }
    if (!out.qr && p.html) {
      // Pictures that say they are a QR / RERA code first, then other small pictures on the page.
      const imgs: { url: string; hint: boolean }[] = [];
      for (const m of p.html.matchAll(/<img\b[^>]*>/gi)) {
        const tag = m[0];
        const src = /\b(?:data-src|data-lazy-src|src)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
        if (!src || src.startsWith("data:")) continue;
        let abs: string; try { abs = new URL(src, p.url).href; } catch { continue; }
        imgs.push({ url: abs, hint: /qr|rera|maharera|permit|trakheesi|dld|scan/i.test(tag) });
      }
      const order = [...imgs.filter((i) => i.hint), ...imgs.filter((i) => !i.hint)].slice(0, 30);
      for (const i of order) {
        const b = await get(i.url).catch(() => null);
        if (!b) continue;
        const t = await readQr(b).catch(() => null);
        if (!t) continue;
        // Only the regulator's code counts (not a WhatsApp / brochure QR), unless the picture itself says RERA / QR.
        if (REG_QR.test(t) || (i.hint && /rera|maharera|permit|trakheesi|dld/i.test(i.url))) { out.qr = { bytes: await cropQr(b), text: t, from: i.url }; break; }
      }
    }
    if (out.reraNumber && out.qr) break;
  }
  if (!out.reraWebsite) out.reraWebsite = REGULATOR[region].website;
  return out;
}

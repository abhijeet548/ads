import { lookup } from "node:dns/promises";
import net from "node:net";

/** Blocks loopback, private, link-local, CGNAT, metadata and other non-public addresses (SSRF guard). */
export function isPublicIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return false;
  if (v.startsWith("::ffff:")) return isPublicIp(v.slice(7));
  if (/^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v)) return false;
  return true;
}

/** Fetches public bytes (any type) with the same SSRF guard: max 3 redirects, each hop checked, 10 s, maxBytes. */
export async function fetchPublicBytes(raw: string, maxBytes = 5_000_000): Promise<{ url: string; type: string; bytes: Buffer; truncated: boolean }> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error("Only http(s) links can be read");
    if (url.port && !["80", "443"].includes(url.port)) throw new Error("Only standard web ports can be read");
    const addrs = await lookup(url.hostname, { all: true });
    if (!addrs.length || addrs.some((a) => !isPublicIp(a.address))) throw new Error("That address is not a public website");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; DigitalRubixBot/1.0)" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { url = new URL(res.headers.get("location")!, url); continue; }
    if (!res.ok) throw new Error(`The link answered ${res.status}`);
    const reader = res.body?.getReader(); let size = 0; let truncated = false; const chunks: Uint8Array[] = [];
    while (reader) { const { done, value } = await reader.read(); if (done) break; size += value.length; chunks.push(value); if (size > maxBytes) { truncated = true; await reader.cancel(); break; } }
    return { url: url.toString(), type: res.headers.get("content-type") ?? "", bytes: Buffer.concat(chunks), truncated };
  }
  throw new Error("Too many redirects");
}

/** Fetches a public web page as plain text (max 3 redirects, each hop checked, 10 s, 2 MB). withHtml also returns the raw HTML. */
export async function fetchPublicPage(raw: string, maxChars = 30_000, withHtml = false): Promise<{ url: string; title: string; text: string; html?: string }> {
  let url = new URL(raw);
  for (let hop = 0; hop < 4; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error("Only http(s) links can be read");
    if (url.port && !["80", "443"].includes(url.port)) throw new Error("Only standard web ports can be read");
    const addrs = await lookup(url.hostname, { all: true });
    if (!addrs.length || addrs.some((a) => !isPublicIp(a.address))) throw new Error("That address is not a public website");
    const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; DigitalRubixBot/1.0)", Accept: "text/html,text/plain;q=0.9,*/*;q=0.5" } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) { url = new URL(res.headers.get("location")!, url); continue; }
    if (!res.ok) throw new Error(`The page answered ${res.status}`);
    const type = res.headers.get("content-type") ?? "";
    if (!/text\/|html|xml|json/.test(type)) throw new Error(`Not a web page (${type || "unknown type"})`);
    const reader = res.body?.getReader(); let size = 0; const chunks: Uint8Array[] = [];
    while (reader) { const { done, value } = await reader.read(); if (done) break; size += value.length; chunks.push(value); if (size > 2_000_000) { await reader.cancel(); break; } }
    const html = Buffer.concat(chunks).toString("utf8");
    const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").replace(/\s+/g, " ").trim();
    const text = html
      .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
    return { url: url.toString(), title, text: text.slice(0, maxChars), ...(withHtml ? { html } : {}) };
  }
  throw new Error("Too many redirects");
}

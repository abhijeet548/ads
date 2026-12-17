/**
 * Tiny, safe template language for playbook build steps. No eval.
 *
 *   "{{spec.campaign.name}}"                 → value at path (type preserved if whole string)
 *   "Ad group {{item.name}}"                 → string interpolation
 *   "{{entities.adGroupIds[$index]}}"        → bracket index from scope ($index = loop index)
 *   "{{entities.imageHashes[item.imageIndex]}}" → bracket index resolved from another path
 *
 * Missing values resolve to `undefined`; object keys whose value is undefined are dropped,
 * so optional tool arguments simply disappear.
 */

export type Scope = Record<string, unknown>;

function tokenize(path: string): string[] {
  const tokens: string[] = [];
  let buf = "";
  for (let i = 0; i < path.length; i++) {
    const ch = path[i];
    if (ch === ".") { if (buf) tokens.push(buf); buf = ""; continue; }
    if (ch === "[") {
      if (buf) tokens.push(buf);
      buf = "";
      const close = path.indexOf("]", i);
      if (close === -1) throw new Error(`Unclosed [ in path "${path}"`);
      tokens.push(`[${path.slice(i + 1, close)}]`);
      i = close;
      continue;
    }
    buf += ch;
  }
  if (buf) tokens.push(buf);
  return tokens;
}

export function getPath(scope: Scope, path: string): unknown {
  let cur: unknown = scope;
  for (const raw of tokenize(path.trim())) {
    let key: string | number = raw;
    if (raw.startsWith("[")) {
      const inner = raw.slice(1, -1).trim();
      const v = /^\d+$/.test(inner) ? Number(inner) : getPath(scope, inner);
      if (v === undefined || v === null) return undefined;
      key = v as string | number;
    }
    if (cur === null || cur === undefined) return undefined;
    cur = (cur as Record<string | number, unknown>)[key];
  }
  return cur;
}

const WHOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;
const PART = /\{\{\s*([^{}]+?)\s*\}\}/g;

export function resolve(value: unknown, scope: Scope): unknown {
  if (typeof value === "string") {
    const whole = value.match(WHOLE);
    if (whole) return getPath(scope, whole[1]);
    return value.replace(PART, (_, p: string) => {
      const v = getPath(scope, p);
      return v === undefined || v === null ? "" : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, scope)).filter((v) => v !== undefined);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const r = resolve(v, scope);
      if (r !== undefined) out[k] = r;
    }
    return out;
  }
  return value;
}

export function isTruthy(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0;
  return Boolean(v);
}

import { createHash } from "crypto";
import { callTool } from "./toolBridge.js";
import type { Entities } from "./types.js";

/**
 * Reads the live state of a campaign from the ad platform (structure + status + budget, no metrics)
 * so the engine always knows what is really in the account — including edits made directly in
 * Google Ads or Meta Ads Manager (drift).
 */

const METRIC_KEYS = new Set(["insights", "spendUsd", "spend_usd", "impressions", "clicks", "cost", "costMicros", "cost_micros", "spend", "ctr", "cpc",
  "conversions", "metrics", "actions", "reach", "frequency"]);

function strip(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) if (!METRIC_KEYS.has(k)) out[k] = strip(x);
    return out;
  }
  return v;
}

export interface Snapshot { hash: string; takenAt: string; state: Record<string, unknown>; knownIds: string[] }

function collectIds(v: unknown, out: Set<string>) {
  if (Array.isArray(v)) v.forEach((x) => collectIds(x, out));
  else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if ((k === "id" || k.endsWith("_id") || k.endsWith("Id")) && (typeof x === "string" || typeof x === "number")) out.add(String(x));
      collectIds(x, out);
    }
  }
}

export function campaignIdOf(entities: Entities): string | null {
  const e = entities as Record<string, any>;
  return (e.campaignId ?? e.leadResult?.campaign_id ?? null) ? String(e.campaignId ?? e.leadResult?.campaign_id) : null;
}

export async function takeSnapshot(userId: string, platform: string, adAccountId: string | null, entities: Entities): Promise<Snapshot | null> {
  const campaignId = campaignIdOf(entities);
  if (!campaignId) return null;
  const ctx = { userId, allowGoLive: false };
  const state: Record<string, unknown> = {};

  if (platform === "google_ads") {
    const list = await callTool(ctx, "google_list_campaigns", { customerId: adAccountId ?? undefined, limit: 2000 });
    const camp = Array.isArray(list.json) ? (list.json as any[]).find((c) => String(c.id) === campaignId) : null;
    if (!list.ok) throw new Error(`Sync failed: ${list.text.slice(0, 300)}`);
    state.campaign = camp ?? { missing: true };
    const st = await callTool(ctx, "google_get_campaign_structure", { customerId: adAccountId ?? undefined, campaignId });
    if (st.ok) state.structure = st.json;
  } else {
    if (!adAccountId) return null;
    const list = await callTool(ctx, "meta_list_campaigns", { accountId: adAccountId, limit: 500 });
    if (!list.ok) throw new Error(`Sync failed: ${list.text.slice(0, 300)}`);
    state.campaign = (Array.isArray(list.json) ? (list.json as any[]).find((c) => String(c.id) === campaignId) : null) ?? { missing: true };
    const sets = await callTool(ctx, "meta_list_ad_sets", { accountId: adAccountId, campaignId });
    if (sets.ok) state.adSets = sets.json;
    const ads = await callTool(ctx, "meta_list_ads", { accountId: adAccountId, campaignId });
    if (ads.ok) state.ads = (ads.json as any)?.ads ?? ads.json;
  }

  const clean = strip(state) as Record<string, unknown>;
  const ids = new Set<string>();
  collectIds(clean, ids);
  return {
    hash: createHash("sha256").update(JSON.stringify(clean)).digest("hex"),
    takenAt: new Date().toISOString(),
    state: clean,
    knownIds: [...ids],
  };
}

/** Human-readable list of what differs between two snapshots (top-level fields + counts). */
export function diffSnapshots(prev: Snapshot, next: Snapshot): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, path: string, depth: number) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (depth > 4 || typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
      out.push(`${path || "(root)"}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`);
      return;
    }
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) {
      out.push(`${path}: ${a.length} → ${b.length} items`);
      return;
    }
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) walk((a as any)[k], (b as any)[k], path ? `${path}.${k}` : k, depth + 1);
  };
  walk(prev.state, next.state, "", 0);
  return out.slice(0, 50);
}

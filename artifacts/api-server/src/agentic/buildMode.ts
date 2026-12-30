import { db, platformSettings } from "@workspace/db";
import { eq } from "drizzle-orm";

/**
 * How the Campaign Factory works through campaigns (owner, 31 Dec 2026), one setting for the whole panel:
 *  - queue: one campaign at a time across every team member's panel; the next starts when the one before is ready for
 *    review (or failed / waits for an answer from a person).
 *  - parallel: several campaigns side by side (each person's Claude plan takes up to `perPlan` at once; API keys and
 *    ad accounts keep their own limits).
 * keyOrder: how the saved API keys (Campaigns → Settings → AI keys) are used: "priority" = first key until it is busy,
 * then the next; "round_robin" = each AI step on the next key in turn, so the load is spread over all of them.
 * Claude plan tokens are never rotated: each person's own plan works only on that person's campaigns.
 */
export interface BuildMode { mode: "queue" | "parallel"; perPlan: number; keyOrder: "priority" | "round_robin" }
export const BUILD_MODE_KEY = "factory.build_mode";
const DEFAULT: BuildMode = { mode: "parallel", perPlan: Math.max(1, Number(process.env.AGENTIC_AUTO_BRAIN_PARALLEL ?? 3)), keyOrder: "priority" };

let cache: { at: number; v: BuildMode } | null = null;

export function cleanBuildMode(x: unknown): BuildMode {
  const o = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  return {
    mode: o.mode === "queue" ? "queue" : "parallel",
    perPlan: Math.max(1, Math.min(10, Math.round(Number(o.perPlan) || DEFAULT.perPlan))),
    keyOrder: o.keyOrder === "round_robin" ? "round_robin" : "priority",
  };
}

export async function getBuildMode(): Promise<BuildMode> {
  if (cache && Date.now() - cache.at < 15_000) return cache.v;
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, BUILD_MODE_KEY)).limit(1).catch(() => [] as never[]);
  let v = DEFAULT;
  if (row?.value) { try { v = cleanBuildMode(JSON.parse(row.value)); } catch { /* default */ } }
  cache = { at: Date.now(), v };
  return v;
}

export async function setBuildMode(x: unknown): Promise<BuildMode> {
  const v = cleanBuildMode(x);
  await db.insert(platformSettings).values({ key: BUILD_MODE_KEY, value: JSON.stringify(v) })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: JSON.stringify(v), updatedAt: new Date() } });
  cache = { at: Date.now(), v };
  return v;
}

/** Round robin: a rotating start per pool, so each call begins at the next key. */
const turn = new Map<string, number>();
export function rotate<T>(pool: string, list: T[]): T[] {
  if (list.length < 2) return list;
  const n = (turn.get(pool) ?? 0) % list.length;
  turn.set(pool, n + 1);
  return [...list.slice(n), ...list.slice(0, n)];
}

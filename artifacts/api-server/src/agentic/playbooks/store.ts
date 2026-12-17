import { db, agentPlaybooks, type AgentPlaybook } from "@workspace/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { DEFAULT_PLAYBOOKS } from "./defaults.js";
import { isSpecKind } from "../agents/specs.js";
import type { PlaybookDefinition } from "../types.js";
import { logger } from "../../lib/logger.js";

/**
 * Insert system playbooks that don't exist yet, and add a new system version when the code
 * default changed. Never touches trainer (user-owned) versions.
 */
export async function seedDefaultPlaybooks(): Promise<void> {
  for (const p of DEFAULT_PLAYBOOKS) {
    const [latest] = await db.select().from(agentPlaybooks)
      .where(and(eq(agentPlaybooks.key, p.key), isNull(agentPlaybooks.ownerUserId)))
      .orderBy(desc(agentPlaybooks.version)).limit(1);
    if (latest && JSON.stringify(latest.definition) === JSON.stringify(p.definition)) continue;
    await db.insert(agentPlaybooks).values({
      key: p.key, version: (latest?.version ?? 0) + 1, ownerUserId: null, platform: p.platform,
      campaignType: p.campaignType, name: p.name, definition: p.definition,
    });
    logger.info({ key: p.key, version: (latest?.version ?? 0) + 1 }, latest ? "Updated default playbook" : "Seeded default playbook");
  }
}

/** Latest active version: the user's own (trainer) copy first, else the system default. */
export async function getActivePlaybook(userId: string, key: string): Promise<AgentPlaybook | null> {
  const [own] = await db.select().from(agentPlaybooks)
    .where(and(eq(agentPlaybooks.key, key), eq(agentPlaybooks.ownerUserId, userId), eq(agentPlaybooks.isActive, true)))
    .orderBy(desc(agentPlaybooks.version)).limit(1);
  if (own) return own;
  const [sys] = await db.select().from(agentPlaybooks)
    .where(and(eq(agentPlaybooks.key, key), isNull(agentPlaybooks.ownerUserId), eq(agentPlaybooks.isActive, true)))
    .orderBy(desc(agentPlaybooks.version)).limit(1);
  return sys ?? null;
}

export async function getPlaybookById(id: number): Promise<AgentPlaybook | null> {
  const [row] = await db.select().from(agentPlaybooks).where(eq(agentPlaybooks.id, id)).limit(1);
  return row ?? null;
}

/** Map a brief's campaignType (key like "google_search" or alias like "search") to a playbook key. */
export function resolvePlaybookKey(campaignType: string): string | null {
  const t = campaignType.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const direct = DEFAULT_PLAYBOOKS.find((p) => p.key === t);
  if (direct) return direct.key;
  const aliases: Record<string, string> = {
    search: "google_search", google_search_ads: "google_search", pmax: "google_pmax", performance_max: "google_pmax",
    google_performance_max: "google_pmax", display: "google_display", demand_gen: "google_demandgen", demandgen: "google_demandgen",
    youtube: "google_video", video: "google_video", shopping: "google_shopping", app: "google_app", google_app_campaign: "google_app",
    leads: "meta_leads", lead: "meta_leads", meta_lead: "meta_leads", traffic: "meta_traffic", sales: "meta_sales",
    conversions: "meta_sales", meta_conversions: "meta_sales", awareness: "meta_awareness", reach: "meta_awareness",
    engagement: "meta_engagement", app_promotion: "meta_app", meta_app_promotion: "meta_app",
  };
  return aliases[t] ?? null;
}

/** Basic structural checks so a trainer can't save a playbook that will break every run. */
export function checkPlaybookDefinition(def: PlaybookDefinition): string[] {
  const errs: string[] = [];
  if (!def || typeof def !== "object") return ["definition must be an object"];
  if (!isSpecKind(def.specKind)) errs.push(`unknown specKind "${def.specKind}"`);
  if (!Array.isArray(def.rules)) errs.push("rules must be an array of strings");
  if (!Array.isArray(def.buildSteps) || def.buildSteps.length === 0) errs.push("buildSteps must be a non-empty array");
  if (!Array.isArray(def.goLiveSteps)) errs.push("goLiveSteps must be an array");
  const ids = new Set<string>();
  for (const s of [...(def.buildSteps ?? []), ...(def.goLiveSteps ?? [])]) {
    if (!s.id || !s.tool) errs.push("every step needs id and tool");
    if (ids.has(s.id)) errs.push(`duplicate step id "${s.id}"`);
    ids.add(s.id);
  }
  return errs;
}

export async function savePlaybookVersion(userId: string, key: string, definition: PlaybookDefinition, name?: string) {
  const base = await getActivePlaybook(userId, key);
  if (!base) throw new Error(`Unknown playbook "${key}"`);
  const [latestOwn] = await db.select({ version: agentPlaybooks.version }).from(agentPlaybooks)
    .where(and(eq(agentPlaybooks.key, key), eq(agentPlaybooks.ownerUserId, userId)))
    .orderBy(desc(agentPlaybooks.version)).limit(1);
  const [row] = await db.insert(agentPlaybooks).values({
    key, version: (latestOwn?.version ?? 0) + 1, ownerUserId: userId, platform: base.platform,
    campaignType: base.campaignType, name: name ?? base.name, definition,
  }).returning();
  return row;
}

import { db, pool, knowledgeItems, platformSettings } from "@workspace/db";
import { and, eq, inArray, isNull, or, desc } from "drizzle-orm";
import { SEED_KNOWLEDGE } from "./seed.js";
import { logger } from "../../lib/logger.js";

export async function seedKnowledge(): Promise<void> {
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM knowledge_items WHERE source <> 'learner'`);
  if (rows[0].n > 0) return;
  await db.insert(knowledgeItems).values(SEED_KNOWLEDGE.map((k) => ({
    ...k, data: (k.data ?? null) as never, status: "approved", decidedBy: "system", decidedAt: new Date(),
  })));
  logger.info({ n: SEED_KNOWLEDGE.length }, "Seeded knowledge datasets");
}

/** Approved knowledge relevant to a run, formatted for prompts (bounded size). */
export async function knowledgeFor(userId: string, platform: string, vertical?: string, maxChars = 6000): Promise<string> {
  const scopes = ["all", platform];
  if (vertical) scopes.push(`vertical:${vertical.toLowerCase().replace(/[\s-]/g, "_")}`);
  const rows = await db.select().from(knowledgeItems).where(and(
    eq(knowledgeItems.status, "approved"),
    inArray(knowledgeItems.scope, scopes),
    or(isNull(knowledgeItems.ownerUserId), eq(knowledgeItems.ownerUserId, userId)),
  )).orderBy(desc(knowledgeItems.decidedAt)).limit(80);
  let out = "";
  for (const r of rows) {
    if (r.dataset === "api_versions" || r.dataset === "benchmarks") continue; // not useful for copy
    const line = `- [${r.dataset}] ${r.title}: ${r.content}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out.trim();
}

export async function proposeKnowledge(items: {
  ownerUserId: string | null; dataset: string; scope: string; title: string; content: string; source: string; evidence?: unknown; proposedFor: string;
}[]): Promise<number> {
  if (!items.length) return 0;
  await db.insert(knowledgeItems).values(items.map((i) => ({ ...i, evidence: (i.evidence ?? null) as never, status: "proposed" })));
  return items.length;
}

export async function decideKnowledge(id: number, userId: string, decision: "approved" | "rejected" | "retired", edits?: { title?: string; content?: string }) {
  await db.update(knowledgeItems).set({
    status: decision, decidedBy: userId, decidedAt: new Date(),
    ...(edits?.title ? { title: edits.title.slice(0, 200) } : {}),
    ...(edits?.content ? { content: edits.content } : {}),
  }).where(eq(knowledgeItems.id, id));
}

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, key)).limit(1);
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string) {
  await pool.query(
    `INSERT INTO platform_settings (key, value, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [key, value]);
}

export function isoWeek(d = new Date()): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

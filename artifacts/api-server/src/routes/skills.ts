import { Router } from "express";
import { skillConflicts } from "../agentic/skills.js";
import { db } from "@workspace/db";
import { userSkills } from "@workspace/db";
import { eq, and } from "drizzle-orm";
import { requireSession, getSessionUser } from "../middlewares/sessionAuth.js";
import { actorOf } from "../lib/team.js";
import { deniedText } from "../lib/permissions.js";

const router = Router();

router.get("/", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const skills = await db.select().from(userSkills).where(eq(userSkills.userId, user.id));
  res.json({ skills: skills.map((s) => ({ ...s, warnings: skillConflicts(`${s.name} ${s.content}`) })) });
});

router.post("/", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!(await actorOf(user)).perms.has("aiRules.edit")) { res.status(403).json({ error: deniedText("aiRules.edit") }); return; }
  const { name, description, content, category } = req.body;
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    res.status(400).json({ error: "Name is required" }); return;
  }
  if (!content || typeof content !== "string" || content.trim().length === 0) {
    res.status(400).json({ error: "Skill instructions are required" }); return;
  }
  const validCategories = ["general", "google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"];
  const cat = validCategories.includes(category) ? category : "general";
  const [skill] = await db.insert(userSkills).values({
    userId: user.id,
    name: name.trim(),
    description: description?.trim() ?? null,
    content: content.trim(),
    category: cat,
    isActive: true,
  }).returning();
  res.json({ skill, warnings: skillConflicts(`${skill.name} ${skill.content}`) });
});

router.patch("/:id", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!(await actorOf(user)).perms.has("aiRules.edit")) { res.status(403).json({ error: deniedText("aiRules.edit") }); return; }
  const id = parseInt(String(req.params.id ?? ""), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid skill ID" }); return; }
  const { name, description, content, category, isActive } = req.body;
  const validCategories = ["general", "google_ads", "meta_ads", "linkedin_ads", "tiktok_ads"];
  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (name !== undefined) updates.name = name.trim();
  if (description !== undefined) updates.description = description?.trim() ?? null;
  if (content !== undefined) updates.content = content.trim();
  if (category !== undefined && validCategories.includes(category)) updates.category = category;
  if (isActive !== undefined) updates.isActive = Boolean(isActive);
  const [updated] = await db.update(userSkills)
    .set(updates)
    .where(and(eq(userSkills.id, id), eq(userSkills.userId, user.id)))
    .returning();
  if (!updated) { res.status(404).json({ error: "Skill not found" }); return; }
  res.json({ skill: updated, warnings: skillConflicts(`${updated.name} ${updated.content}`) });
});

router.delete("/:id", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  if (!(await actorOf(user)).perms.has("aiRules.edit")) { res.status(403).json({ error: deniedText("aiRules.edit") }); return; }
  const id = parseInt(String(req.params.id ?? ""), 10);
  if (isNaN(id)) { res.status(400).json({ error: "Invalid skill ID" }); return; }
  const [deleted] = await db.delete(userSkills)
    .where(and(eq(userSkills.id, id), eq(userSkills.userId, user.id)))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Skill not found" }); return; }
  res.json({ success: true });
});

export default router;

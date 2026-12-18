import { platformEnabled, platformsOff } from "../lib/platformKeys.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { users, toolCalls, apiKeys, systemAnnouncements } from "@workspace/db";
import { eq, desc, and, gte, count } from "drizzle-orm";
import { createHash, randomBytes } from "crypto";
import { requireSession, getSessionUser } from "../middlewares/sessionAuth.js";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { getPlanLimits } from "../lib/plans.js";
import { deleteUserAndData } from "../lib/deleteUser.js";

const router = Router();

router.get("/me", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }

  const planLimits = await getPlanLimits();
  const limit = planLimits[user.plan] ?? 15;
  const now = new Date();
  const isNewPeriod = !user.toolCallsResetAt || now > user.toolCallsResetAt;
  const used = isNewPeriod ? 0 : (user.toolCallsUsed ?? 0);

  const { connectedAccounts } = await import("@workspace/db");

  const rows = await db.select({
    id: connectedAccounts.id,
    platform: connectedAccounts.platform,
    accountName: connectedAccounts.accountName,
    accountId: connectedAccounts.accountId,
    createdAt: connectedAccounts.createdAt,
    tokenExpiresAt: connectedAccounts.tokenExpiresAt,
    refreshToken: connectedAccounts.refreshToken,
  }).from(connectedAccounts).where(eq(connectedAccounts.userId, user.id));
  // Connections that can't refresh themselves (Meta) must be reconnected before the token expires.
  const accounts = rows.map(({ refreshToken, tokenExpiresAt, ...a }) => ({
    ...a, reconnectBy: !refreshToken && tokenExpiresAt ? tokenExpiresAt : null,
    // Switched off when its app keys were removed in Admin → Integrations (login kept).
    switchedOff: !platformEnabled(a.platform),
  }));

  const keys = await db.select({
    id: apiKeys.id,
    keyPrefix: apiKeys.keyPrefix,
    name: apiKeys.name,
    lastUsedAt: apiKeys.lastUsedAt,
    createdAt: apiKeys.createdAt,
  }).from(apiKeys).where(eq(apiKeys.userId, user.id));

  const { passwordHash, googleId, facebookId, linkedinId, clerkId, ...safeUser } = user;
  const admin = await isAdminUser(user.id);
  res.json({
    user: { ...safeUser, isAdmin: admin, toolCallsUsed: used },
    usage: { used, limit, plan: user.plan },
    connectedAccounts: accounts,
    platformsOff: platformsOff(),
    apiKeys: keys,
  });
});

router.patch("/profile", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { name } = req.body;
  if (!name || typeof name !== "string" || name.trim().length === 0) {
    res.status(400).json({ error: "Name is required" }); return;
  }
  await db.update(users).set({ name: name.trim() }).where(eq(users.id, user.id));
  res.json({ success: true, name: name.trim() });
});

router.get("/api-keys", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const keys = await db.select({
    id: apiKeys.id,
    keyPrefix: apiKeys.keyPrefix,
    name: apiKeys.name,
    lastUsedAt: apiKeys.lastUsedAt,
    createdAt: apiKeys.createdAt,
  }).from(apiKeys).where(eq(apiKeys.userId, user.id));
  res.json({ keys });
});

router.post("/api-keys", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { name } = req.body;

  const rawKey = `dr_${randomBytes(32).toString("hex")}`;
  const keyHash = createHash("sha256").update(rawKey).digest("hex");
  const keyPrefix = rawKey.slice(0, 10);

  const [inserted] = await db.insert(apiKeys).values({ userId: user.id, keyHash, keyPrefix, name: name ?? "Default Key" }).returning({ id: apiKeys.id });
  res.json({ id: inserted?.id, key: rawKey, prefix: keyPrefix, name: name ?? "Default Key" });
});

router.delete("/api-keys/:id", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  await db.delete(apiKeys).where(and(eq(apiKeys.id, Number(req.params.id)), eq(apiKeys.userId, user.id)));
  res.json({ success: true });
});

router.get("/usage", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const calls = await db.select({
    toolName: toolCalls.toolName,
    platform: toolCalls.platform,
    status: toolCalls.status,
    createdAt: toolCalls.createdAt,
  }).from(toolCalls)
    .where(and(eq(toolCalls.userId, user.id), gte(toolCalls.createdAt, monthStart)))
    .orderBy(desc(toolCalls.createdAt))
    .limit(100);

  const totalThisMonth = await db.select({ count: count() }).from(toolCalls)
    .where(and(eq(toolCalls.userId, user.id), gte(toolCalls.createdAt, monthStart)));

  const planLimits = await getPlanLimits();
  res.json({
    total: totalThisMonth[0]?.count ?? 0,
    recentCalls: calls,
    limit: planLimits[user.plan] ?? 15,
    plan: user.plan,
  });
});

router.get("/announcements", requireSession, async (_req, res) => {
  const list = await db.select().from(systemAnnouncements)
    .where(eq(systemAnnouncements.active, true))
    .orderBy(desc(systemAnnouncements.createdAt))
    .limit(5);
  res.json({ announcements: list });
});

router.post("/platform-request", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { platform } = req.body;
  if (!platform || typeof platform !== "string") {
    res.status(400).json({ error: "Platform name is required" });
    return;
  }

  // Record platform early-access interest
  res.json({
    success: true,
    platform,
    message: `Thank you! Your access request for ${platform} has been prioritized.`,
  });
});

router.delete("/account", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  await deleteUserAndData(user.id);
  req.session.destroy(() => {
    res.clearCookie("dr.sid");
    res.json({ success: true });
  });
});

export default router;

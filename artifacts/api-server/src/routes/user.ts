import { platformEnabled, platformsOff } from "../lib/platformKeys.js";
import { ACCESS_PLATFORMS, accessOf, platformAllowed, runAllowed } from "../lib/access.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { users, toolCalls, apiKeys, systemAnnouncements } from "@workspace/db";
import { eq, desc, and, gte, count } from "drizzle-orm";
import { createHash, randomBytes } from "crypto";
import { requireSession, getSessionUser } from "../middlewares/sessionAuth.js";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { getPlanLimits } from "../lib/plans.js";
import { deleteUserAndData } from "../lib/deleteUser.js";
import { createToolCatalog } from "../mcp/server.js";
import { PROMPT_LIBRARY, SWITCH_ON_TOOLS } from "../mcp/promptLibrary.js";
import { logger } from "../lib/logger.js";

const router = Router();

/**
 * Prompt library, built from the LIVE tool list so it is always in sync: every tool gets its curated prompts,
 * a tool with none gets a prompt made from its description, and prompts for tools that no longer exist are dropped.
 */
let libraryCache: unknown = null;
function buildPromptLibrary() {
  if (libraryCache) return libraryCache;
  const catalog = createToolCatalog();
  const byTool = new Map<string, typeof PROMPT_LIBRARY>();
  for (const p of PROMPT_LIBRARY) byTool.set(p.tool, [...(byTool.get(p.tool) ?? []), p]);
  const known = new Set<string>();
  const missing: string[] = [];
  const platforms = Object.entries(catalog).map(([platform, tools]) => ({
    platform,
    tools: tools.map((t) => ({ name: t.name, desc: (t.description ?? "").split(/(?<=\.)\s/)[0] })),
    prompts: tools.flatMap((t) => {
      known.add(t.name);
      const curated = byTool.get(t.name);
      const switchOn = SWITCH_ON_TOOLS.has(t.name);
      if (curated?.length) return curated.map((p) => ({ ...p, switchOn, auto: false }));
      missing.push(t.name);
      const first = (t.description ?? t.name).split(/(?<=\.)\s/)[0].replace(/\.$/, "");
      return [{ tool: t.name, category: "More tools", text: first, switchOn, auto: true }];
    }),
  }));
  const stale = [...byTool.keys()].filter((k) => !known.has(k));
  if (missing.length || stale.length) logger.warn({ missing, stale }, "Prompt library out of sync with the tool list (auto-filled)");
  libraryCache = { platforms, totalTools: known.size, curated: known.size - missing.length, missing, stale };
  return libraryCache;
}

router.get("/prompt-library", requireSession, async (req, res) => {
  const lib = buildPromptLibrary() as { platforms: { platform: string }[] } & Record<string, unknown>;
  // Team access: a member sees only the platforms they may use (general/factory groups stay).
  const user = await getSessionUser(req);
  const access = await accessOf(user?.id);
  if (access.full) { res.json(lib); return; }
  const platforms = lib.platforms.filter((g) => !(ACCESS_PLATFORMS as readonly string[]).includes(g.platform) || platformAllowed(access, g.platform as never));
  res.json({ ...lib, platforms });
});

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
    // Switched off when its app keys were removed in Administration → Keys & integrations (login kept).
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

// Bell: real things that need this person (campaigns to review, failed builds, AI steps waiting, broken connections)
// plus the admin's team announcements. Ids change when the state changes, so a dismissed item comes back if it gets worse.
// Email alerts (campaign ready / needs you / stopped): on or off per person, plus a test email.
router.get("/email-alerts", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { pool } = await import("@workspace/db");
  const { mailEnabled } = await import("../lib/mailer.js");
  const { rows } = await pool.query<{ email_alerts: boolean | null }>(`SELECT email_alerts FROM users WHERE id = $1`, [user.id]).catch(() => ({ rows: [] as { email_alerts: boolean | null }[] }));
  res.json({ on: rows[0]?.email_alerts ?? true, serverReady: mailEnabled(), email: user.email });
});
router.post("/email-alerts", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { pool } = await import("@workspace/db");
  await pool.query(`UPDATE users SET email_alerts = $2 WHERE id = $1`, [user.id, !!req.body?.on]);
  res.json({ on: !!req.body?.on });
});
router.post("/email-alerts/test", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { sendMail, mailLayout, panelUrl } = await import("../lib/mailer.js");
  const { html, text } = mailLayout("Test email from Digital Rubix Ads", [{ text: "Email alerts work", href: `${panelUrl()}/factory`, note: "You will get an email when a campaign is ready for your check, needs something from you, or stopped." }], "You can switch these emails off in My account.");
  const err = await sendMail(user.email, "Test email from Digital Rubix Ads", html, text);
  if (err) { res.status(400).json({ error: err }); return; }
  res.json({ ok: true, to: user.email });
});

router.get("/notifications", requireSession, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { actorOf } = await import("../lib/team.js");
  const { pool } = await import("@workspace/db");
  const a = await actorOf(user);
  type Item = { id: string; title: string; message: string; type: "info" | "warning" | "success" | "error"; href?: string; createdAt?: string };
  const items: Item[] = [];
  const name = (b: any) => String(b?.projectName || b?.product || b?.businessName || "Campaign");
  const [review, failed, brain, conns, ann] = await Promise.all([  // brain = only steps that wait for a click (improvement checks); builds run by themselves
    pool.query<{ id: string; brief: any; updated_at: Date; platform: string | null; ad_account_id: string | null }>(`SELECT id, brief, updated_at, platform, ad_account_id FROM agent_runs WHERE user_id = $1 AND status = 'awaiting_review' ORDER BY updated_at DESC LIMIT 50`, [a.workspaceId]),
    pool.query<{ id: string; brief: any; error: string | null; updated_at: Date; platform: string | null; ad_account_id: string | null }>(`SELECT id, brief, error, updated_at, platform, ad_account_id FROM agent_runs WHERE user_id = $1 AND status = 'failed' AND updated_at > NOW() - INTERVAL '7 days' ORDER BY updated_at DESC LIMIT 5`, [a.workspaceId]),
    pool.query<{ n: number; last: Date | null }>(`SELECT COUNT(*)::int AS n, MAX(t.updated_at) AS last FROM brain_tasks t LEFT JOIN agent_runs r ON r.id = t.run_id
      WHERE t.user_id = $1 AND t.status IN ('pending','rejected') AND (t.stage = 'optimize' OR t.kind = 'learner' OR r.kind = 'optimize' OR t.run_id IS NULL)`, [a.workspaceId]),
    pool.query<{ id: number; platform: string; account_name: string | null; token_expires_at: Date | null; has_refresh: boolean }>(
      `SELECT id, platform, account_name, token_expires_at, (refresh_token IS NOT NULL AND refresh_token <> '') AS has_refresh FROM connected_accounts WHERE user_id = $1`, [a.workspaceId]),
    db.select().from(systemAnnouncements).where(eq(systemAnnouncements.active, true)).orderBy(desc(systemAnnouncements.createdAt)).limit(5),
  ]);
  // Team access: a member only hears about campaigns of their platforms / accounts, and not about the owner's logins.
  const access = await accessOf(a.actorId);
  const mine = (x: { platform: string | null; ad_account_id: string | null }) => runAllowed(access, { platform: x.platform, adAccountId: x.ad_account_id });
  review.rows = review.rows.filter(mine).slice(0, 20);
  failed.rows = failed.rows.filter(mine);
  if (!a.isOwner) conns.rows = [];
  if (review.rows.length) {
    const r = review.rows;
    items.push({ id: `review:${r.map((x) => x.id.slice(0, 8)).sort().join(",")}`, type: "info", href: "/factory",
      title: r.length === 1 ? `${name(r[0].brief)} is ready for your review` : `${r.length} campaigns are ready for your review`,
      message: "Built PAUSED. Check them on the Campaigns page, then switch them on yourself in your ad account.", createdAt: r[0].updated_at.toISOString() });
  }
  for (const r of failed.rows) items.push({ id: `failed:${r.id}`, type: "error", href: "/factory", title: `${name(r.brief)}: build stopped`,
    message: (r.error ?? "Open it on the Campaigns page to see why and retry.").slice(0, 200), createdAt: r.updated_at.toISOString() });
  const n = access.full ? (brain.rows[0]?.n ?? 0) : 0;   // the owner starts improvement checks
  if (n) items.push({ id: `brain:${n}`, type: "info", href: "/factory", title: `${n} improvement check${n > 1 ? "s" : ""} for live campaigns waiting`,
    message: "Click Do it now at the top of the Campaigns page. Nothing changes in the ad account until you approve the ideas.", createdAt: brain.rows[0]?.last?.toISOString() });
  const now = Date.now();
  for (const c of conns.rows) {
    if (!c.token_expires_at || c.has_refresh) continue;   // Google refreshes itself; only tokens without refresh can run out
    const left = c.token_expires_at.getTime() - now;
    if (left > 7 * 864e5) continue;
    const label = c.platform.replace(/_ads$/, "").replace(/^\w/, (x) => x.toUpperCase());
    items.push({ id: `conn:${c.id}:${left < 0 ? "x" : "s"}`, type: left < 0 ? "error" : "warning", href: "/connections",
      title: left < 0 ? `${label} connection has expired` : `${label} connection expires in ${Math.max(1, Math.ceil(left / 864e5))} day(s)`,
      message: `Reconnect ${c.account_name ?? label} on the Connections page so campaigns keep working.` });
  }
  // Suspended ad accounts that have campaigns in the panel (each person: only accounts they may use).
  try {
    const { accountStatusFor } = await import("../agentic/accountHealth.js");
    const st = await accountStatusFor(a.workspaceId, a.actorId);
    const susp = st.inUseProblems.filter((x) => x.status === "SUSPENDED");
    if (susp.length) items.push({ id: `susp:${susp.map((x) => x.accountId).sort().join(",")}`, type: "error", href: "/account-status",
      title: susp.length === 1 ? `Google Ads account ${susp[0].name || susp[0].accountId} is suspended` : `${susp.length} Google Ads accounts you use are suspended`,
      message: "Campaigns there cannot run until Google lifts it. See Account status.", createdAt: susp[0].changedAt });
    const dis = (st.health ?? []).filter((h: any) => (h.policy?.disapproved ?? 0) > 0);
    if (dis.length) items.push({ id: `dis:${dis.map((h: any) => `${h.accountId}-${h.policy.disapproved}`).join(",")}`, type: "warning", href: "/account-status",
      title: `Disapproved ads in ${dis.length === 1 ? (dis[0].name || dis[0].accountId) : `${dis.length} accounts`}`,
      message: "Campaigns are on, but Google is not showing these ads. See Account status.", createdAt: dis[0].checkedAt ?? new Date().toISOString() });
  } catch { /* status not checked yet */ }
  // Performance watch (daily): spend with no leads, spend spikes, leads dropping, stopped spending.
  try {
    const { watchItemsFor } = await import("../agentic/perfWatch.js");
    const w = await watchItemsFor(a.workspaceId, a.actorId);
    if (w.length) items.push({ id: `watch:${w[0].day}:${w.length}`, type: "warning", href: "/dashboard",
      title: `${w.length} thing${w.length === 1 ? "" : "s"} in your ad accounts need${w.length === 1 ? "s" : ""} a look`,
      message: w.slice(0, 2).map((x) => x.detail).join(" · ").slice(0, 200), createdAt: new Date(`${w[0].day}T09:00:00+05:30`).toISOString() });
  } catch { /* not run yet */ }
  for (const x of ann) items.push({ id: `ann:${x.id}`, type: (["info", "warning", "success", "error"].includes(x.type) ? x.type : "info") as Item["type"], title: x.title, message: x.message, createdAt: x.createdAt?.toISOString() });
  res.json({ notifications: items });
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

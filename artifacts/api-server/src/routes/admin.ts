import { compare } from "bcryptjs";
import { getSessionUser } from "../middlewares/sessionAuth.js";
import { logger } from "../lib/logger.js";
import { Router } from "express";
import { db } from "@workspace/db";
import { users, connectedAccounts, apiKeys, toolCalls, systemAnnouncements, platformSettings, campaignDrafts, assets } from "@workspace/db";
import { eq, desc, count, gte, and, like, sql, lte } from "drizzle-orm";
import { adminOnly, isAdminUser } from "../middlewares/adminOnly.js";
import { createToolCatalog } from "../mcp/server.js";
import { requireSession } from "../middlewares/sessionAuth.js";
import { randomUUID } from "crypto";
import { encryptToken } from "../lib/tokenCrypto.js";
import { DEFAULT_PLAN_LIMITS, DEFAULT_PLAN_PRICES, getPlanLimits, getPlanPrices } from "../lib/plans.js";
import { deleteUserAndData } from "../lib/deleteUser.js";

const router = Router();

const PLAN_LIMITS = DEFAULT_PLAN_LIMITS;
const PLAN_PRICES = DEFAULT_PLAN_PRICES;

router.get("/check", requireSession, async (req, res) => {
  const userId = req.session?.userId ?? null;
  const admin = await isAdminUser(userId);
  res.json({ isAdmin: admin });
});

router.get("/my-user-id", requireSession, (req, res) => {
  res.json({ userId: req.session?.userId ?? null });
});

router.get("/stats", ...adminOnly, async (_req, res) => {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const [totalUsers] = await db.select({ count: count() }).from(users);
  const [newUsersThisMonth] = await db.select({ count: count() }).from(users).where(gte(users.createdAt, monthStart));
  const [newUsersLastMonth] = await db.select({ count: count() }).from(users).where(and(gte(users.createdAt, lastMonthStart), sql`${users.createdAt} < ${monthStart}`));
  const [toolCallsThisMonth] = await db.select({ count: count() }).from(toolCalls).where(gte(toolCalls.createdAt, monthStart));
  const [toolCallsToday] = await db.select({ count: count() }).from(toolCalls).where(gte(toolCalls.createdAt, todayStart));
  const [totalConnections] = await db.select({ count: count() }).from(connectedAccounts);

  const planBreakdown = await db.select({ plan: users.plan, count: count() }).from(users).groupBy(users.plan);
  const platformBreakdown = await db.select({ platform: connectedAccounts.platform, count: count() }).from(connectedAccounts).groupBy(connectedAccounts.platform);

  const toolCallsByPlatform = await db.select({ platform: toolCalls.platform, count: count() })
    .from(toolCalls).where(gte(toolCalls.createdAt, monthStart)).groupBy(toolCalls.platform);

  const toolCallsByStatus = await db.select({ status: toolCalls.status, count: count() })
    .from(toolCalls).where(gte(toolCalls.createdAt, monthStart)).groupBy(toolCalls.status);

  const planPrices = await getPlanPrices();
  const planLimits = await getPlanLimits();
  const mrr = planBreakdown.reduce((sum, row) => sum + (planPrices[row.plan] ?? 0) * Number(row.count), 0);

  res.json({
    overview: {
      totalUsers: Number(totalUsers.count),
      newUsersThisMonth: Number(newUsersThisMonth.count),
      newUsersLastMonth: Number(newUsersLastMonth.count),
      toolCallsThisMonth: Number(toolCallsThisMonth.count),
      toolCallsToday: Number(toolCallsToday.count),
      totalConnections: Number(totalConnections.count),
      estimatedMrr: mrr,
    },
    planBreakdown: planBreakdown.map((r) => ({ plan: r.plan, count: Number(r.count), limit: planLimits[r.plan] })),
    platformBreakdown: platformBreakdown.map((r) => ({ platform: r.platform, count: Number(r.count) })),
    toolCallsByPlatform: toolCallsByPlatform.map((r) => ({ platform: r.platform ?? "unknown", count: Number(r.count) })),
    toolCallsByStatus: toolCallsByStatus.map((r) => ({ status: r.status, count: Number(r.count) })),
  });
});

router.get("/users", ...adminOnly, async (req, res) => {
  const search = (req.query.search as string) ?? "";
  const limit = Math.min(Number(req.query.limit ?? 50), 100);
  const offset = Number(req.query.offset ?? 0);

  const userList = await db.select().from(users)
    .where(search ? like(users.email, `%${search}%`) : undefined)
    .orderBy(desc(users.createdAt))
    .limit(limit).offset(offset);

  const userIds = userList.map((u) => u.id);

  const connections = await db.select({ userId: connectedAccounts.userId, platform: connectedAccounts.platform })
    .from(connectedAccounts)
    .where(userIds.length ? sql`${connectedAccounts.userId} IN ${userIds}` : sql`false`);

  const keys = await db.select({ userId: apiKeys.userId, count: count() })
    .from(apiKeys)
    .where(userIds.length ? sql`${apiKeys.userId} IN ${userIds}` : sql`false`)
    .groupBy(apiKeys.userId);

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const calls = await db.select({ userId: toolCalls.userId, count: count() })
    .from(toolCalls)
    .where(and(
      userIds.length ? sql`${toolCalls.userId} IN ${userIds}` : sql`false`,
      gte(toolCalls.createdAt, monthStart)
    ))
    .groupBy(toolCalls.userId);

  const connectionsByUser: Record<string, string[]> = {};
  for (const c of connections) { (connectionsByUser[c.userId] ??= []).push(c.platform); }

  const keysByUser: Record<string, number> = {};
  for (const k of keys) { keysByUser[k.userId] = Number(k.count); }

  const callsByUser: Record<string, number> = {};
  for (const c of calls) { callsByUser[c.userId] = Number(c.count); }

  const [total] = await db.select({ count: count() }).from(users)
    .where(search ? like(users.email, `%${search}%`) : undefined);

  const planLimits = await getPlanLimits();
  res.json({
    users: userList.map((u) => ({
      ...u,
      passwordHash: undefined,
      connectedPlatforms: connectionsByUser[u.id] ?? [],
      apiKeyCount: keysByUser[u.id] ?? 0,
      toolCallsThisMonth: callsByUser[u.id] ?? 0,
      limit: planLimits[u.plan] ?? PLAN_LIMITS[u.plan],
    })),
    total: Number(total.count),
    limit,
    offset,
  });
});

router.patch("/users/:id/plan", ...adminOnly, async (req, res) => {
  const { plan } = req.body;
  if (!["free", "plus", "pro", "max"].includes(plan)) {
    res.status(400).json({ error: "Invalid plan" }); return;
  }
  const userId = String(req.params.id);
  await db.update(users).set({ plan, updatedAt: new Date() }).where(eq(users.id, userId));
  res.json({ success: true, plan });
});

router.patch("/users/:id/reset-calls", ...adminOnly, async (req, res) => {
  const userId = String(req.params.id);
  await db.update(users).set({ toolCallsUsed: 0, toolCallsResetAt: new Date(), updatedAt: new Date() }).where(eq(users.id, userId));
  res.json({ success: true });
});

router.patch("/users/:id/password", ...adminOnly, async (req, res) => {
  const { newPassword } = req.body;
  if (!newPassword || newPassword.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters" }); return;
  }
  const userId = String(req.params.id);
  const { hash } = await import("bcryptjs");
  const passwordHash = await hash(newPassword, 12);
  await db.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, userId));
  res.json({ success: true });
});

router.delete("/users/:id", ...adminOnly, async (req, res) => {
  const userId = String(req.params.id);
  await deleteUserAndData(userId);
  res.json({ success: true });
});

router.get("/tool-calls", ...adminOnly, async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 100), 200);
  const offset = Number(req.query.offset ?? 0);
  const platform = req.query.platform as string | undefined;
  const status = req.query.status as string | undefined;

  const where = and(
    platform ? eq(toolCalls.platform, platform) : undefined,
    status ? eq(toolCalls.status, status as any) : undefined,
  );

  const calls = await db.select({
    id: toolCalls.id, userId: toolCalls.userId, toolName: toolCalls.toolName,
    platform: toolCalls.platform, status: toolCalls.status,
    durationMs: toolCalls.durationMs, createdAt: toolCalls.createdAt,
    requestPayload: toolCalls.requestPayload, responsePayload: toolCalls.responsePayload,
    userEmail: users.email, userPlan: users.plan,
  }).from(toolCalls)
    .leftJoin(users, eq(toolCalls.userId, users.id))
    .where(where)
    .orderBy(desc(toolCalls.createdAt))
    .limit(limit).offset(offset);

  const [total] = await db.select({ count: count() }).from(toolCalls).where(where);

  res.json({ toolCalls: calls, total: Number(total.count), limit, offset });
});

router.get("/payments", ...adminOnly, async (_req, res) => {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);

  const planBreakdown = await db.select({ plan: users.plan, count: count() }).from(users).groupBy(users.plan);

  const lastMonthBreakdown = await db.select({ plan: users.plan, count: count() })
    .from(users)
    .where(sql`${users.createdAt} < ${monthStart}`)
    .groupBy(users.plan);

  const paidUsers = await db.select({
    id: users.id, email: users.email, name: users.name,
    plan: users.plan, toolCallsUsed: users.toolCallsUsed, createdAt: users.createdAt,
  }).from(users)
    .where(sql`${users.plan} != 'free'`)
    .orderBy(desc(users.createdAt));

  const recentSignups = await db.select({
    id: users.id, email: users.email, name: users.name,
    plan: users.plan, createdAt: users.createdAt,
  }).from(users)
    .where(gte(users.createdAt, monthStart))
    .orderBy(desc(users.createdAt))
    .limit(20);

  const planPrices = await getPlanPrices();
  const planLimits = await getPlanLimits();
  const mrr = planBreakdown.reduce((sum, r) => sum + (planPrices[r.plan] ?? 0) * Number(r.count), 0);
  const lastMrr = lastMonthBreakdown.reduce((sum, r) => sum + (planPrices[r.plan] ?? 0) * Number(r.count), 0);

  res.json({
    mrr, lastMrr, arr: mrr * 12,
    planBreakdown: planBreakdown.map((r) => ({
      plan: r.plan, count: Number(r.count),
      revenue: (planPrices[r.plan] ?? 0) * Number(r.count),
      price: planPrices[r.plan] ?? 0,
    })),
    paidUsers,
    recentSignups,
    planPrices,
    planLimits,
  });
});

router.get("/payment-settings", ...adminOnly, async (_req, res) => {
  const prices = await getPlanPrices();
  const limits = await getPlanLimits();
  res.json({
    stripe: {
      configured: !!(process.env.STRIPE_SECRET_KEY),
      webhookConfigured: !!(process.env.STRIPE_WEBHOOK_SECRET),
      priceIds: {
        plus: process.env.STRIPE_PLUS_PRICE_ID ?? null,
        pro: process.env.STRIPE_PRO_PRICE_ID ?? null,
        max: process.env.STRIPE_MAX_PRICE_ID ?? null,
      },
    },
    pricing: {
      free: { price: prices.free ?? 0, calls: limits.free ?? 15, label: "Free" },
      plus: { price: prices.plus ?? 49, calls: limits.plus ?? 150, label: "Plus" },
      pro: { price: prices.pro ?? 99, calls: limits.pro ?? 600, label: "Pro" },
      max: { price: prices.max ?? 199, calls: limits.max ?? 3000, label: "Max" },
    },
    emailService: {
      configured: !!(process.env.SMTP_HOST || process.env.SENDGRID_API_KEY || process.env.RESEND_API_KEY),
      provider: process.env.SMTP_HOST ? "SMTP" : process.env.SENDGRID_API_KEY ? "SendGrid" : process.env.RESEND_API_KEY ? "Resend" : null,
    },
  });
});

router.patch("/pricing", ...adminOnly, async (req, res) => {
  const { prices, limits } = req.body;

  if (prices) {
    const cleanPrices: Record<string, number> = {};
    for (const plan of ["free", "plus", "pro", "max"]) {
      if (prices[plan] !== undefined) cleanPrices[plan] = Number(prices[plan]);
    }
    const existing = await db.select().from(platformSettings).where(eq(platformSettings.key, "plan_prices")).limit(1);
    if (existing.length) {
      await db.update(platformSettings).set({ value: JSON.stringify(cleanPrices), updatedAt: new Date() }).where(eq(platformSettings.key, "plan_prices"));
    } else {
      await db.insert(platformSettings).values({ key: "plan_prices", value: JSON.stringify(cleanPrices) });
    }
  }

  if (limits) {
    const cleanLimits: Record<string, number> = {};
    for (const plan of ["free", "plus", "pro", "max"]) {
      if (limits[plan] !== undefined) cleanLimits[plan] = Number(limits[plan]);
    }
    const existing = await db.select().from(platformSettings).where(eq(platformSettings.key, "plan_limits")).limit(1);
    if (existing.length) {
      await db.update(platformSettings).set({ value: JSON.stringify(cleanLimits), updatedAt: new Date() }).where(eq(platformSettings.key, "plan_limits"));
    } else {
      await db.insert(platformSettings).values({ key: "plan_limits", value: JSON.stringify(cleanLimits) });
    }
  }

  const updatedPrices = await getPlanPrices();
  const updatedLimits = await getPlanLimits();
  res.json({ success: true, prices: updatedPrices, limits: updatedLimits });
});

router.get("/announcements", ...adminOnly, async (_req, res) => {
  const list = await db.select().from(systemAnnouncements).orderBy(desc(systemAnnouncements.createdAt)).limit(50);
  res.json({ announcements: list });
});

router.post("/announcements", ...adminOnly, async (req, res) => {
  const { title, message, type } = req.body;
  if (!title || !message) { res.status(400).json({ error: "title and message are required" }); return; }
  const validTypes = ["info", "warning", "success", "error"];
  const announcementType = validTypes.includes(type) ? type : "info";

  const [created] = await db.insert(systemAnnouncements).values({
    id: randomUUID(),
    title: String(title),
    message: String(message),
    type: announcementType,
    active: true,
  }).returning();

  res.json({ announcement: created });
});

router.patch("/announcements/:id", ...adminOnly, async (req, res) => {
  const id = String(req.params.id);
  const { active, title, message, type } = req.body;
  const updates: Record<string, any> = {};
  if (active !== undefined) updates.active = Boolean(active);
  if (title !== undefined) updates.title = String(title);
  if (message !== undefined) updates.message = String(message);
  if (type !== undefined) updates.type = type;
  await db.update(systemAnnouncements).set(updates).where(eq(systemAnnouncements.id, id));
  res.json({ success: true });
});

router.delete("/announcements/:id", ...adminOnly, async (req, res) => {
  const id = String(req.params.id);
  await db.delete(systemAnnouncements).where(eq(systemAnnouncements.id, id));
  res.json({ success: true });
});

router.get("/integrations", ...adminOnly, (_req, res) => {
  const BASE = (process.env.PUBLIC_URL ?? "https://your-domain.com").replace(/\/$/, "");
  const bool = (k: string) => !!(process.env[k]);
  res.json({
    baseUrl: BASE,
    socialLogin: {
      google: {
        name: "Google",
        configured: bool("GOOGLE_CLIENT_ID") && bool("GOOGLE_CLIENT_SECRET"),
        envVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
        callbackUrl: `${BASE}/api/auth/social/google/callback`,
        consoleUrl: "https://console.cloud.google.com/apis/credentials",
        scopes: "openid email profile",
        note: "Create an OAuth 2.0 Client ID (Web application type). Add the callback URL to Authorized redirect URIs.",
      },
      facebook: {
        name: "Facebook / Meta",
        configured: bool("META_APP_ID") && bool("META_APP_SECRET"),
        envVars: ["META_APP_ID", "META_APP_SECRET"],
        callbackUrl: `${BASE}/api/auth/social/facebook/callback`,
        consoleUrl: "https://developers.facebook.com/apps",
        scopes: "email, public_profile",
        note: "Create a Meta App (Consumer type). Add Facebook Login product. Set Valid OAuth Redirect URIs.",
      },
      linkedin: {
        name: "LinkedIn",
        configured: bool("LINKEDIN_CLIENT_ID") && bool("LINKEDIN_CLIENT_SECRET"),
        envVars: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
        callbackUrl: `${BASE}/api/auth/social/linkedin/callback`,
        consoleUrl: "https://www.linkedin.com/developers/apps",
        scopes: "openid email profile",
        note: "Create a LinkedIn App. Request access to Sign In with LinkedIn using OpenID Connect product.",
      },
    },
    adPlatforms: {
      google_ads: {
        name: "Google Ads",
        configured: bool("GOOGLE_CLIENT_ID") && bool("GOOGLE_CLIENT_SECRET"),
        developerTokenConfigured: bool("GOOGLE_ADS_DEVELOPER_TOKEN"),
        envVars: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"],
        callbackUrl: `${BASE}/api/oauth/google/callback`,
        consoleUrl: "https://console.cloud.google.com/apis/credentials",
        sharedWithSocial: true,
        note: "Same OAuth credentials as Google Social Login. Enable Google Ads API in Cloud Console. Requires adwords scope (added automatically).",
        extraSteps: ["Enable 'Google Ads API' in API Library", "Set authorized redirect URI for ad platform callback too"],
      },
      meta_ads: {
        name: "Meta / Facebook Ads",
        configured: bool("META_APP_ID") && bool("META_APP_SECRET"),
        envVars: ["META_APP_ID", "META_APP_SECRET"],
        callbackUrl: `${BASE}/api/oauth/meta/callback`,
        consoleUrl: "https://developers.facebook.com/apps",
        sharedWithSocial: true,
        note: "Same app as Facebook Social Login. Add Marketing API product to your app. Requires ads_management, ads_read permissions.",
        extraSteps: ["Add 'Marketing API' product to your Facebook app", "Request ads_management and ads_read permissions"],
      },
      linkedin_ads: {
        name: "LinkedIn Ads",
        configured: bool("LINKEDIN_CLIENT_ID") && bool("LINKEDIN_CLIENT_SECRET"),
        envVars: ["LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET"],
        callbackUrl: `${BASE}/api/oauth/linkedin/callback`,
        consoleUrl: "https://www.linkedin.com/developers/apps",
        sharedWithSocial: true,
        note: "Same app as LinkedIn Social Login. Request access to Advertising API product. Add r_ads and rw_ads scopes.",
        extraSteps: ["Request 'Advertising API' access in LinkedIn app products", "Add r_ads and rw_ads to OAuth scopes"],
      },
      tiktok_ads: {
        name: "TikTok Ads",
        configured: bool("TIKTOK_APP_ID") && bool("TIKTOK_APP_SECRET"),
        envVars: ["TIKTOK_APP_ID", "TIKTOK_APP_SECRET"],
        callbackUrl: `${BASE}/api/oauth/tiktok/callback`,
        consoleUrl: "https://business.tiktok.com/",
        sharedWithSocial: false,
        note: "Register a TikTok for Business app. Apply for Marketing API access. Set redirect URL in App Settings.",
        extraSteps: ["Apply for TikTok Marketing API access (may take a few days)", "Add redirect URL in TikTok Business Center app settings"],
      },
      amazon_ads: {
        name: "Amazon Ads",
        configured: bool("AMAZON_ADS_CLIENT_ID") && bool("AMAZON_ADS_CLIENT_SECRET"),
        envVars: ["AMAZON_ADS_CLIENT_ID", "AMAZON_ADS_CLIENT_SECRET"],
        callbackUrl: `${BASE}/api/oauth/amazon/callback`,
        consoleUrl: "https://advertising.amazon.com/",
        sharedWithSocial: false,
        note: "Register an Amazon Ads developer account. Create an LWA (Login with Amazon) application and request campaign management scopes.",
        extraSteps: ["Register on Amazon Advertising developer portal", "Configure LWA Security Profile with the callback URL above"],
      },
      microsoft_ads: {
        name: "Microsoft Advertising",
        configured: bool("MICROSOFT_ADS_CLIENT_ID") && bool("MICROSOFT_ADS_CLIENT_SECRET"),
        envVars: ["MICROSOFT_ADS_CLIENT_ID", "MICROSOFT_ADS_CLIENT_SECRET"],
        callbackUrl: `${BASE}/api/oauth/microsoft/callback`,
        consoleUrl: "https://ads.microsoft.com/",
        sharedWithSocial: false,
        note: "Register Azure AD / Entra ID app. Add Microsoft Advertising API permission with offline_access.",
        extraSteps: ["Create Entra ID multi-tenant application", "Add ads.microsoft.com scope and OAuth redirect URI"],
      },
      chatgpt_ads: {
        name: "ChatGPT Ads & Citations",
        configured: bool("OPENAI_API_KEY"),
        envVars: ["OPENAI_API_KEY"],
        callbackUrl: `${BASE}/api/oauth/chatgpt/connect`,
        consoleUrl: "https://platform.openai.com/",
        sharedWithSocial: false,
        note: "Connect OpenAI credentials to manage sponsored prompts and citation card placements.",
        extraSteps: ["Create OpenAI API key with model permissions"],
      },
    },
    payments: {
      stripe: {
        name: "Stripe",
        logo: "stripe",
        configured: bool("STRIPE_SECRET_KEY"),
        webhookConfigured: bool("STRIPE_WEBHOOK_SECRET"),
        priceIds: { plus: bool("STRIPE_PLUS_PRICE_ID"), pro: bool("STRIPE_PRO_PRICE_ID"), max: bool("STRIPE_MAX_PRICE_ID") },
        webhookUrl: `${BASE}/api/payments/webhook`,
        envVars: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PLUS_PRICE_ID", "STRIPE_PRO_PRICE_ID", "STRIPE_MAX_PRICE_ID"],
        consoleUrl: "https://dashboard.stripe.com",
        note: "Get Secret Key from Stripe Dashboard → Developers → API Keys. Create recurring Products/Prices for Plus, Pro, Max plans and copy the price_xxx IDs. Set up a webhook endpoint pointing to the URL above.",
        modes: "Supports test mode (sk_test_) and live mode (sk_live_)",
      },
      razorpay: {
        name: "Razorpay",
        logo: "razorpay",
        configured: bool("RAZORPAY_KEY_ID") && bool("RAZORPAY_KEY_SECRET"),
        webhookConfigured: bool("RAZORPAY_WEBHOOK_SECRET"),
        webhookUrl: `${BASE}/api/payments/razorpay/webhook`,
        envVars: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
        consoleUrl: "https://dashboard.razorpay.com",
        note: "Recommended for Indian market (supports UPI, cards, net banking). Get credentials from Razorpay Dashboard → Settings → API Keys. Create a webhook pointing to the URL above with subscription events.",
        modes: "Use rzp_test_ keys for testing, rzp_live_ for production",
      },
      paypal: {
        name: "PayPal",
        logo: "paypal",
        configured: bool("PAYPAL_CLIENT_ID") && bool("PAYPAL_CLIENT_SECRET"),
        webhookConfigured: bool("PAYPAL_WEBHOOK_ID"),
        webhookUrl: `${BASE}/api/payments/paypal/webhook`,
        envVars: ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"],
        consoleUrl: "https://developer.paypal.com/dashboard",
        note: "Create an app at PayPal Developer Console. Use Sandbox credentials for testing. Subscribe to PAYMENT.CAPTURE.COMPLETED and BILLING.SUBSCRIPTION events on the webhook.",
        modes: "Sandbox credentials for test, Live credentials for production",
      },
    },
  });
});

const CRED_PREFIX = "cred.";
const ALLOWED_CRED_KEYS = new Set([
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN",
  "META_APP_ID", "META_APP_SECRET",
  "LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET",
  "TIKTOK_APP_ID", "TIKTOK_APP_SECRET",
  "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET",
  "STRIPE_PLUS_PRICE_ID", "STRIPE_PRO_PRICE_ID", "STRIPE_MAX_PRICE_ID",
  "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET",
  "PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID",
  "AMAZON_ADS_CLIENT_ID", "AMAZON_ADS_CLIENT_SECRET",
  "MICROSOFT_ADS_CLIENT_ID", "MICROSOFT_ADS_CLIENT_SECRET",
  "OPENAI_API_KEY",
  "PUBLIC_URL",
  // Email alerts (lib/mailer.ts)
  "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "MAIL_FROM",
]);
/** Saved in place of a value when a key is removed in the panel: the panel wins over the server file (.env). */
export const CRED_REMOVED = "__removed__";
const SECRETISH = /SECRET|TOKEN|PASSWORD|_PASS$|_KEY$|WEBHOOK_ID/;
/** Masked preview: ids show start and end, secrets only the last 4 characters. */
function maskCred(key: string, v: string): string {
  if (!v) return "";
  if (key === "PUBLIC_URL") return v;
  if (SECRETISH.test(key)) return v.length <= 8 ? "••••" : `••••••${v.slice(-4)}`;
  return v.length <= 10 ? `${v.slice(0, 2)}…${v.slice(-2)}` : `${v.slice(0, 4)}…${v.slice(-4)}`;
}
const revealTries = new Map<string, { n: number; until: number }>();

router.get("/credentials", ...adminOnly, async (_req, res) => {
  const rows = await db.select().from(platformSettings)
    .where(sql`${platformSettings.key} LIKE 'cred.%'`);
  const inDb = new Map(rows.map((r) => [r.key.slice(CRED_PREFIX.length), r]));
  const saved: Record<string, boolean> = {};
  const fromEnv: Record<string, boolean> = {};
  const info: Record<string, { source: "panel" | "server file" | "removed" | "none"; preview: string; updatedAt: string | null }> = {};
  for (const k of ALLOWED_CRED_KEYS) {
    const row = inDb.get(k);
    const removed = row?.value === CRED_REMOVED;
    const live = process.env[k] ?? "";
    if (row && !removed) saved[k] = true;
    else if (live && !removed) fromEnv[k] = true;
    info[k] = {
      source: removed ? "removed" : row ? "panel" : live ? "server file" : "none",
      preview: removed ? "" : maskCred(k, live),
      updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
    };
  }
  res.json({ saved, fromEnv, info });
});

/** Full value of one key, only after the admin types their password again. Logged; 5 wrong tries = 10 min block. */
router.post("/credentials/reveal", ...adminOnly, async (req, res) => {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return; }
  const key = String(req.body?.key ?? "");
  if (!ALLOWED_CRED_KEYS.has(key)) { res.status(400).json({ error: "Invalid credential key" }); return; }
  const t = revealTries.get(user.id);
  if (t && t.n >= 5 && t.until > Date.now()) { res.status(429).json({ error: "Too many wrong passwords. Wait 10 minutes." }); return; }
  const [row] = await db.select({ h: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  const pw = String(req.body?.password ?? "");
  if (!pw || !row?.h || !(await compare(pw, row.h))) {
    const cur = t && t.until > Date.now() ? t : { n: 0, until: Date.now() + 10 * 60_000 };
    revealTries.set(user.id, { n: cur.n + 1, until: cur.until });
    logger.warn({ admin: user.id, key }, "Credential reveal refused: wrong password");
    res.status(403).json({ error: "Wrong password." }); return;
  }
  revealTries.delete(user.id);
  logger.info({ admin: user.id, key }, "Credential revealed to admin");
  res.json({ key, value: process.env[key] ?? "" });
});

router.post("/credentials", ...adminOnly, async (req, res) => {
  const { key, value } = req.body;
  if (!key || typeof key !== "string" || !ALLOWED_CRED_KEYS.has(key)) {
    res.status(400).json({ error: "Invalid credential key" });
    return;
  }
  if (!value || typeof value !== "string" || value.trim() === CRED_REMOVED) {
    res.status(400).json({ error: "Value is required" });
    return;
  }
  const dbKey = `${CRED_PREFIX}${key}`;
  const trimmed = value.trim();
  const encrypted = encryptToken(trimmed)!;
  await db.insert(platformSettings)
    .values({ key: dbKey, value: encrypted, updatedAt: new Date() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: encrypted, updatedAt: new Date() } });
  process.env[key] = trimmed;
  logger.info({ key }, "Credential saved in panel");
  res.json({ success: true });
});

/** Remove = really off: a marker is saved so a copy in the server file (.env) is ignored too, also after restarts. */
router.delete("/credentials/:key", ...adminOnly, async (req, res) => {
  const key = String(req.params.key ?? "");
  if (!ALLOWED_CRED_KEYS.has(key)) {
    res.status(400).json({ error: "Invalid credential key" });
    return;
  }
  const dbKey = `${CRED_PREFIX}${key}`;
  await db.insert(platformSettings)
    .values({ key: dbKey, value: CRED_REMOVED, updatedAt: new Date() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: CRED_REMOVED, updatedAt: new Date() } });
  delete process.env[key];
  logger.info({ key }, "Credential removed in panel");
  res.json({ success: true });
});

router.get("/mcp-tools", ...adminOnly, (_req, res) => {
  const catalog = createToolCatalog();
  // Normalise to the shape the frontend expects: { name, desc }
  const toolsByPlatform = Object.fromEntries(
    Object.entries(catalog).map(([platform, tools]) => [
      platform,
      tools.map((t) => ({ name: t.name, desc: t.description })),
    ])
  );
  const totalTools = Object.values(toolsByPlatform).reduce((s, t) => s + t.length, 0);
  res.json({ toolsByPlatform, totalTools, mcpEndpoint: "/mcp/sse", transport: "SSE", systemPromptEnabled: true });
});

router.get("/campaigns", ...adminOnly, async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 100);
  const offset = Number(req.query.offset ?? 0);
  const platform = req.query.platform as string | undefined;
  const userId = req.query.userId as string | undefined;

  const where = and(
    platform ? eq(campaignDrafts.platform, platform) : undefined,
    userId ? eq(campaignDrafts.userId, userId) : undefined,
  );

  const drafts = await db.select({
    id: campaignDrafts.id,
    userId: campaignDrafts.userId,
    platform: campaignDrafts.platform,
    stepCompleted: campaignDrafts.stepCompleted,
    status: campaignDrafts.status,
    draftData: campaignDrafts.draftData,
    createdAt: campaignDrafts.createdAt,
    updatedAt: campaignDrafts.updatedAt,
    userEmail: users.email,
  }).from(campaignDrafts)
    .leftJoin(users, eq(campaignDrafts.userId, users.id))
    .where(where)
    .orderBy(desc(campaignDrafts.createdAt))
    .limit(limit).offset(offset);

  const [total] = await db.select({ count: count() }).from(campaignDrafts).where(where);
  res.json({ campaigns: drafts, total: Number(total.count), limit, offset });
});

router.get("/assets", ...adminOnly, async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 100);
  const offset = Number(req.query.offset ?? 0);

  const assetList = await db.select({
    id: assets.id,
    userId: assets.userId,
    platform: assets.platform,
    assetType: assets.assetType,
    externalId: assets.externalId,
    publicUrl: assets.publicUrl,
    name: assets.name,
    createdAt: assets.createdAt,
    userEmail: users.email,
  }).from(assets)
    .leftJoin(users, eq(assets.userId, users.id))
    .orderBy(desc(assets.createdAt))
    .limit(limit).offset(offset);

  const [total] = await db.select({ count: count() }).from(assets);
  res.json({ assets: assetList, total: Number(total.count), limit, offset });
});

router.get("/api-health", ...adminOnly, async (_req, res) => {
  const platformApis = [
    { platform: "google_ads", name: "Google Ads", endpoint: `https://googleads.googleapis.com/${process.env.GOOGLE_ADS_API_VERSION ?? "v26"}/`, requiredEnv: "GOOGLE_CLIENT_ID" },
    { platform: "meta_ads", name: "Meta Ads", endpoint: "https://graph.facebook.com/v25.0/", requiredEnv: "META_APP_ID" },
    { platform: "linkedin_ads", name: "LinkedIn Ads", endpoint: "https://api.linkedin.com/v2/", requiredEnv: "LINKEDIN_CLIENT_ID" },
    { platform: "tiktok_ads", name: "TikTok Ads", endpoint: "https://business-api.tiktok.com/open_api/v1.3/", requiredEnv: "TIKTOK_APP_ID" },
    { platform: "amazon_ads", name: "Amazon Ads", endpoint: "https://advertising-api.amazon.com", requiredEnv: "AMAZON_ADS_CLIENT_ID" },
    { platform: "microsoft_ads", name: "Microsoft Advertising", endpoint: "https://ads.microsoft.com", requiredEnv: "MICROSOFT_ADS_CLIENT_ID" },
    { platform: "chatgpt_ads", name: "ChatGPT Ads", endpoint: "https://api.openai.com/v1", requiredEnv: "OPENAI_API_KEY" },
  ];

  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);

  const results = await Promise.all(platformApis.map(async (p) => {
    const configured = !!process.env[p.requiredEnv];
    const recentErrors = await db.select({ count: count() }).from(toolCalls)
      .where(and(
        eq(toolCalls.platform, p.platform),
        eq(toolCalls.status, "error"),
        gte(toolCalls.createdAt, oneHourAgo),
      ));
    const recentTotal = await db.select({ count: count() }).from(toolCalls)
      .where(and(
        eq(toolCalls.platform, p.platform),
        gte(toolCalls.createdAt, oneHourAgo),
      ));
    const errorCount = Number(recentErrors[0]?.count ?? 0);
    const totalCount = Number(recentTotal[0]?.count ?? 0);
    const errorRate = totalCount > 0 ? errorCount / totalCount : 0;
    return {
      platform: p.platform,
      name: p.name,
      configured,
      recentErrors: errorCount,
      recentTotal: totalCount,
      errorRate: Math.round(errorRate * 100),
      status: !configured ? "unconfigured" : errorRate > 0.5 ? "degraded" : "healthy",
    };
  }));

  res.json({ health: results, checkedAt: now.toISOString() });
});

router.get("/token-expiry", ...adminOnly, async (_req, res) => {
  const now = new Date();
  const sevenDaysFromNow = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const allAccounts = await db.select({
    id: connectedAccounts.id,
    userId: connectedAccounts.userId,
    platform: connectedAccounts.platform,
    accountName: connectedAccounts.accountName,
    tokenExpiresAt: connectedAccounts.tokenExpiresAt,
    updatedAt: connectedAccounts.updatedAt,
    userEmail: users.email,
  }).from(connectedAccounts)
    .leftJoin(users, eq(connectedAccounts.userId, users.id))
    .orderBy(connectedAccounts.tokenExpiresAt);

  const expiringSoon = allAccounts.filter((a) =>
    a.tokenExpiresAt && a.tokenExpiresAt <= sevenDaysFromNow
  );
  const expired = allAccounts.filter((a) =>
    a.tokenExpiresAt && a.tokenExpiresAt < now
  );

  res.json({
    all: allAccounts,
    expiringSoon,
    expired,
    checkedAt: now.toISOString(),
  });
});

router.get("/looker-templates", ...adminOnly, async (_req, res) => {
  const { getTemplateRegistry } = await import("./looker.js");
  const registry = await getTemplateRegistry();
  res.json({ templates: registry });
});

router.patch("/looker-templates", ...adminOnly, async (req, res) => {
  const { setTemplateOverrides, getTemplateRegistry } = await import("./looker.js");
  const raw = req.body?.updates;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    res.status(400).json({ error: "Body must be { updates: { 'platform:template': 'reportId', ... } }" });
    return;
  }
  const validKeys = new Set((await getTemplateRegistry()).map((t) => t.id));
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== "string" || !validKeys.has(k)) {
      res.status(400).json({ error: `Unknown template key '${k}'. Valid keys: ${Array.from(validKeys).join(", ")}` });
      return;
    }
    if (v !== null && v !== undefined && typeof v !== "string") {
      res.status(400).json({ error: `Value for '${k}' must be a string (got ${typeof v}).` });
      return;
    }
    cleaned[k] = typeof v === "string" ? v : "";
  }
  await setTemplateOverrides(cleaned);
  const registry = await getTemplateRegistry();
  res.json({ templates: registry, ok: true });
});

export default router;

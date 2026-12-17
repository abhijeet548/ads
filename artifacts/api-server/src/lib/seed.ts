import { hash } from "bcryptjs";
import { db, users, connectedAccounts, toolCalls } from "@workspace/db";
import { eq, count } from "drizzle-orm";
import { logger } from "./logger.js";

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? "").split(",").map(e => e.trim()).filter(Boolean);
const ADMIN_PASSWORD = process.env.ADMIN_SEED_PASSWORD;
const SALT_ROUNDS = 12;

export async function seedAdminUsers() {
  if (ADMIN_EMAILS.length === 0) return;
  if (!ADMIN_PASSWORD) {
    logger.warn("ADMIN_SEED_PASSWORD is not set; skipping admin user seed");
    return;
  }

  for (const email of ADMIN_EMAILS) {
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing) {
      logger.info({ email }, "Admin user already exists, skipping seed");
      continue;
    }

    const passwordHash = await hash(ADMIN_PASSWORD, SALT_ROUNDS);
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      email,
      name: email.split("@")[0],
      passwordHash,
      plan: "max",
    });
    logger.info({ email }, "Seeded admin user into database");
  }
}

export async function seedDemoData() {
  // Only seed demo data if explicitly requested or if in production with no users beyond admin
  const shouldSeed = process.env.SEED_DEMO_DATA === "true";
  if (!shouldSeed) return;

  const [userCount] = await db.select({ count: count() }).from(users);
  if (Number(userCount.count) > 5) {
    logger.info("Demo data already seeded, skipping");
    return;
  }

  logger.info("Seeding demo data…");

  const demoUsers = [
    { email: "sarah.chen@techcorp.io", name: "Sarah Chen", plan: "pro" as const, toolCallsUsed: 312 },
    { email: "marcus.johnson@brandmedia.com", name: "Marcus Johnson", plan: "plus" as const, toolCallsUsed: 87 },
    { email: "priya.patel@growthco.io", name: "Priya Patel", plan: "max" as const, toolCallsUsed: 1840 },
    { email: "james.wilson@adagency.co", name: "James Wilson", plan: "pro" as const, toolCallsUsed: 445 },
    { email: "lisa.nguyen@ecomm.store", name: "Lisa Nguyen", plan: "free" as const, toolCallsUsed: 11 },
    { email: "tom.baker@startup.xyz", name: "Tom Baker", plan: "plus" as const, toolCallsUsed: 134 },
    { email: "aisha.okafor@digitalfirst.ng", name: "Aisha Okafor", plan: "pro" as const, toolCallsUsed: 278 },
  ];

  const createdUserIds: Array<{ id: string; plan: string }> = [];

  for (const u of demoUsers) {
    const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, u.email)).limit(1);
    if (existing) {
      createdUserIds.push({ id: existing.id, plan: u.plan });
      continue;
    }
    const passwordHash = await hash("Demo2025!", SALT_ROUNDS);
    const id = crypto.randomUUID();
    // Stagger created_at dates over the past 90 days
    const daysAgo = Math.floor(Math.random() * 90);
    const createdAt = new Date(Date.now() - daysAgo * 86400000);
    await db.insert(users).values({
      id,
      email: u.email,
      name: u.name,
      passwordHash,
      plan: u.plan,
      toolCallsUsed: u.toolCallsUsed,
      createdAt,
    });
    createdUserIds.push({ id, plan: u.plan });
  }

  // Seed connected accounts
  const platformPool: Array<
    | "google_ads"
    | "meta_ads"
    | "linkedin_ads"
    | "tiktok_ads"
    | "amazon_ads"
    | "microsoft_ads"
    | "chatgpt_ads"
  > = [
    "google_ads", "meta_ads", "linkedin_ads", "tiktok_ads", "amazon_ads", "microsoft_ads", "chatgpt_ads"
  ];
  const platformNames: Record<string, string[]> = {
    google_ads: ["TechCorp — Main", "Brand Q4 2024", "Growth Account"],
    meta_ads: ["Sarah's Business Page", "Marcus Media", "Priya Ads"],
    linkedin_ads: ["B2B Pipeline", "Recruitment Drive"],
    tiktok_ads: ["TikTok Performance", "TikTok Scale"],
    amazon_ads: ["Amazon Sponsored Products Store", "Amazon Brand Showcase"],
    microsoft_ads: ["Microsoft Bing Search Primary", "Bing Audience Network"],
    chatgpt_ads: ["ChatGPT Direct Inquiries", "ChatGPT Sponsored Unit"],
  };

  for (const { id: userId } of createdUserIds.slice(0, 5)) {
    const numPlatforms = Math.floor(Math.random() * 3) + 1;
    const chosenPlatforms = platformPool.slice(0, numPlatforms);
    for (const platform of chosenPlatforms) {
      const [existing] = await db.select({ id: connectedAccounts.id })
        .from(connectedAccounts)
        .where(eq(connectedAccounts.userId, userId))
        .limit(1);
      if (existing) continue;
      const names = platformNames[platform];
      const accountName = names[Math.floor(Math.random() * names.length)];
      await db.insert(connectedAccounts).values({
        userId,
        platform,
        accountId: `demo_${platform}_${userId.slice(0, 8)}`,
        accountName,
        accessToken: `demo_token_${Math.random().toString(36).slice(2)}`,
        refreshToken: `demo_refresh_${Math.random().toString(36).slice(2)}`,
        tokenExpiresAt: new Date(Date.now() + 30 * 86400000),
      });
    }
  }

  // Seed tool calls over the past 30 days
  const toolNames = [
    "list_campaigns", "get_campaign_performance", "create_campaign",
    "update_campaign_budget", "pause_campaign", "get_ad_insights",
    "list_ad_sets", "create_ad_set", "get_keywords",
  ];
  const statuses: Array<"success" | "error" | "rate_limited"> = ["success", "success", "success", "success", "success", "error", "rate_limited"];

  for (const { id: userId } of createdUserIds) {
    const numCalls = Math.floor(Math.random() * 60) + 10;
    for (let i = 0; i < numCalls; i++) {
      const daysAgo = Math.floor(Math.random() * 30);
      const hoursAgo = Math.floor(Math.random() * 24);
      const createdAt = new Date(Date.now() - daysAgo * 86400000 - hoursAgo * 3600000);
      const platform = platformPool[Math.floor(Math.random() * platformPool.length)];
      const toolName = toolNames[Math.floor(Math.random() * toolNames.length)];
      const status = statuses[Math.floor(Math.random() * statuses.length)];
      await db.insert(toolCalls).values({
        userId,
        toolName,
        platform,
        status,
        durationMs: Math.floor(Math.random() * 800) + 100,
        createdAt,
      });
    }
  }

  logger.info("Demo data seeded successfully");
}

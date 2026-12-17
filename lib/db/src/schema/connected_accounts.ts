import { pgTable, serial, varchar, text, timestamp, pgEnum, json, unique } from "drizzle-orm/pg-core";

export const platformEnum = pgEnum("platform", [
  "google_ads",
  "meta_ads",
  "linkedin_ads",
  "tiktok_ads",
  "amazon_ads",
  "chatgpt_ads",
  "microsoft_ads",
  "pinterest_ads",
  "x_ads",
  "reddit_ads",
]);

export const connectedAccounts = pgTable("connected_accounts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  platform: platformEnum("platform").notNull(),
  accountId: varchar("account_id", { length: 255 }).notNull(),
  accountName: varchar("account_name", { length: 255 }),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token"),
  tokenExpiresAt: timestamp("token_expires_at"),
  scopes: text("scopes"),
  metadata: json("metadata"),
  googleCustomerId: varchar("google_customer_id", { length: 50 }),
  metaAccountId: varchar("meta_account_id", { length: 100 }),
  tiktokAdvertiserId: varchar("tiktok_advertiser_id", { length: 100 }),
  linkedinAccountUrn: varchar("linkedin_account_urn", { length: 200 }),
  amazonProfileId: varchar("amazon_profile_id", { length: 100 }),
  microsoftAccountId: varchar("microsoft_account_id", { length: 100 }),
  chatgptAccountId: varchar("chatgpt_account_id", { length: 100 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [unique("connected_accounts_user_platform_unique").on(t.userId, t.platform)]);

export type ConnectedAccount = typeof connectedAccounts.$inferSelect;
export type NewConnectedAccount = typeof connectedAccounts.$inferInsert;

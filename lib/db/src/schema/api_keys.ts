import { json, pgTable, serial, varchar, timestamp } from "drizzle-orm/pg-core";

export const apiKeys = pgTable("api_keys", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  keyHash: varchar("key_hash", { length: 255 }).notNull().unique(),
  keyPrefix: varchar("key_prefix", { length: 12 }).notNull(),
  name: varchar("name", { length: 255 }).default("Default Key"),
  lastUsedAt: timestamp("last_used_at"),
  // Panel-chat turn keys carry that chat's accounts: the MCP server refuses tools on any other account.
  scope: json("scope").$type<{ mode: string; accounts: { platform: string; id: string; name?: string }[] }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type ApiKey = typeof apiKeys.$inferSelect;
export type NewApiKey = typeof apiKeys.$inferInsert;

import { pgTable, serial, varchar, timestamp } from "drizzle-orm/pg-core";

export const assets = pgTable("assets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 50 }).notNull(),
  assetType: varchar("asset_type", { length: 20 }).notNull(),
  externalId: varchar("external_id", { length: 500 }),
  publicUrl: varchar("public_url", { length: 1000 }),
  name: varchar("name", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type Asset = typeof assets.$inferSelect;
export type NewAsset = typeof assets.$inferInsert;

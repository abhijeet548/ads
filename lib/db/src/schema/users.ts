import { pgTable, varchar, integer, timestamp, pgEnum, json } from "drizzle-orm/pg-core";

export const planEnum = pgEnum("plan", ["free", "plus", "pro", "max"]);

export const users = pgTable("users", {
  id: varchar("id", { length: 36 }).primaryKey(),
  clerkId: varchar("clerk_id", { length: 255 }).unique(),
  email: varchar("email", { length: 255 }).notNull().unique(),
  name: varchar("name", { length: 255 }),
  passwordHash: varchar("password_hash", { length: 255 }),
  googleId: varchar("google_id", { length: 255 }).unique(),
  facebookId: varchar("facebook_id", { length: 255 }).unique(),
  linkedinId: varchar("linkedin_id", { length: 255 }).unique(),
  avatarUrl: varchar("avatar_url", { length: 500 }),
  plan: planEnum("plan").default("free").notNull(),
  toolCallsUsed: integer("tool_calls_used").default(0).notNull(),
  toolCallsResetAt: timestamp("tool_calls_reset_at"),
  defaultAccountIds: json("default_account_ids"),
  metadata: json("metadata"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

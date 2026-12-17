import { pgTable, serial, varchar, timestamp, text } from "drizzle-orm/pg-core";

export const oauthCodes = pgTable("oauth_codes", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 255 }).notNull().unique(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  clientId: varchar("client_id", { length: 255 }).notNull().default(""),
  redirectUri: text("redirect_uri").notNull().default(""),
  codeChallenge: varchar("code_challenge", { length: 255 }).notNull().default(""),
  codeChallengeMethod: varchar("code_challenge_method", { length: 10 }).notNull().default("S256"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type OauthCode = typeof oauthCodes.$inferSelect;
export type NewOauthCode = typeof oauthCodes.$inferInsert;

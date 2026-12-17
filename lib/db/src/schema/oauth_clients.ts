import { pgTable, varchar, timestamp, jsonb } from "drizzle-orm/pg-core";

export const oauthClients = pgTable("oauth_clients", {
  clientId: varchar("client_id", { length: 64 }).primaryKey(),
  clientName: varchar("client_name", { length: 255 }).notNull().default("MCP Client"),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull().default([]),
  grantTypes: jsonb("grant_types").$type<string[]>().notNull().default(["authorization_code"]),
  responseTypes: jsonb("response_types").$type<string[]>().notNull().default(["code"]),
  tokenEndpointAuthMethod: varchar("token_endpoint_auth_method", { length: 32 }).notNull().default("none"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type OauthClient = typeof oauthClients.$inferSelect;
export type NewOauthClient = typeof oauthClients.$inferInsert;

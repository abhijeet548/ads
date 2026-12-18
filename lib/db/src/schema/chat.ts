import { pgTable, serial, varchar, text, integer, json, timestamp, index } from "drizzle-orm/pg-core";

/**
 * Assistant chat in the panel (ChatGPT-style). Sessions belong to one user.
 * The assistant reads data and drafts operations; anything that changes an ad account goes through
 * the normal engine (operations -> PAUSED build -> review), never directly from chat.
 */
export const chatSessions = pgTable("chat_sessions", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  title: varchar("title", { length: 200 }).notNull().default("New chat"),
  // Which ad accounts this chat works on (chosen when the chat starts). null = not chosen yet (old chats).
  scope: json("scope").$type<{ mode: "accounts" | "bulk"; accounts: { platform: "google_ads" | "meta_ads"; id: string; name?: string; currency?: string }[]; bulk?: { fileId: string; name: string; rows: number; mapping?: string[] } }>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (t) => [index("chat_sessions_user_idx").on(t.userId, t.updatedAt)]);

export const chatMessages = pgTable("chat_messages", {
  id: serial("id").primaryKey(),
  sessionId: varchar("session_id", { length: 36 }).notNull().references(() => chatSessions.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 16 }).notNull(),            // user | assistant
  text: text("text").notNull().default(""),                   // what the panel shows
  attachments: json("attachments").$type<ChatAttachment[]>().default([]),
  // Exact API messages of this turn (user content as sent, assistant blocks, tool results), replayed unchanged.
  apiMessages: json("api_messages").$type<unknown[]>().default([]),
  meta: json("meta").$type<Record<string, unknown>>().default({}), // tool activity, draft operations, usage
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("chat_messages_session_idx").on(t.sessionId, t.id)]);

export const chatFiles = pgTable("chat_files", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  mime: varchar("mime", { length: 120 }).notNull(),
  size: integer("size").notNull(),
  storedName: varchar("stored_name", { length: 80 }).notNull(),
  publicUrl: varchar("public_url", { length: 500 }),           // images and videos (usable as ad creatives)
  project: varchar("project", { length: 120 }),               // which project/campaign the uploader said it is for
  sessionId: varchar("session_id", { length: 36 }),           // chat it was uploaded in
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export interface ChatAttachment { fileId: string; name: string; mime: string; size: number; url?: string; project?: string }
export type ChatSession = typeof chatSessions.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type ChatFile = typeof chatFiles.$inferSelect;

/** Login audit: every panel sign-in (success and failure) and every Claude-connector authorization, with IP. */
export const loginEvents = pgTable("login_events", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }),
  email: varchar("email", { length: 255 }).notNull().default(""),
  method: varchar("method", { length: 30 }).notNull(),      // password | signup | google | facebook | linkedin | claude_connector
  success: integer("success").notNull(),                   // 1 | 0
  ip: varchar("ip", { length: 64 }),
  userAgent: varchar("user_agent", { length: 300 }),
  detail: varchar("detail", { length: 200 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("login_events_user_idx").on(t.userId, t.id)]);

/** A person's OWN Claude subscription for the panel chat (token from `claude setup-token`), used only for that person. */
export const claudeLinks = pgTable("claude_links", {
  userId: varchar("user_id", { length: 36 }).primaryKey(),
  encryptedToken: text("encrypted_token").notNull(),
  hint: varchar("hint", { length: 40 }).notNull().default(""),
  lastError: varchar("last_error", { length: 300 }),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Who did what (Team → Activity log): panel changes, AI tool actions, campaign submissions. Never stores secrets. */
export const activityLog = pgTable("activity_log", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  actorId: varchar("actor_id", { length: 36 }),
  actorEmail: varchar("actor_email", { length: 255 }),
  kind: varchar("kind", { length: 20 }).notNull(), // action | tool | denied
  action: varchar("action", { length: 200 }).notNull(),
  target: varchar("target", { length: 300 }),
  ok: integer("ok").default(1).notNull(),
  via: varchar("via", { length: 20 }), // panel | chat | claude
  ip: varchar("ip", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (t) => [index("activity_log_ws_idx").on(t.workspaceId, t.id), index("activity_log_actor_idx").on(t.actorId, t.id)]);
export type ActivityLogRow = typeof activityLog.$inferSelect;

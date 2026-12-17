import { pgTable, serial, varchar, integer, timestamp, pgEnum, json } from "drizzle-orm/pg-core";

export const toolCallStatusEnum = pgEnum("tool_call_status", ["success", "error", "rate_limited"]);

export const toolCalls = pgTable("tool_calls", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  apiKeyId: integer("api_key_id"),
  toolName: varchar("tool_name", { length: 255 }).notNull(),
  platform: varchar("platform", { length: 50 }),
  status: toolCallStatusEnum("status").default("success").notNull(),
  durationMs: integer("duration_ms"),
  requestPayload: json("request_payload"),
  responsePayload: json("response_payload"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type ToolCall = typeof toolCalls.$inferSelect;
export type NewToolCall = typeof toolCalls.$inferInsert;

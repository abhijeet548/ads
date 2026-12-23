import { pgTable, varchar, timestamp, jsonb, text, index } from "drizzle-orm/pg-core";

/** Background creative jobs (agentic/creativeEngine.ts): started from a chat or a build, results saved in the Library. */
export const creativeJobs = pgTable("creative_jobs", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  project: varchar("project", { length: 120 }).notNull(),
  factsKey: varchar("facts_key", { length: 64 }).notNull(),
  status: varchar("status", { length: 20 }).notNull(),          // running | done | failed
  step: text("step"),
  input: jsonb("input").notNull(),
  result: jsonb("result"),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [index("creative_jobs_user_project").on(t.userId, t.project)]);

export type CreativeJob = typeof creativeJobs.$inferSelect;

import { pgTable, varchar, timestamp, primaryKey } from "drizzle-orm/pg-core";

/** Email alerts already sent: each campaign run + status is emailed once (agentic/emailAlerts.ts). */
export const emailAlerts = pgTable("email_alerts", {
  runId: varchar("run_id", { length: 36 }).notNull(),
  status: varchar("status", { length: 30 }).notNull(),
  sentAt: timestamp("sent_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.runId, t.status] })]);

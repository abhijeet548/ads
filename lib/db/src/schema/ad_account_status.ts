import { pgTable, varchar, timestamp, primaryKey, boolean, serial, index, jsonb, text } from "drizzle-orm/pg-core";

/** Ad account status per workspace (active / suspended / cancelled / closed / no longer seen in its MCC), refreshed every hour (agentic/accountHealth.ts). */
export const adAccountStatus = pgTable("ad_account_status", {
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 30 }).notNull(),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  name: varchar("name", { length: 300 }),
  status: varchar("status", { length: 30 }).notNull(),
  managerId: varchar("manager_id", { length: 40 }),
  managerName: varchar("manager_name", { length: 300 }),
  changedAt: timestamp("changed_at").notNull().defaultNow(),
  checkedAt: timestamp("checked_at").notNull().defaultNow(),
  sinceFirstCheck: boolean("since_first_check").notNull().default(true),
  note: varchar("note", { length: 500 }),
  noteBy: varchar("note_by", { length: 255 }),
  noteAt: timestamp("note_at"),
  /** Tracking + disapproved ads of active accounts with campaigns in the panel (accountHealth.ts). */
  health: jsonb("health"),
  healthAt: timestamp("health_at"),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.accountId] })]);

/** Every status change seen between two checks (suspended, active again, closed, NEW in an MCC, REMOVED = no longer seen in its MCC). */
export const adAccountStatusLog = pgTable("ad_account_status_log", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 30 }).notNull(),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  name: varchar("name", { length: 300 }),
  fromStatus: varchar("from_status", { length: 30 }).notNull(),
  toStatus: varchar("to_status", { length: 30 }).notNull(),
  seenAt: timestamp("seen_at").notNull().defaultNow(),
  prevCheckAt: timestamp("prev_check_at"),
  managerId: varchar("manager_id", { length: 40 }),
  managerName: varchar("manager_name", { length: 300 }),
}, (t) => [index("ad_account_status_log_ws_idx").on(t.workspaceId, t.seenAt.desc())]);

/** Daily performance watch items (perfWatch.ts); kind 'checked' with account '-' marks the day as done. */
export const perfAlerts = pgTable("perf_alerts", {
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 30 }).notNull(),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  day: varchar("day", { length: 10 }).notNull(),
  kind: varchar("kind", { length: 30 }).notNull(),
  detail: text("detail").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.accountId, t.day, t.kind] })]);

/** Extra accounts added to the Performance page by hand (perfWatch.ts); limit PERF_WATCH_LIMIT (default 25). */
export const perfWatchAccounts = pgTable("perf_watch_accounts", {
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 30 }).notNull(),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  addedBy: varchar("added_by", { length: 36 }),
  addedAt: timestamp("added_at").notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.accountId] })]);

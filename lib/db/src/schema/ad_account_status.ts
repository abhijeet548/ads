import { pgTable, varchar, timestamp, primaryKey, boolean, serial, index, jsonb, text, doublePrecision, integer, unique } from "drizzle-orm/pg-core";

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
  /** Appeals priority list (agentic/appeals.ts): spend in the last 90 days (account currency) + the ads' websites. */
  spend90: doublePrecision("spend90"),
  currency: varchar("currency", { length: 8 }),
  domains: jsonb("domains"),
  factsAt: timestamp("facts_at"),
  /** Why Google would not let us read it (e.g. "can't be accessed … deactivated"). */
  factsError: text("facts_error"),
  /** Payments profile of the account (appeals: whose name it runs under; same profile = linked suspended accounts). */
  payProfileId: varchar("pay_profile_id", { length: 40 }),
  payProfileName: varchar("pay_profile_name", { length: 300 }),
  payChecked: boolean("pay_checked").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.platform, t.accountId] })]);

/** Appeal helper (agentic/appeals.ts): one row per prepared appeal; outcome set by the hourly status check. */
export const accountAppeals = pgTable("account_appeals", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 30 }).notNull().default("google_ads"),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  name: varchar("name", { length: 300 }),
  managerId: varchar("manager_id", { length: 40 }),
  reasonText: text("reason_text").notNull(),
  reasonType: varchar("reason_type", { length: 30 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("preparing"),
  evidence: jsonb("evidence"),
  report: jsonb("report"),
  draft: text("draft"),
  error: text("error"),
  notes: text("notes"),
  createdBy: varchar("created_by", { length: 255 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  preparedAt: timestamp("prepared_at"),
  sentBy: varchar("sent_by", { length: 255 }),
  sentAt: timestamp("sent_at"),
  outcomeAt: timestamp("outcome_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  fix: jsonb("fix"),
  /** What the team wants to tell Google (checked against the account, not trusted). */
  claims: text("claims"),
  /** auto | agency (our company's name) | client (the client's name) */
  runsUnder: varchar("runs_under", { length: 10 }).notNull().default("auto"),
  /** decideOwner() result: whose name the appeal and the documents are in. */
  owner: jsonb("owner"),
  /** Answers to the questions asked before the appeal ({ values, docs }). */
  answers: jsonb("answers"),
}, (t) => [index("account_appeals_ws_idx").on(t.workspaceId, t.accountId, t.id.desc())]);

/** Our company's details for appeals run in our name (Appeals → Our company details), one row per workspace. */
export const appealCompany = pgTable("appeal_company", {
  workspaceId: varchar("workspace_id", { length: 36 }).primaryKey(),
  legalName: varchar("legal_name", { length: 300 }).notNull().default(""),
  otherNames: text("other_names").notNull().default(""),
  gst: varchar("gst", { length: 40 }).notNull().default(""),
  address: text("address").notNull().default(""),
  website: varchar("website", { length: 300 }).notNull().default(""),
  phone: varchar("phone", { length: 40 }).notNull().default(""),
  email: varchar("email", { length: 200 }).notNull().default(""),
  documents: text("documents").notNull().default(""),
  updatedBy: varchar("updated_by", { length: 255 }),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** One-click landing page fix for an appeal (agentic/appealFix.ts, 30 Dec 2026): one row per page file. */
export const appealFixPages = pgTable("appeal_fix_pages", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  appealId: integer("appeal_id").notNull(),
  bucket: varchar("bucket", { length: 222 }).notNull(),
  objectName: text("object_name").notNull(),
  url: text("url"),
  state: varchar("state", { length: 20 }).notNull(),
  done: jsonb("done"),
  human: jsonb("human"),
  genSeen: varchar("gen_seen", { length: 40 }),
  genWritten: varchar("gen_written", { length: 40 }),
  backup: text("backup"),
  live: varchar("live", { length: 20 }),
  times: integer("times").notNull().default(0),
  fixedAt: timestamp("fixed_at"),
  checkedAt: timestamp("checked_at"),
}, (t) => [unique("appeal_fix_pages_obj").on(t.workspaceId, t.appealId, t.bucket, t.objectName), index("appeal_fix_pages_appeal_idx").on(t.appealId)]);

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

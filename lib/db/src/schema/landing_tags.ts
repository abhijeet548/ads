import { pgTable, varchar, timestamp, primaryKey, serial, index, jsonb, text, integer, boolean, unique } from "drizzle-orm/pg-core";

/** Landing page tags (agentic/landingTags.ts): one row per scan the admin starts (read-only preview in phase 1). */
export const landingTagScans = pgTable("landing_tag_scans", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  status: varchar("status", { length: 20 }).notNull().default("running"),
  rangeFrom: timestamp("range_from"),
  rangeTo: timestamp("range_to"),
  sites: jsonb("sites"),
  progress: text("progress"),
  counts: jsonb("counts"),
  error: text("error"),
  createdBy: varchar("created_by", { length: 255 }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
}, (t) => [index("landing_tag_scans_ws_idx").on(t.workspaceId, t.id.desc())]);

/** Every page of a scan with its end state (planned / already / skipped / failed) and the reason. */
export const landingTagPages = pgTable("landing_tag_pages", {
  id: serial("id").primaryKey(),
  scanId: integer("scan_id").notNull(),
  bucket: varchar("bucket", { length: 222 }).notNull(),
  objectName: text("object_name").notNull(),
  generation: varchar("generation", { length: 40 }),
  createdAtGcs: timestamp("created_at_gcs"),
  updatedAtGcs: timestamp("updated_at_gcs"),
  size: integer("size"),
  url: text("url"),
  state: varchar("state", { length: 20 }).notNull(),
  reason: text("reason"),
  plan: jsonb("plan"),
  found: jsonb("found"),
  accounts: jsonb("accounts"),
  flags: jsonb("flags"),
}, (t) => [index("landing_tag_pages_scan_idx").on(t.scanId, t.state)]);

/** Per Google Ads account, cached 24 h: where its active ads send traffic, and its lead conversion tag. */
export const landingTagAccounts = pgTable("landing_tag_accounts", {
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  accountId: varchar("account_id", { length: 40 }).notNull(),
  managerId: varchar("manager_id", { length: 40 }),
  urls: jsonb("urls"),
  conv: jsonb("conv"),
  readAt: timestamp("read_at"),
  convAt: timestamp("conv_at"),
  error: text("error"),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.accountId] })]);

/** Apply automatically (agentic/landingApply.ts, 30 Dec 2026): websites an admin turned on; the keeper keeps their tag in place. */
export const landingTagManaged = pgTable("landing_tag_managed", {
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  bucket: varchar("bucket", { length: 222 }).notNull(),
  folder: text("folder").notNull().default(""),
  website: text("website").notNull(),
  auto: boolean("auto").notNull().default(true),
  status: varchar("status", { length: 20 }).notNull().default("queued"),
  note: text("note"),
  counts: jsonb("counts"),
  addedBy: varchar("added_by", { length: 255 }),
  addedAt: timestamp("added_at").notNull().defaultNow(),
  lastRunAt: timestamp("last_run_at"),
  lastFullAt: timestamp("last_full_at"),
}, (t) => [primaryKey({ name: "landing_tag_managed_pkey", columns: [t.workspaceId, t.bucket, t.folder] })]);

/** One row per page file of a managed website: what was found / written, backup, live result. */
export const landingTagApplied = pgTable("landing_tag_applied", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  bucket: varchar("bucket", { length: 222 }).notNull(),
  objectName: text("object_name").notNull(),
  url: text("url"),
  kind: varchar("kind", { length: 20 }),
  awIds: jsonb("aw_ids"),
  sendTos: jsonb("send_tos"),
  accounts: jsonb("accounts"),
  state: varchar("state", { length: 20 }).notNull(),
  reason: text("reason"),
  genSeen: varchar("gen_seen", { length: 40 }),
  genWritten: varchar("gen_written", { length: 40 }),
  backup: text("backup"),
  live: varchar("live", { length: 20 }),
  flags: jsonb("flags"),
  times: integer("times").notNull().default(0),
  firstAt: timestamp("first_at"),
  appliedAt: timestamp("applied_at"),
  checkedAt: timestamp("checked_at"),
}, (t) => [unique("landing_tag_applied_obj").on(t.workspaceId, t.bucket, t.objectName), index("landing_tag_applied_ws_idx").on(t.workspaceId, t.bucket)]);

/** Record of every change the module made (applied, re-applied, undone, failed). */
export const landingTagLog = pgTable("landing_tag_log", {
  id: serial("id").primaryKey(),
  workspaceId: varchar("workspace_id", { length: 36 }).notNull(),
  at: timestamp("at").notNull().defaultNow(),
  bucket: varchar("bucket", { length: 222 }),
  objectName: text("object_name"),
  action: varchar("action", { length: 30 }).notNull(),
  detail: text("detail"),
  actor: varchar("actor", { length: 255 }),
}, (t) => [index("landing_tag_log_ws_idx").on(t.workspaceId, t.id.desc())]);

import { pgTable, varchar, timestamp, primaryKey, serial, index, jsonb, text, integer } from "drizzle-orm/pg-core";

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

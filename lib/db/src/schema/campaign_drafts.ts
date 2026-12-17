import { pgTable, serial, varchar, json, timestamp, pgEnum } from "drizzle-orm/pg-core";

export const campaignDraftStatusEnum = pgEnum("campaign_draft_status", ["draft", "live", "failed"]);

export const campaignDrafts = pgTable("campaign_drafts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id", { length: 36 }).notNull(),
  platform: varchar("platform", { length: 50 }).notNull(),
  stepCompleted: varchar("step_completed", { length: 100 }),
  draftData: json("draft_data"),
  status: campaignDraftStatusEnum("status").default("draft").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export type CampaignDraft = typeof campaignDrafts.$inferSelect;
export type NewCampaignDraft = typeof campaignDrafts.$inferInsert;

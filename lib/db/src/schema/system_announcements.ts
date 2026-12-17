import { pgTable, varchar, text, boolean, timestamp, pgEnum } from "drizzle-orm/pg-core";

export const announcementTypeEnum = pgEnum("announcement_type", ["info", "warning", "success", "error"]);

export const systemAnnouncements = pgTable("system_announcements", {
  id: varchar("id", { length: 36 }).primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  type: announcementTypeEnum("type").default("info").notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export type SystemAnnouncement = typeof systemAnnouncements.$inferSelect;
export type NewSystemAnnouncement = typeof systemAnnouncements.$inferInsert;

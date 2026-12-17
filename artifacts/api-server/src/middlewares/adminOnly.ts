import type { RequestHandler } from "express";
import { db } from "@workspace/db";
import { users } from "@workspace/db";
import { eq } from "drizzle-orm";

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export async function isAdminUser(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return false;
  return ADMIN_EMAILS.includes(user.email);
}

const requireSession: RequestHandler = (req, res, next) => {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
};

const requireAdmin: RequestHandler = async (req, res, next) => {
  const userId = req.session?.userId;
  const ok = await isAdminUser(userId);
  if (!ok) {
    res.status(403).json({ error: "Forbidden — admin access required" });
    return;
  }
  next();
};

export const adminOnly: RequestHandler[] = [requireSession, requireAdmin];

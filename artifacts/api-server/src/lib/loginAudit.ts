import type { Request } from "express";
import { db, loginEvents } from "@workspace/db";
import { logger } from "./logger.js";

/** Records a login attempt with the client IP (nginx restores the real IP behind Cloudflare; app trusts 1 proxy). */
export function recordLogin(req: Request, e: { userId?: string | null; email?: string | null; method: string; success: boolean; detail?: string }) {
  db.insert(loginEvents).values({
    userId: e.userId ?? null,
    email: String(e.email ?? "").toLowerCase().slice(0, 255),
    method: e.method,
    success: e.success ? 1 : 0,
    ip: String(req.ip ?? "").slice(0, 64),
    userAgent: String(req.headers["user-agent"] ?? "").slice(0, 300),
    detail: e.detail?.slice(0, 200) ?? null,
  }).catch((err) => logger.warn({ err: (err as Error).message }, "login audit failed"));
}

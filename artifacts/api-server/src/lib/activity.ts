import type { NextFunction, Request, Response } from "express";
import { db, activityLog, users } from "@workspace/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "../middlewares/sessionAuth.js";
import { logger } from "./logger.js";

/**
 * Activity log (Team page): who did what, when, from where. Written for
 *  - every change made in the panel (any POST/PUT/PATCH/DELETE under /api, described in plain words below),
 *  - every ad-platform tool the AI ran for a person (panel chat + Claude connector),
 *  - every action refused because the person has no access.
 * Request bodies are never stored (they can hold passwords and keys); only a short target (e.g. a campaign name).
 */

export interface ActivityEntry {
  workspaceId: string; actorId?: string | null; actorEmail?: string | null;
  kind: "action" | "tool" | "denied"; action: string; target?: string | null; ok?: boolean; via?: "panel" | "chat" | "claude"; ip?: string | null;
}

export function logActivity(e: ActivityEntry): void {
  void db.insert(activityLog).values({
    workspaceId: e.workspaceId, actorId: e.actorId ?? null, actorEmail: e.actorEmail?.slice(0, 255) ?? null,
    kind: e.kind, action: e.action.slice(0, 200), target: e.target?.slice(0, 300) ?? null, ok: e.ok === false ? 0 : 1,
    via: e.via ?? "panel", ip: e.ip?.slice(0, 64) ?? null,
  }).catch((err) => logger.warn({ err: (err as Error).message }, "activity log write failed"));
}

const emailCache = new Map<string, { email: string; ws: string }>();
/** Workspace + email of a person (cached), for tool logs that only know the actor id. */
export async function actorInfo(actorId: string): Promise<{ email: string; ws: string } | null> {
  const hit = emailCache.get(actorId); if (hit) return hit;
  const [u] = await db.select({ email: users.email, owner: users.teamOwnerId }).from(users).where(eq(users.id, actorId)).limit(1);
  if (!u) return null;
  const v = { email: u.email, ws: u.owner ?? actorId }; emailCache.set(actorId, v); return v;
}

/** Plain words for panel changes. First match wins; ":x" = any one path part. */
const LABELS: [string, string, string][] = [
  ["POST", "/assistant/sessions/:x/messages/:x/submit", "Submitted campaign work from a chat"],
  ["POST", "/assistant/sessions/:x/messages", "Sent a chat message"],
  ["POST", "/assistant/sessions/:x/continue", "Continued a chat reply"],
  ["PUT", "/assistant/sessions/:x/scope", "Chose the accounts of a chat"],
  ["POST", "/assistant/sessions/:x/bulk/submit", "Submitted a bulk sheet from a chat"],
  ["POST", "/assistant/sessions/:x/bulk", "Uploaded a bulk sheet in a chat"],
  ["POST", "/assistant/sessions", "Started a new chat"],
  ["PATCH", "/assistant/sessions/:x", "Renamed a chat"],
  ["DELETE", "/assistant/sessions/:x", "Deleted a chat"],
  ["POST", "/assistant/files", "Uploaded a file"],
  ["PATCH", "/assistant/files/:x", "Changed a file's project"],
  ["DELETE", "/assistant/files/:x", "Deleted a file"],
  ["PUT", "/assistant/claude-link", "Linked a Claude plan to the chat"],
  ["DELETE", "/assistant/claude-link", "Removed the Claude plan link"],
  ["POST", "/assistant/team", "Added a team member"],
  ["PATCH", "/assistant/team/:x", "Changed a team member (role, access or password)"],
  ["DELETE", "/assistant/team/:x", "Removed a team member"],
  ["POST", "/agentic/operations", "Submitted campaign work (create / edit / optimise)"],
  ["POST", "/agentic/batches", "Submitted a batch of new campaigns"],
  ["POST", "/agentic/runs/bulk-review", "Approved or rejected several campaigns"],
  ["POST", "/agentic/runs/:x/review", "Approved or rejected a campaign"],
  ["POST", "/agentic/runs/:x/cancel", "Stopped a campaign build"],
  ["POST", "/agentic/runs/:x/retry", "Retried a campaign build"],
  ["POST", "/agentic/runs/:x/discard", "Discarded an unfinished campaign"],
  ["POST", "/agentic/runs/:x/restore", "Restored a discarded campaign"],
  ["POST", "/assistant/sessions/:x/discard", "Discarded the unfinished campaigns of a chat"],
  ["POST", "/agentic/runs/:x/optimize", "Asked for optimisation of a campaign"],
  ["POST", "/agentic/runs/:x/edit", "Asked for a change to a campaign"],
  ["POST", "/agentic/runs/:x/recreate", "Asked for a new paused copy of a campaign"],
  ["POST", "/agentic/runs/:x/check-live", "Checked if a campaign is on"],
  ["POST", "/agentic/runs/:x/preflight", "Re-ran a campaign's checklist"],
  ["POST", "/agentic/import", "Brought in campaigns from an ad account"],
  ["POST", "/agentic/brain/work", "Started the AI work queue"],
  ["PUT", "/agentic/team-settings", "Changed Team settings"],
  ["POST", "/agentic/team-settings/reset", "Reset Team settings to best"],
  ["POST", "/agentic/account-status/check", "Ran an Account status check"],
  ["POST", "/agentic/account-status/appeals/:x/mark", "Updated an appeal (sent / rejected / note / cancel)"],
  ["POST", "/agentic/account-status/appeals", "Prepared an appeal report"],
  ["PUT", "/agentic/landing-tags/sites", "Changed the landing page buckets"],
  ["POST", "/agentic/landing-tags/sites/import", "Added all buckets from Google Cloud"],
  ["POST", "/agentic/landing-tags/key", "Connected Google Cloud (landing page key)"],
  ["DELETE", "/agentic/landing-tags/key", "Removed the Google Cloud key"],
  ["POST", "/agentic/landing-tags/test", "Tested access to the landing page buckets"],
  ["POST", "/agentic/landing-tags/scans", "Started a landing page scan (read only)"],
  ["POST", "/agentic/performance/watch", "Added an account to Performance"],
  ["DELETE", "/agentic/performance/watch/:x/:x", "Removed an account from Performance"],
  ["PUT", "/agentic/playbooks/:x", "Changed a playbook"],
  ["DELETE", "/agentic/playbooks/:x", "Deleted a playbook version"],
  ["POST", "/agentic/llm-keys", "Added an AI key"],
  ["PATCH", "/agentic/llm-keys/:x", "Changed an AI key"],
  ["DELETE", "/agentic/llm-keys/:x", "Removed an AI key"],
  ["POST", "/agentic/knowledge/:x/decide", "Approved or rejected a knowledge item"],
  ["POST", "/agentic/knowledge", "Added knowledge"],
  ["POST", "/skills", "Added an AI rule"],
  ["PATCH", "/skills/:x", "Changed an AI rule"],
  ["DELETE", "/skills/:x", "Deleted an AI rule"],
  ["PATCH", "/user/profile", "Changed their profile"],
  ["POST", "/user/api-keys", "Created a connector key"],
  ["DELETE", "/user/api-keys/:x", "Deleted a connector key"],
  ["PATCH", "/auth/change-password", "Changed their password"],
  ["POST", "/auth/signout", "Signed out"],
  ["POST", "/oauth/google/customer-accounts/select", "Chose Google Ads accounts"],
  ["DELETE", "/oauth/:x/disconnect", "Disconnected an ad platform"],
  ["POST", "/admin/announcements", "Sent an announcement"],
  ["PATCH", "/admin/announcements/:x", "Changed an announcement"],
  ["DELETE", "/admin/announcements/:x", "Deleted an announcement"],
  ["POST", "/admin/credentials/reveal", "Viewed a saved platform key"],
  ["POST", "/admin/credentials", "Saved a platform key"],
  ["DELETE", "/admin/credentials/:x", "Removed a platform key"],
  ["PATCH", "/admin/users/:x", "Changed a user (admin)"],
  ["DELETE", "/admin/users/:x", "Deleted a user (admin)"],
];
/** Not worth a line (no change, or already in Login activity). */
// Team changes write their own detailed lines (before → after) in routes/assistant.ts.
const SKIP = [/^\/assistant\/team(\/|$)/, /^\/auth\/signin/, /^\/auth\/signup/, /^\/auth\/social/, /^\/agentic\/sheet\/check/, /^\/agentic\/chat$/, /\/simulate-connect$/, /^\/payments\//];

function labelFor(method: string, path: string): string | null {
  const parts = path.split("/").filter(Boolean);
  for (const [m, pat, label] of LABELS) {
    if (m !== method) continue;
    const pp = pat.split("/").filter(Boolean);
    if (pp.length !== parts.length) continue;
    if (pp.every((x, i) => x === ":x" || x === parts[i])) return label;
  }
  return null;
}

/** Express middleware: one activity line per successful or failed change by a signed-in person. */
export function activityMiddleware(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) { next(); return; }
  const path = req.path; // relative to /api
  if (SKIP.some((r) => r.test(path))) { next(); return; }
  // A short, safe target: the id in the path and a few harmless body fields (never passwords / keys / tokens).
  const b = (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body) ? req.body : {}) as Record<string, unknown>;
  const safe = ["email", "name", "title", "role", "decision", "project", "platform"].map((k) => (typeof b[k] === "string" ? `${k}: ${String(b[k]).slice(0, 60)}` : "")).filter(Boolean);
  if (Array.isArray(b.operations)) safe.push(`${b.operations.length} operation(s)`);
  if (Array.isArray(b.runIds)) safe.push(`${b.runIds.length} campaign(s)`);
  const idPart = path.split("/").filter(Boolean).find((x) => /^[0-9a-f-]{8,}$/i.test(x) || /^\d+$/.test(x));
  const target = [idPart ? `#${idPart.slice(0, 12)}` : "", ...safe].filter(Boolean).join(" · ") || null;
  res.on("finish", () => {
    if (res.statusCode === 401 || res.statusCode === 404) return;
    void (async () => {
      const user = await getSessionUser(req).catch(() => null);
      if (!user) return;
      const label = labelFor(method, path) ?? `${method} ${path.replace(/[0-9a-f-]{16,}/gi, ":id")}`;
      logActivity({
        workspaceId: user.teamOwnerId ?? user.id, actorId: user.id, actorEmail: user.email,
        kind: res.statusCode === 403 ? "denied" : "action", action: res.statusCode === 403 ? `Refused: ${label}` : res.statusCode >= 400 ? `Failed: ${label}` : label, target, ok: res.statusCode < 400, via: "panel", ip: req.ip ?? null,
      });
    })();
  });
  next();
}

const PLAT_WORD: Record<string, string> = { google: "Google", meta: "Meta", linkedin: "LinkedIn", tiktok: "TikTok", microsoft: "Microsoft", amazon: "Amazon", chatgpt: "ChatGPT", factory: "Campaigns" };
/** "google_list_campaigns" → "AI: list campaigns (Google)" for the activity log. */
export function toolActionLabel(tool: string): string {
  const [first, ...rest] = tool.split("_");
  const plat = PLAT_WORD[first];
  const words = (plat ? rest : [first, ...rest]).join(" ").replace(/\bget\b/, "read").replace(/\bads?\b/g, (w) => w);
  return `AI: ${words}${plat ? ` (${plat})` : ""}`;
}

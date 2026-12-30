import express, { Router, type Request, type Response } from "express";
import { builtOfChat, buildsOfChat, discardChatWork, linkRunsToChat, unfinishedOfChat } from "../agentic/discard.js";
/** Typed alone in a chat: discard its unfinished campaign work. */
const DISCARD_WORDS = /^\s*(discard|discard (it|all|this|karo|kar do|kardo|kr do)|build discard (karo|kar do)|cancel (the )?build|stop (the )?build)\s*[.!]*\s*$/i;
import { ACCESS_PLATFORMS, PLATFORM_LABEL, accessOf, accessSummary, accountAllowed, platformAllowed, runAllowed, checkOperationsAccess, cleanAccess, forgetAccess } from "../lib/access.js";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { hash, compare } from "bcryptjs";
import { db, pool, users, chatSessions, chatMessages, chatFiles, loginEvents, activityLog } from "@workspace/db";
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, lte, or } from "drizzle-orm";
import { getSessionUser } from "../middlewares/sessionAuth.js";
import { actorOf } from "../lib/team.js";
import { PERMISSIONS, PERM_KEYS, ROLE_DEFAULTS, ROLE_INFO, TEAM_ROLES, cleanOverrides, deniedText, permLabel, permsFor, roleOf, type Perm, type Role } from "../lib/permissions.js";
import { logActivity } from "../lib/activity.js";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { createId } from "../lib/id.js";
const PANEL_CHAT_OFF = process.env.PANEL_CHAT === "off";

import { autoImport, submitOperations, type Operation } from "../agentic/service.js";
import { accountWarnings, checkOperationsScope, listManagerAccounts, listWorkspaceAccounts, validateScope, type ChatScope } from "../agentic/chat/scope.js";
import { checkSheet, SHEET_FIELDS } from "../agentic/bulkSheet.js";
import { ccIdentity, claudeCodeEnabled, testClaudeToken } from "../agentic/chat/claudeCode.js";
import { claudeLinks } from "@workspace/db";
import { encryptToken } from "../lib/tokenCrypto.js";
import { logger } from "../lib/logger.js";
import { PRIVATE_UPLOADS, PUBLIC_UPLOADS, NoChatKeyError, ChatTooLongError, AllKeysBusyError, chatEngines, buildUserContent, filePath, ownFiles, runTurn, type Progress } from "../agentic/chat/assistant.js";

/** Panel assistant (chat sessions, uploads) + team management. Mounted at /api/assistant. */
const router = Router();

async function actorOr401(req: Request, res: Response) {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: "Unauthorized" }); return null; }
  return { user, ...(await actorOf(user)) };
}

async function ownSession(userId: string, id: string) {
  const [s] = await db.select().from(chatSessions).where(and(eq(chatSessions.id, id), eq(chatSessions.userId, userId))).limit(1);
  return s ?? null;
}

// In-memory turn state (one API process). A session runs one turn at a time.
const busy = new Map<string, Progress[]>();

router.get("/me", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const access = await accessOf(a.actorId);
  res.json({ perms: [...a.perms], email: a.email, name: a.name, role: a.role, canApprove: a.canApprove, isOwner: a.isOwner, access: access.full ? null : access.spec, accessSummary: accessSummary(access) });
});

// What the panel should offer: the in-panel chat needs a Claude API key; without one, chat happens in the Claude app
// (subscription) through the connector, and the panel shows the guide + uploads.
router.get("/status", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  // Panel chat is on when a Claude API key is saved (PANEL_CHAT=off disables it). Independent of the engine:
  // with AGENTIC_BRAIN=claude, Factory AI work still runs on the Claude subscription via the connector.
  const engines = PANEL_CHAT_OFF ? { gemini: 0, claude: 0, claudeCode: 0 } : await chatEngines(a.workspaceId, !!(await ccIdentity(a)));
  const { rows } = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM brain_tasks WHERE user_id = $1 AND status IN ('pending','rejected')`, [a.workspaceId]);
  res.json({ apiChat: engines.gemini + engines.claude + engines.claudeCode > 0, engines, connectorUrl: `${(process.env.PUBLIC_URL ?? "").replace(/\/$/, "")}/mcp/sse`, brainWaiting: rows[0]?.n ?? 0 });
});

router.get("/files", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const team = await db.select({ id: users.id }).from(users).where(eq(users.teamOwnerId, a.workspaceId));
  const ids = [a.workspaceId, ...team.map((u) => u.id)];
  const rows = await db.select().from(chatFiles).where(inArray(chatFiles.userId, ids)).orderBy(desc(chatFiles.createdAt)).limit(5000);
  // Plain context for the Library: who uploaded it, in which of *your* chats, and which campaigns use it.
  const people = new Map((await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.name || u.email]));
  const sids = [...new Set(rows.map((f) => f.sessionId).filter(Boolean) as string[])];
  const chats = new Map(sids.length ? (await db.select({ id: chatSessions.id, title: chatSessions.title, userId: chatSessions.userId }).from(chatSessions).where(inArray(chatSessions.id, sids))).map((c) => [c.id, c]) : []);
  const access = await accessOf(a.actorId);
  const { rows: runs } = await pool.query<{ id: string; status: string; platform: string; ad_account_id: string | null; name: string; brief: string; job: string | null; account_name: string | null }>(
    `SELECT r.id, r.status, r.platform, r.ad_account_id, COALESCE(r.spec->>'campaignName', r.brief->>'campaignName', r.brief->>'projectName', r.brief->>'product', 'Campaign') AS name,
       r.brief::text AS brief, r.brief->>'creativeJobId' AS job, s.name AS account_name
     FROM agent_runs r LEFT JOIN ad_account_status s ON s.workspace_id = r.user_id AND s.platform = r.platform AND s.account_id = r.ad_account_id
     WHERE r.user_id = $1 AND r.status NOT IN ('discarded','cancelled','rejected')`, [a.workspaceId]);
  type Use = { id: string; name: string; status: string; platform: string; accountId?: string; accountName?: string };
  const used = new Map<string, Use[]>();
  const madeFor = new Map<string, Use[]>();
  // Pictures and videos the creative engine made (its jobs' results), and the campaign each job was made for.
  const { rows: jobs } = await pool.query<{ id: string; result: unknown }>(`SELECT id, result FROM creative_jobs WHERE user_id = ANY($1) AND result IS NOT NULL`, [ids]);
  const jobUrls = new Map(jobs.map((j) => [j.id, new Set(JSON.stringify(j.result).match(/https?:\/\/[^"\\\s]+\/uploads\/[^"\\\s]+/g) ?? [])]));
  const made = new Set([...jobUrls.values()].flatMap((x) => [...x]));
  for (const r of runs) {
    if (!runAllowed(access, { platform: r.platform, adAccountId: r.ad_account_id })) continue;
    const u0: Use = { id: r.id, name: r.name, status: r.status, platform: r.platform, accountId: r.ad_account_id ?? undefined, accountName: r.account_name ?? undefined };
    for (const u of new Set(r.brief.match(/https?:\/\/[^"\\\s]+/g) ?? [])) used.set(u, [...(used.get(u) ?? []), u0]);
    for (const u of (r.job && jobUrls.get(r.job)) || []) madeFor.set(u, [...(madeFor.get(u) ?? []), u0]);
  }
  const MADE_NAME = /^(Creative \d+|Video|AI|Drawn|Brochure|QR) · /;
  res.json({ files: rows.map((f) => {
    const chat = f.sessionId ? chats.get(f.sessionId) : undefined;
    return {
      fileId: f.id, name: f.name, mime: f.mime, size: f.size, url: f.publicUrl ?? undefined, project: f.project ?? undefined, createdAt: f.createdAt,
      mine: f.userId === a.actorId, by: people.get(f.userId) ?? "Someone",
      // "chat" = uploaded in a chat; the title only for your own chats (others' chats stay private).
      from: f.sessionId ? "chat" : f.name.startsWith("Landing page · ") ? "landing" : (f.publicUrl && made.has(f.publicUrl)) || MADE_NAME.test(f.name) ? "made" : "library", chatId: chat && chat.userId === a.actorId ? chat.id : undefined, chatTitle: chat && chat.userId === a.actorId ? chat.title : undefined,
      usedIn: f.publicUrl ? (used.get(f.publicUrl) ?? []).slice(0, 10) : [],
      madeFor: f.publicUrl ? (madeFor.get(f.publicUrl) ?? []).slice(0, 10) : [],
    };
  }) });
});

router.delete("/files/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("library.upload")) { res.status(403).json({ error: deniedText("library.upload") }); return; }
  const [f] = await db.select().from(chatFiles).where(and(eq(chatFiles.id, req.params.id), eq(chatFiles.userId, a.actorId))).limit(1);
  if (!f) { res.status(404).json({ error: "File not found (you can delete only your own uploads)" }); return; }
  await fs.rm(filePath(f), { force: true });
  await db.delete(chatFiles).where(eq(chatFiles.id, f.id));
  res.json({ ok: true });
});

// ── My Claude: each person links THEIR OWN Claude subscription (token from `claude setup-token`). ──
// Used only for that person's chats; never shared with teammates or other customers.
router.get("/claude-link", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const [l] = await db.select({ hint: claudeLinks.hint, lastError: claudeLinks.lastError, lastUsedAt: claudeLinks.lastUsedAt, createdAt: claudeLinks.createdAt })
    .from(claudeLinks).where(eq(claudeLinks.userId, a.actorId)).limit(1);
  const id = await ccIdentity(a);
  res.json({ available: claudeCodeEnabled(), linked: !!l, ...(l ?? {}), serverLogin: !!id?.serverLogin });
});

const linking = new Set<string>();
router.put("/claude-link", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!claudeCodeEnabled()) { res.status(400).json({ error: "Claude connection is not enabled on this server." }); return; }
  const token = String(req.body?.token ?? "").trim();
  if (!/^sk-ant-oat[\w-]{20,}$/.test(token)) { res.status(400).json({ error: "That does not look like a Claude token. It starts with sk-ant-oat… (from: claude setup-token)." }); return; }
  if (linking.has(a.actorId)) { res.status(409).json({ error: "Already checking a token, please wait." }); return; }
  linking.add(a.actorId);
  try {
    const problem = await testClaudeToken(a.actorId, token);
    if (problem) { res.status(400).json({ error: `Claude did not accept this token: ${problem}` }); return; }
    const row = { encryptedToken: encryptToken(token)!, hint: `…${token.slice(-4)}`, lastError: null };
    await db.insert(claudeLinks).values({ userId: a.actorId, ...row }).onConflictDoUpdate({ target: claudeLinks.userId, set: { ...row, createdAt: new Date() } });
    logger.info({ actorId: a.actorId }, "claude subscription linked");
    res.json({ ok: true });
  } finally { linking.delete(a.actorId); }
});

router.delete("/claude-link", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  await db.delete(claudeLinks).where(eq(claudeLinks.userId, a.actorId));
  res.json({ ok: true });
});

/** The question a reply ends with (closing paragraph with a "?", links and code not counted), shortened for the chat list. */
function closingQuestion(text: string): string | null {
  const parts = String(text ?? "").trimEnd().split(/\n{2,}/);
  const last = parts[parts.length - 1] ?? "";
  const plain = last.replace(/\(?https?:\/\/\S+/g, "").replace(/`[^`]*`/g, "");
  if (!/[?？]/.test(plain) || last.length >= 1500) return null;
  const q = plain.split(/(?<=[.!?？])\s+/).find((x) => /[?？]/.test(x)) ?? plain;
  const t = q.replace(/[*_#>]/g, "").replace(/\s+/g, " ").trim();
  return t.length > 120 ? `${t.slice(0, 117)}…` : t;
}

// ── Sessions (private to the person, not the workspace) ──
router.get("/sessions", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const rows = await db.select().from(chatSessions).where(eq(chatSessions.userId, a.actorId)).orderBy(desc(chatSessions.updatedAt)).limit(2000);
  // Which chats wait for this person: the last reply asks something (a question in its closing paragraph, the same
  // rule the chat page uses), or a campaign started from the chat stopped with a question (needs input).
  const ids = rows.map((r) => r.id);
  const asks = new Map<string, { ask: string; at: Date }>();
  if (ids.length) {
    const { rows: last } = await pool.query<{ session_id: string; role: string; text: string; meta: any; created_at: Date }>(
      `SELECT DISTINCT ON (session_id) session_id, role, text, meta, created_at FROM chat_messages WHERE session_id = ANY($1) ORDER BY session_id, id DESC`, [ids]);
    for (const m of last) {
      if (m.role !== "assistant" || m.meta?.error || busy.has(m.session_id)) continue;
      const q = closingQuestion(m.text);
      if (q) asks.set(m.session_id, { ask: q, at: m.created_at });
    }
    const { rows: need } = await pool.query<{ chat_session_id: string; n: string; at: Date }>(
      `SELECT chat_session_id, COUNT(*) AS n, MAX(updated_at) AS at FROM agent_runs WHERE chat_session_id = ANY($1) AND status = 'needs_input' GROUP BY chat_session_id`, [ids]);
    for (const r of need) if (!asks.has(r.chat_session_id) && !busy.has(r.chat_session_id))
      asks.set(r.chat_session_id, { ask: `${r.n} campaign${Number(r.n) > 1 ? "s" : ""} from this chat wait for your answer`, at: r.at });
  }
  res.json({ sessions: rows.map((s) => ({ ...s, busy: busy.has(s.id), ask: asks.get(s.id)?.ask ?? null, askAt: asks.get(s.id)?.at ?? null })) });
});

router.post("/sessions", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("chat")) { res.status(403).json({ error: deniedText("chat") }); return; }
  const [s] = await db.insert(chatSessions).values({ id: randomUUID(), userId: a.actorId, title: String(req.body?.title ?? "New chat").slice(0, 200) || "New chat" }).returning();
  res.status(201).json({ session: s });
});

router.patch("/sessions/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const title = String(req.body?.title ?? "").trim().slice(0, 200);
  if (!title) { res.status(400).json({ error: "title required" }); return; }
  const [s] = await db.update(chatSessions).set({ title }).where(and(eq(chatSessions.id, req.params.id), eq(chatSessions.userId, a.actorId))).returning();
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  res.json({ session: s });
});

// Deleting a chat needs the admin's password (the workspace owner's, or the person's own if they are an admin).
const deleteTries = new Map<string, { n: number; until: number }>();
async function adminPasswordOk(a: { actorId: string; workspaceId: string }, password: string): Promise<boolean> {
  if (!password) return false;
  const ids = [a.workspaceId];
  if (a.actorId !== a.workspaceId && (await isAdminUser(a.actorId))) ids.push(a.actorId);
  const rows = await db.select({ h: users.passwordHash }).from(users).where(inArray(users.id, ids));
  for (const r of rows) if (r.h && (await compare(password, r.h))) return true;
  return false;
}

/** Campaign work from this chat that is not built yet (shown in the chat, and in the delete popup). */
router.get("/sessions/:id/unfinished", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  res.json({ runs: await unfinishedOfChat(a.workspaceId, s.id), built: await builtOfChat(a.workspaceId, s.id), builds: await buildsOfChat(a.workspaceId, s.id) });
});

router.post("/sessions/:id/discard", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("campaigns.create")) { res.status(403).json({ error: deniedText("campaigns.create") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  res.json({ discarded: await discardChatWork(a.workspaceId, s.id, "Discarded from the chat") });
});

router.delete("/sessions/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  if (busy.has(req.params.id)) { res.status(409).json({ error: "This chat is still working. Try again in a moment." }); return; }
  const t = deleteTries.get(a.actorId);
  if (t && t.n >= 5 && t.until > Date.now()) { res.status(429).json({ error: "Too many wrong passwords. Wait 10 minutes and try again." }); return; }
  if (!(await adminPasswordOk(a, String(req.body?.password ?? "")))) {
    const cur = t && t.until > Date.now() ? t : { n: 0, until: Date.now() + 10 * 60_000 };
    deleteTries.set(a.actorId, { n: cur.n + 1, until: cur.until });
    logger.warn({ actor: a.actorId, session: s.id }, "Chat delete refused: wrong admin password");
    res.status(403).json({ error: "Wrong admin password. The chat was not deleted." }); return;
  }
  deleteTries.delete(a.actorId);
  logger.info({ actor: a.actorId, session: s.id, title: s.title }, "Chat deleted with admin password");
  // Unfinished campaign work started from this chat goes to Campaigns → Discarded; built campaigns stay as they are.
  const discarded = await discardChatWork(a.workspaceId, s.id, `Discarded: its chat "${s.title}" was deleted`);
  await db.delete(chatSessions).where(and(eq(chatSessions.id, req.params.id), eq(chatSessions.userId, a.actorId)));
  res.json({ ok: true, discarded });
});

router.get("/sessions/:id/messages", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  // Long chats: send only the latest `limit` messages (default 150); the page asks for more with "Show earlier".
  const limit = Math.min(Math.max(Number(req.query.limit) || 150, 20), 5000);
  const latest = await db.select({ id: chatMessages.id, role: chatMessages.role, text: chatMessages.text, attachments: chatMessages.attachments, meta: chatMessages.meta, createdAt: chatMessages.createdAt })
    .from(chatMessages).where(eq(chatMessages.sessionId, s.id)).orderBy(desc(chatMessages.id)).limit(limit + 1);
  const hasMore = latest.length > limit;
  const rows = latest.slice(0, limit).reverse();
  res.json({ session: s, messages: rows, hasMore, busy: busy.has(s.id), progress: busy.get(s.id) ?? [] });
});

// Background turn. Tools run in the WORKSPACE (owner's ad accounts); the chat itself stays the person's.
function startTurn(a: NonNullable<Awaited<ReturnType<typeof actorOr401>>>, s: { id: string }, progress: Progress[]): void {
  void (async () => {
    try {
      const result = await runTurn({
        userId: a.workspaceId, sessionId: s.id, actorId: a.actorId, cc: await ccIdentity(a),
        onProgress: (step) => { progress.push({ at: Date.now(), step }); if (progress.length > 50) progress.shift(); },
      });
      await db.insert(chatMessages).values({ sessionId: s.id, role: "assistant", text: result.text, apiMessages: result.apiMessages as unknown[], meta: result.meta as unknown as Record<string, unknown> });
    } catch (e) {
      const msg = e instanceof NoChatKeyError || e instanceof ChatTooLongError || e instanceof AllKeysBusyError ? e.message : `Something went wrong: ${(e as Error).message}`.slice(0, 1000);
      logger.warn({ sessionId: s.id, err: (e as Error).message }, "chat turn failed");
      // No apiMessages: a failed turn is not replayed; the user's message stays and the next turn continues from it.
      await db.insert(chatMessages).values({ sessionId: s.id, role: "assistant", text: msg, meta: { error: true } });
    } finally {
      busy.delete(s.id);
      await db.update(chatSessions).set({ updatedAt: new Date() }).where(eq(chatSessions.id, s.id));
    }
  })();
}

// Send a message. The turn runs in the background (Cloudflare cuts requests at 100 s); the page polls /messages.
router.post("/sessions/:id/messages", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("chat")) { res.status(403).json({ error: deniedText("chat") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  if (busy.has(s.id)) { res.status(409).json({ error: "Still answering the last message." }); return; }
  if (PANEL_CHAT_OFF) { res.status(409).json({ error: "This workspace uses the Claude app (subscription) for chat. Open claude.ai with the Digital Rubix connector." }); return; }
  const sc0 = s.scope as ChatScope | null;
  if (!sc0 || (sc0.mode === "accounts" && !sc0.accounts?.length)) { res.status(409).json({ error: "Choose the ad accounts for this chat first (Accounts button at the top).", needScope: true }); return; }
  const text = String(req.body?.text ?? "").slice(0, 50_000);
  const fileIds: string[] = Array.isArray(req.body?.fileIds) ? req.body.fileIds.map(String) : [];
  if (!text.trim() && !fileIds.length) { res.status(400).json({ error: "Type a message or attach a file" }); return; }
  // "discard" typed alone: discard this chat's unfinished campaign work right away (no AI involved).
  if (!fileIds.length && DISCARD_WORDS.test(text)) {
    const n = await discardChatWork(a.workspaceId, s.id, "Discarded from the chat");
    const reply = n
      ? `Done: ${n} unfinished campaign${n > 1 ? "s" : ""} from this chat moved to **Campaigns → Discarded**. Nothing was built for ${n > 1 ? "them" : "it"} in the ad account. You can restore ${n > 1 ? "them" : "it"} there if needed. Campaigns that were already built are not touched.`
      : "Nothing to discard: this chat has no campaign work that is still being built. (Campaigns that are already built are not discarded; pause or remove them in the ad account if needed.)";
    await db.insert(chatMessages).values([
      { sessionId: s.id, role: "user", text, attachments: [], apiMessages: [{ role: "user", content: [{ type: "text", text }] }] },
      { sessionId: s.id, role: "assistant", text: reply, attachments: [], apiMessages: [{ role: "assistant", content: [{ type: "text", text: reply }] }], meta: { discarded: n } },
    ] as never);
    await db.update(chatSessions).set({ updatedAt: new Date() }).where(eq(chatSessions.id, s.id));
    res.status(202).json({ messageId: 0, discarded: n }); return;
  }
  const files = await ownFiles(a.actorId, fileIds);
  const progress: Progress[] = [{ at: Date.now(), step: "Reading your message…" }];
  busy.set(s.id, progress);
  try {
    const content = await buildUserContent(text, files);
    const attachments = files.map((f) => ({ fileId: f.id, name: f.name, mime: f.mime, size: f.size, url: f.publicUrl ?? undefined, project: f.project ?? undefined }));
    const [msg] = await db.insert(chatMessages).values({ sessionId: s.id, role: "user", text, attachments, apiMessages: [{ role: "user", content }] }).returning({ id: chatMessages.id });
    const first = (await db.select({ id: chatMessages.id }).from(chatMessages).where(eq(chatMessages.sessionId, s.id)).limit(2)).length === 1;
    await db.update(chatSessions).set({ updatedAt: new Date(), ...(first && s.title === "New chat" ? { title: (text.trim() || files[0]?.name || "New chat").replace(/\s+/g, " ").slice(0, 60) } : {}) }).where(eq(chatSessions.id, s.id));
    res.status(202).json({ messageId: msg.id });
  } catch (e) {
    busy.delete(s.id);
    res.status(500).json({ error: (e as Error).message }); return;
  }

  startTurn(a, s, progress);
});

// Continue after a failed reply (limit reached, token updated, …): runs the turn again from the saved history, no retyping.
router.post("/sessions/:id/continue", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("chat")) { res.status(403).json({ error: deniedText("chat") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  if (busy.has(s.id)) { res.status(409).json({ error: "Still answering the last message." }); return; }
  const [last] = await db.select({ role: chatMessages.role, meta: chatMessages.meta }).from(chatMessages).where(eq(chatMessages.sessionId, s.id)).orderBy(desc(chatMessages.id)).limit(1);
  if (!last || last.role !== "assistant" || !(last.meta as any)?.error) { res.status(409).json({ error: "Nothing to continue: the last reply did not fail." }); return; }
  const progress: Progress[] = [{ at: Date.now(), step: "Continuing where it stopped…" }];
  busy.set(s.id, progress);
  startTurn(a, s, progress);
  res.status(202).json({ ok: true });
});

// Submit the draft saved on an assistant message: exactly that draft, once. The engine then builds PAUSED for review.
const submitting = new Set<number>();
router.post("/sessions/:id/messages/:mid/submit", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("campaigns.create")) { res.status(403).json({ error: deniedText("campaigns.create") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  const mid = Number(req.params.mid);
  const [m] = await db.select().from(chatMessages).where(and(eq(chatMessages.id, mid), eq(chatMessages.sessionId, s.id))).limit(1);
  const meta = (m?.meta ?? {}) as Record<string, any>;
  if (!m || !meta.drafts?.operations?.length) { res.status(404).json({ error: "No draft on this message" }); return; }
  if (meta.submitted || submitting.has(mid)) { res.status(409).json({ error: "Already submitted" }); return; }
  // Only the latest draft in a chat can be submitted (an older one was replaced; submitting both would build twice).
  const later = await db.select({ id: chatMessages.id, meta: chatMessages.meta }).from(chatMessages)
    .where(and(eq(chatMessages.sessionId, s.id), gt(chatMessages.id, mid)));
  if (later.some((x) => (x.meta as any)?.drafts)) { res.status(409).json({ error: "A newer draft exists further down this chat. Submit that one." }); return; }
  const ops = JSON.parse(JSON.stringify(meta.drafts.operations)) as Record<string, any>[];
  const noAccess = await checkOperationsAccess(await accessOf(a.actorId), a.workspaceId, ops);
  if (noAccess.length) { res.status(403).json({ error: `Not submitted (no access): ${noAccess.join(" ")}` }); return; }
  const scopeProblems = await checkOperationsScope(a.workspaceId, s.scope as ChatScope | null, ops);
  if (scopeProblems.length) { res.status(409).json({ error: `Not submitted: ${scopeProblems.join(" ")}` }); return; }
  submitting.add(mid);
  try {
    const results = await submitOperations(a.workspaceId, ops as unknown as Operation[], `Chat: ${s.title}`.slice(0, 120));
    await linkRunsToChat(results.map((r) => r.runId), s.id);
    const submitted = { at: new Date().toISOString(), by: a.email, results };
    await db.update(chatMessages).set({ meta: { ...meta, submitted } }).where(eq(chatMessages.id, mid));
    res.json({ submitted });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  } finally { submitting.delete(mid); }
});

// ── Accounts of a chat ──
router.get("/accounts", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  try {
    const access = await accessOf(a.actorId);
    // Team access: a member only sees (and can pick) the platforms / accounts they may use.
    const accounts = (await listWorkspaceAccounts(a.workspaceId, req.query.fresh === "1")).filter((x) => accountAllowed(access, x.platform, x.id));
    // Warnings name a platform ("Meta is switched off…"): a member sees only those about their own platforms.
    const names = Object.entries(PLATFORM_LABEL).filter(([p]) => !platformAllowed(access, p)).map(([, n]) => n.replace(/ Ads$/, ""));
    const warnings = (accountWarnings.get(a.workspaceId) ?? []).filter((w: string) => !names.some((n) => w.startsWith(n)));
    // Manager accounts are never pickable; listed only so the picker can say why a searched number is missing.
    const managers = platformAllowed(access, "google_ads") ? await listManagerAccounts(a.workspaceId).catch(() => []) : [];
    res.json({ accounts, warnings, managers });
  } catch (e) { res.status(502).json({ error: `Could not load your ad accounts: ${(e as Error).message}` }); }
});

router.put("/sessions/:id/scope", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  if (busy.has(s.id)) { res.status(409).json({ error: "This chat is still working. Change the accounts when it is done." }); return; }
  const v = await validateScope(a.workspaceId, { mode: "accounts", accounts: req.body?.accounts });
  if (!v.scope) { res.status(400).json({ error: v.error }); return; }
  const access = await accessOf(a.actorId);
  const blocked = v.scope.accounts.filter((x) => !accountAllowed(access, x.platform, x.id));
  if (blocked.length) { res.status(403).json({ error: `No access to: ${blocked.map((x) => x.name ?? x.id).join(", ")}. The account owner can change your access on the Team page.` }); return; }
  const [u] = await db.update(chatSessions).set({ scope: v.scope, updatedAt: new Date() }).where(eq(chatSessions.id, s.id)).returning();
  // Campaigns made outside the panel become Factory campaigns too (edit, optimise, duplicate checks). Background.
  void autoImport(a.workspaceId, v.scope.accounts);
  const prev = (s.scope as ChatScope | null)?.accounts ?? [];
  if (prev.length) {
    const names = v.scope.accounts.map((x) => x.name ? `${x.name} (${x.id})` : x.id).join(", ");
    await db.insert(chatMessages).values({ sessionId: s.id, role: "assistant", text: `Accounts for this chat changed to: ${names}.`, meta: { notice: true } });
  }
  res.json({ session: u });
});

// Bulk sheet: checked by code (accounts, currency, required fields, duplicates) before anything is built.
async function sheetFor(a: { actorId: string; workspaceId: string }, fileId: string, mapping?: string[]) {
  const [f] = await ownFiles(a.actorId, [fileId]);
  if (!f) return { error: "File not found. Upload the sheet again." } as const;
  const buf = await fs.readFile(filePath(f)).catch(() => null);
  if (!buf) return { error: "The file could not be read. Upload it again." } as const;
  return { f, check: await checkSheet(a.workspaceId, buf, f.name, f.mime, { mapping }) } as const;
}

router.post("/sessions/:id/bulk", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("campaigns.create")) { res.status(403).json({ error: deniedText("campaigns.create") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  if (!s) { res.status(404).json({ error: "Chat not found" }); return; }
  if (busy.has(s.id)) { res.status(409).json({ error: "This chat is still working." }); return; }
  // Same sheet with a manual column mapping, or a new sheet (best-guess mapping).
  const prevBulk = (s.scope as ChatScope | null)?.bulk;
  const fileId = String(req.body?.fileId ?? prevBulk?.fileId ?? "");
  const mapping = Array.isArray(req.body?.mapping) ? (req.body.mapping as unknown[]).map((x) => String(x ?? "")) : undefined;
  const r = await sheetFor(a, fileId, mapping);
  if ("error" in r) { res.status(400).json({ error: r.error }); return; }
  if (r.check.error) { res.status(400).json({ error: r.check.error, headers: r.check.headers, mapping: r.check.mapping, fields: SHEET_FIELDS }); return; }
  const scope: ChatScope = { mode: "bulk", accounts: r.check.accounts, bulk: { fileId: r.f.id, name: r.f.name, rows: r.check.rows.length, ...(mapping ? { mapping } : {}) } };
  void autoImport(a.workspaceId, r.check.accounts);
  await db.update(chatSessions).set({ scope, updatedAt: new Date(), ...(s.title === "New chat" ? { title: `Bulk: ${r.f.name}`.slice(0, 60) } : {}) }).where(eq(chatSessions.id, s.id));
  res.json({ scope, rows: r.check.rows, headers: r.check.headers, mapping: r.check.mapping, fields: SHEET_FIELDS });
});

router.get("/sessions/:id/bulk", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const s = await ownSession(a.actorId, req.params.id);
  const sc = s?.scope as ChatScope | null;
  if (!s || sc?.mode !== "bulk" || !sc.bulk) { res.status(404).json({ error: "No sheet in this chat" }); return; }
  const r = await sheetFor(a, sc.bulk.fileId, sc.bulk.mapping);
  if ("error" in r) { res.status(400).json({ error: r.error }); return; }
  res.json({ scope: sc, rows: r.check.rows, error: r.check.error, headers: r.check.headers, mapping: r.check.mapping, fields: SHEET_FIELDS });
});

const bulkSubmitting = new Set<string>();
router.post("/sessions/:id/bulk/submit", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("campaigns.create")) { res.status(403).json({ error: deniedText("campaigns.create") }); return; }
  const s = await ownSession(a.actorId, req.params.id);
  const sc = s?.scope as ChatScope | null;
  if (!s || sc?.mode !== "bulk" || !sc.bulk) { res.status(404).json({ error: "No sheet in this chat" }); return; }
  if (bulkSubmitting.has(s.id)) { res.status(409).json({ error: "This sheet is already being submitted." }); return; }
  bulkSubmitting.add(s.id);
  try {
    // Checked again right now: the Factory or the accounts may have changed since the preview.
    const r = await sheetFor(a, sc.bulk.fileId, sc.bulk.mapping);
    if ("error" in r) { res.status(400).json({ error: r.error }); return; }
    if (r.check.error) { res.status(400).json({ error: r.check.error }); return; }
    const pick = Array.isArray(req.body?.rows) ? new Set((req.body.rows as unknown[]).map(Number)) : null;
    const good = r.check.rows.filter((x) => x.ok && (!pick || pick.has(x.row)));
    if (!good.length) { res.status(409).json({ error: "No correct rows to submit. Fix the red rows (or ask the assistant) and upload the sheet again." }); return; }
    const noAccess = await checkOperationsAccess(await accessOf(a.actorId), a.workspaceId, good.map((x) => x.op!) as Record<string, any>[]);
    if (noAccess.length) { res.status(403).json({ error: `Not submitted (no access): ${noAccess.join(" ")}` }); return; }
    const results = await submitOperations(a.workspaceId, good.map((x) => x.op!) as Operation[], `Sheet: ${sc.bulk.name}`.slice(0, 120));
    await linkRunsToChat(results.map((r) => r.runId), s.id);
    const out = results.map((x) => ({ ...x, row: good[x.index].row }));
    const okN = out.filter((x) => x.ok).length;
    const failed = out.filter((x) => !x.ok).map((x) => `- Row ${x.row}: ${(x.errors ?? []).join("; ")}`);
    await db.insert(chatMessages).values({ sessionId: s.id, role: "assistant",
      text: `Sheet submitted: ${okN} of ${good.length} row(s) went to Campaign Factory. Everything is built PAUSED; check it in Campaign Factory → Review queue.${failed.length ? `\n\nNot started:\n${failed.join("\n")}` : ""}`,
      meta: { sheetSubmit: { at: new Date().toISOString(), by: a.email, results: out } } });
    await db.update(chatSessions).set({ updatedAt: new Date() }).where(eq(chatSessions.id, s.id));
    res.json({ results: out });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  } finally { bulkSubmitting.delete(s.id); }
});

// ── Files ──
const IMAGE = /^image\/(png|jpeg|webp|gif)$/;
const VIDEO = /^video\/(mp4|quicktime|webm)$/;
const EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm" };
const MB = 1024 * 1024;
const MAX_FILE = 25 * MB, MAX_VIDEO = 95 * MB;   // the site's upload limit (Cloudflare) is 100 MB
const DOC = /^(application\/pdf|text\/(csv|tab-separated-values|plain|markdown)|application\/json|application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|application\/vnd\.ms-excel)$/;
/** File content must match its type: a renamed .exe or HTML page is refused. */
function sniff(buf: Buffer, mime: string): boolean {
  const h = buf.subarray(0, 16);
  if (mime === "image/png") return h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === "image/jpeg") return h[0] === 0xff && h[1] === 0xd8;
  if (mime === "image/gif") return h.subarray(0, 4).toString("latin1") === "GIF8";
  if (mime === "image/webp") return h.subarray(0, 4).toString("latin1") === "RIFF" && h.subarray(8, 12).toString("latin1") === "WEBP";
  if (mime === "video/mp4" || mime === "video/quicktime") return h.subarray(4, 8).toString("latin1") === "ftyp" || ["moov", "mdat", "wide", "free"].includes(h.subarray(4, 8).toString("latin1"));
  if (mime === "video/webm") return h.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  return true;
}
const cleanProject = (v: unknown) => String(v ?? "").replace(/[\r\n\t]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || null;

router.post("/files", express.raw({ type: () => true, limit: "100mb" }), async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("library.upload")) { res.status(403).json({ error: deniedText("library.upload") }); return; }
  const buf = req.body as Buffer;
  if (!Buffer.isBuffer(buf) || !buf.length) { res.status(400).json({ error: "Empty file" }); return; }
  const name = decodeURIComponent(String(req.header("x-file-name") ?? "file")).replace(/[\\/\r\n]/g, "_").slice(0, 200);
  let mime = String(req.header("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  // Browsers send CSV/Excel with odd or empty types: go by the extension for documents.
  if (!IMAGE.test(mime) && !VIDEO.test(mime)) {
    const ext = path.extname(name).toLowerCase();
    mime = ({ ".csv": "text/csv", ".tsv": "text/tab-separated-values", ".txt": "text/plain", ".md": "text/markdown", ".json": "application/json", ".pdf": "application/pdf",
      ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xls": "application/vnd.ms-excel" } as Record<string, string>)[ext] ?? mime;
  }
  const isVideo = VIDEO.test(mime);
  if (!IMAGE.test(mime) && !isVideo && !DOC.test(mime)) { res.status(415).json({ error: `"${name}": this file type is not supported. Use photos (JPG, PNG, WebP, GIF), videos (MP4, MOV, WebM), PDF, Excel, CSV or text.` }); return; }
  if (buf.length > (isVideo ? MAX_VIDEO : MAX_FILE)) { res.status(413).json({ error: `"${name}" is ${(buf.length / MB).toFixed(0)} MB. Max ${isVideo ? "95 MB for a video" : "25 MB for a photo or document"}.` }); return; }
  if (!sniff(buf, mime)) { res.status(415).json({ error: `"${name}" is not a real ${mime.split("/")[1].toUpperCase()} file (its content does not match its type).` }); return; }
  const project = cleanProject(req.header("x-file-project") ? decodeURIComponent(String(req.header("x-file-project"))) : "");
  const sessionId = /^[0-9a-f-]{36}$/.test(String(req.header("x-session-id") ?? "")) ? String(req.header("x-session-id")) : null;
  const id = randomUUID();
  const isImage = IMAGE.test(mime) || isVideo;   // images and videos get a public URL (ad platforms download from it)
  const storedName = `${randomUUID().replace(/-/g, "")}${isImage ? EXT[mime] : path.extname(name).slice(0, 10).replace(/[^.\w]/g, "")}`;
  await fs.mkdir(isImage ? PUBLIC_UPLOADS : PRIVATE_UPLOADS, { recursive: true });
  await fs.writeFile(path.join(isImage ? PUBLIC_UPLOADS : PRIVATE_UPLOADS, storedName), buf);
  const base = (process.env.PUBLIC_URL ?? "").replace(/\/$/, "");
  const publicUrl = isImage ? `${base}/uploads/${storedName}` : null;
  await db.insert(chatFiles).values({ id, userId: a.actorId, name, mime, size: buf.length, storedName, publicUrl, project, sessionId });
  res.status(201).json({ file: { fileId: id, name, mime, size: buf.length, url: publicUrl ?? undefined, project: project ?? undefined } });
});

// Change which project a file is for (own uploads only). Empty = not tied to a project.
router.patch("/files/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("library.upload")) { res.status(403).json({ error: deniedText("library.upload") }); return; }
  const project = cleanProject(req.body?.project);
  const r = await db.update(chatFiles).set({ project }).where(and(eq(chatFiles.id, req.params.id), eq(chatFiles.userId, a.actorId))).returning({ id: chatFiles.id });
  if (!r.length) { res.status(404).json({ error: "File not found (you can change only your own uploads)" }); return; }
  res.json({ ok: true, project });
});

router.get("/files/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const [f] = await db.select().from(chatFiles).where(and(eq(chatFiles.id, req.params.id), eq(chatFiles.userId, a.actorId))).limit(1);
  if (!f) { res.status(404).json({ error: "File not found" }); return; }
  res.setHeader("Content-Type", f.mime);
  res.setHeader("Content-Disposition", `inline; filename="${f.name.replace(/"/g, "")}"`);
  res.sendFile(filePath(f));
});

// ── Team (agency employees) ──
// ─────────────── Team: people, roles, permissions, access (lib/permissions.ts) ───────────────
// The owner and anyone with "team.manage" (admins) manage the team; only the owner (or a server admin) adds, changes
// or removes admins; nobody changes their own role, permissions or access. Every change is logged with before → after.

type TeamActor = NonNullable<Awaited<ReturnType<typeof actorOr401>>>;
const canManageAdmins = (a: TeamActor) => a.isOwner || a.serverAdmin;
const roleWord = (r: string | null | undefined) => ROLE_INFO[(TEAM_ROLES as string[]).includes(String(r)) ? (r as Role) : "member"].label;
function teamLog(a: TeamActor, req: Request, action: string, target: string, ok = true) {
  logActivity({ workspaceId: a.workspaceId, actorId: a.actorId, actorEmail: a.email, kind: ok ? "action" : "denied", action, target, ok, via: "panel", ip: req.ip ?? null });
}
function teamDeny(a: TeamActor, req: Request, res: Response, status: number, error: string, what: string) {
  teamLog(a, req, `Team change refused: ${what}`, error, false);
  res.status(status).json({ error });
}
const accText = (spec: ReturnType<typeof cleanAccess>) => accessSummary(spec ? { full: false, spec } : { full: true });
const permDiff = (role: Role, before: unknown, after: unknown, roleBefore?: Role) => {
  const b = permsFor(roleBefore ?? role, before), c = permsFor(role, after);
  return [...PERM_KEYS.filter((k) => c.has(k) && !b.has(k)).map((k) => `+${permLabel(k)}`), ...PERM_KEYS.filter((k) => b.has(k) && !c.has(k)).map((k) => `−${permLabel(k)}`)].join(", ");
};

router.get("/team", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const catalogue = { permissions: PERMISSIONS, roles: TEAM_ROLES.map((r) => ({ id: r, ...ROLE_INFO[r], defaults: [...ROLE_DEFAULTS[r]] })) };
  if (!a.perms.has("team.manage")) { res.json({ members: [], owner: false, canManage: false, me: { role: a.role, perms: [...a.perms] }, ...catalogue }); return; }
  const rows = await db.select({ id: users.id, email: users.email, name: users.name, role: users.teamRole, access: users.access, permissions: users.permissions, createdAt: users.createdAt })
    .from(users).where(eq(users.teamOwnerId, a.workspaceId)).orderBy(asc(users.createdAt));
  const admins = new Set(await Promise.all(rows.map(async (r) => ((await isAdminUser(r.id)) ? r.id : ""))));
  res.json({
    members: rows.map((r) => { const role = roleOf(a.workspaceId, r.role); return { ...r, role, access: cleanAccess(r.access), permissions: cleanOverrides(role, r.permissions), perms: [...permsFor(role, r.permissions, admins.has(r.id))], serverAdmin: admins.has(r.id), you: r.id === a.actorId }; }),
    owner: true, canManage: true, canManageAdmins: canManageAdmins(a), me: { id: a.actorId, role: a.role, perms: [...a.perms] },
    platforms: ACCESS_PLATFORMS.map((p) => ({ id: p, name: PLATFORM_LABEL[p] })), ...catalogue,
  });
});

// Login activity (panel + Claude connector) of the owner and their team, newest first.
router.get("/team/logins", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("team.manage")) { res.status(403).json({ error: deniedText("team.manage") }); return; }
  const team = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.teamOwnerId, a.workspaceId));
  const [owner] = await db.select({ email: users.email }).from(users).where(eq(users.id, a.workspaceId)).limit(1);
  const ids = [a.workspaceId, ...team.map((u) => u.id)];
  const rows = await db.select().from(loginEvents)
    .where(or(inArray(loginEvents.userId, ids), inArray(loginEvents.email, [owner?.email ?? a.email, ...team.map((x) => x.email)])))
    .orderBy(desc(loginEvents.id)).limit(1000);
  res.json({ events: rows.map((r) => ({ at: r.createdAt, email: r.email, method: r.method, success: r.success === 1, ip: r.ip, device: r.userAgent, detail: r.detail })) });
});

router.post("/team", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("team.manage")) { teamDeny(a, req, res, 403, deniedText("team.manage"), "add a person"); return; }
  const email = String(req.body?.email ?? "").trim().toLowerCase();
  const password = String(req.body?.password ?? "");
  const role: Role = (TEAM_ROLES as string[]).includes(req.body?.role) ? req.body.role : "member";
  if (role === "admin" && !canManageAdmins(a)) { teamDeny(a, req, res, 403, "Only the owner can add an admin.", `add ${email} as admin`); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { res.status(400).json({ error: "Valid email required" }); return; }
  if (password.length < 10) { res.status(400).json({ error: "Temporary password must be at least 10 characters" }); return; }
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) { res.status(409).json({ error: "This email already has an account" }); return; }
  const permissions = cleanOverrides(role, req.body?.permissions);
  const access = req.body?.access === "all" ? null : (cleanAccess(req.body?.access) ?? { platforms: [], accounts: {} });
  const [u] = await db.insert(users).values({
    id: createId(), email, name: String(req.body?.name ?? "").trim().slice(0, 200) || null,
    passwordHash: await hash(password, 12), teamOwnerId: a.workspaceId, teamRole: role, plan: a.user.plan,
    // Access chosen while adding the person; null only when "everything" is picked explicitly.
    access, permissions,
  }).returning({ id: users.id, email: users.email, name: users.name, role: users.teamRole });
  teamLog(a, req, "Added a team member", `${email} as ${roleWord(role)} · access: ${accText(access)}${permissions ? ` · switches: ${permDiff(role, null, permissions)}` : ""}`);
  res.status(201).json({ member: u });
});

router.patch("/team/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("team.manage")) { teamDeny(a, req, res, 403, deniedText("team.manage"), "change a person"); return; }
  const [t] = await db.select({ id: users.id, email: users.email, role: users.teamRole, access: users.access, permissions: users.permissions })
    .from(users).where(and(eq(users.id, req.params.id), eq(users.teamOwnerId, a.workspaceId))).limit(1);
  if (!t) { res.status(404).json({ error: "Team member not found" }); return; }
  if (t.id === a.actorId) { teamDeny(a, req, res, 403, "You cannot change your own role, permissions, access or password here (use My account for your password).", `change ${t.email} (self)`); return; }
  const oldRole = roleOf(a.workspaceId, t.role);
  const newRole: Role = req.body?.role !== undefined ? ((TEAM_ROLES as string[]).includes(req.body.role) ? req.body.role : "member") : oldRole;
  if ((oldRole === "admin" || newRole === "admin") && !canManageAdmins(a)) { teamDeny(a, req, res, 403, "Only the owner can change an admin or make someone admin.", `change ${t.email}`); return; }
  const set: Record<string, unknown> = { updatedAt: new Date() };
  const lines: string[] = [];
  if (newRole !== oldRole) { set.teamRole = newRole; lines.push(`role ${roleWord(oldRole)} → ${roleWord(newRole)}`); }
  // Switches are kept as differences from the role; a role change without new switches keeps the old ones that still differ.
  const nextPerms = req.body?.permissions !== undefined ? cleanOverrides(newRole, req.body.permissions) : cleanOverrides(newRole, t.permissions);
  if (JSON.stringify(nextPerms) !== JSON.stringify(cleanOverrides(oldRole, t.permissions)) || newRole !== oldRole) {
    set.permissions = nextPerms;
    const d = permDiff(newRole, t.permissions, nextPerms, oldRole);
    if (d) lines.push(`permissions ${d}`);
  }
  if (req.body?.access !== undefined) {
    const next = req.body.access === "all" ? null : (cleanAccess(req.body.access) ?? { platforms: [], accounts: {} });
    const before = accText(cleanAccess(t.access)), after = accText(next);
    set.access = next; if (before !== after) lines.push(`access ${before} → ${after}`);
  }
  if (req.body?.password) {
    if (String(req.body.password).length < 10) { res.status(400).json({ error: "Password must be at least 10 characters" }); return; }
    set.passwordHash = await hash(String(req.body.password), 12); lines.push("password reset");
  }
  await db.update(users).set(set).where(eq(users.id, t.id));
  forgetAccess(t.id);
  if (lines.length) teamLog(a, req, "Changed a team member", `${t.email}: ${lines.join(" · ")}`);
  res.json({ ok: true });
});

/**
 * Activity log: who did what. The owner (and admins) see the whole team; a member sees only their own lines.
 * Filters: actor (person id), kind (action | tool | denied), q (text), from/to dates. 50 a page (offset).
 */
router.get("/team/activity", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  const seeAll = a.perms.has("team.manage");
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 10), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const conds = [eq(activityLog.workspaceId, a.workspaceId)];
  if (!seeAll) conds.push(eq(activityLog.actorId, a.actorId));
  else if (typeof req.query.actor === "string" && req.query.actor) conds.push(eq(activityLog.actorId, req.query.actor));
  if (typeof req.query.kind === "string" && ["action", "tool", "denied"].includes(req.query.kind)) conds.push(eq(activityLog.kind, req.query.kind));
  const q = String(req.query.q ?? "").trim().slice(0, 100);
  if (q) conds.push(or(ilike(activityLog.action, `%${q}%`), ilike(activityLog.target, `%${q}%`), ilike(activityLog.actorEmail, `%${q}%`))!);
  // Team and access changes (roles, permissions, access, people added / removed, refused team changes).
  if (req.query.topic === "team") conds.push(or(ilike(activityLog.action, "%team member%"), ilike(activityLog.action, "Team change refused%"))!);
  const from = new Date(String(req.query.from ?? "")), to = new Date(String(req.query.to ?? ""));
  if (!isNaN(+from)) conds.push(gte(activityLog.createdAt, from));
  if (!isNaN(+to)) conds.push(lte(activityLog.createdAt, to));
  const where = and(...conds);
  if (req.query.format === "csv") {
    const all = await db.select().from(activityLog).where(where).orderBy(desc(activityLog.id)).limit(20000);
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["When (UTC)", "Person", "What", "Details", "Type", "Result", "Where", "IP"].map(esc).join(","),
      ...all.map((r) => [r.createdAt.toISOString().replace("T", " ").slice(0, 19), r.actorEmail, r.action, r.target, r.kind, r.ok ? "ok" : "failed / refused", r.via, r.ip].map(esc).join(","))];
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="activity-log.csv"`);
    res.send(lines.join("\n")); return;
  }
  const [rows, [{ n }]] = await Promise.all([
    db.select().from(activityLog).where(where).orderBy(desc(activityLog.id)).limit(limit).offset(offset),
    db.select({ n: count() }).from(activityLog).where(where),
  ]);
  const people = seeAll ? await db.select({ id: users.id, email: users.email, name: users.name }).from(users)
    .where(or(eq(users.id, a.workspaceId), eq(users.teamOwnerId, a.workspaceId))) : [];
  res.json({ rows, total: Number(n), limit, offset, people });
});

router.delete("/team/:id", async (req, res) => {
  const a = await actorOr401(req, res); if (!a) return;
  if (!a.perms.has("team.manage")) { teamDeny(a, req, res, 403, deniedText("team.manage"), "remove a person"); return; }
  const [t] = await db.select({ id: users.id, email: users.email, role: users.teamRole }).from(users).where(and(eq(users.id, req.params.id), eq(users.teamOwnerId, a.workspaceId))).limit(1);
  if (!t) { res.status(404).json({ error: "Team member not found" }); return; }
  if (t.id === a.actorId) { teamDeny(a, req, res, 403, "You cannot remove yourself.", `remove ${t.email} (self)`); return; }
  if (roleOf(a.workspaceId, t.role) === "admin" && !canManageAdmins(a)) { teamDeny(a, req, res, 403, "Only the owner can remove an admin.", `remove ${t.email}`); return; }
  await db.delete(users).where(eq(users.id, t.id));
  teamLog(a, req, "Removed a team member", `${t.email} (${roleWord(t.role)})`);
  res.json({ ok: true });
});

export default router;

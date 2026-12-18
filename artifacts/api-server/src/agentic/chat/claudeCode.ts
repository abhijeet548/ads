import { spawn } from "node:child_process";
import { scopeContext } from "./scopeContext.js";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { db, chatMessages, chatFiles, apiKeys, claudeLinks } from "@workspace/db";
import { asc, eq, inArray } from "drizzle-orm";
import { decryptToken } from "../../lib/tokenCrypto.js";
import { logger } from "../../lib/logger.js";
import { filePath, type TurnResult } from "./assistant.js";
import { AllKeysBusyError, CcKeyProblemError } from "./errors.js";
import ExcelJS from "exceljs";
import { scopePrompt, sessionScope, type ChatScope } from "./scope.js";

/**
 * Panel chat on Claude Code (the official CLI, headless `claude -p`) with the server's Claude login = the OWNER's
 * personal Claude subscription. Owner-only by design: a personal subscription must not serve other people.
 * Workspace /opt/ads-assistant (CLAUDE.md = ads rules). Tools are fixed per call from its .claude/settings.json:
 * Digitalrubix connector read + Factory tools allowed; enable tools, Bash, Edit, Write and reading the app/secrets denied.
 * Everything still goes through the Factory (built PAUSED, go-live approved in the panel).
 */

export const CC_DIR = process.env.CLAUDE_CODE_WORKSPACE ?? "/opt/ads-assistant";
const CC_BIN = process.env.CLAUDE_CODE_BIN ?? "claude";
const TURN_TIMEOUT_MS = 15 * 60_000;

export function claudeCodeEnabled(): boolean {
  return (process.env.CHAT_CLAUDE_CODE ?? "off").toLowerCase() === "on";
}

async function permissionLists(): Promise<{ allow: string[]; deny: string[] }> {
  const s = JSON.parse(await fs.readFile(path.join(CC_DIR, ".claude/settings.json"), "utf8"));
  // The panel connects straight to this server's MCP (server "drx"), not through the claude.ai connector.
  const local = (r: string) => r.replace(/^mcp__claude_ai_Digitalrubix_MCP__/, "mcp__drx__");
  return { allow: (s.permissions?.allow ?? []).map(local), deny: (s.permissions?.deny ?? []).map(local) };
}

async function xlsxToCsv(buf: Buffer): Promise<string> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as any);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    out.push(`# Sheet: ${ws.name}`);
    ws.eachRow((row) => out.push((row.values as unknown[]).slice(1).map((v: any) => {
      const t = v == null ? "" : typeof v === "object" ? (v.text ?? v.result ?? v.hyperlink ?? JSON.stringify(v)) : String(v);
      return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    }).join(",")));
  });
  return out.join("\n");
}

/**
 * Each person works in their own folder (users/<id>): Claude may only read inside it, so customers never see each
 * other's files. CLAUDE.md in the parent folder still applies.
 */
async function personDir(actorId: string): Promise<string> {
  const dir = path.join(CC_DIR, "users", actorId.replace(/[^\w-]/g, ""));
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

/** Copies the message's attachments into the person's folder (Excel → CSV) and describes them for the prompt. */
async function stageFiles(fileIds: string[], cwd: string): Promise<string[]> {
  if (!fileIds.length) return [];
  const files = await db.select().from(chatFiles).where(inArray(chatFiles.id, fileIds));
  const dir = path.join(cwd, "files");
  await fs.mkdir(dir, { recursive: true });
  const notes: string[] = [];
  for (const f of files) {
    const safe = f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80);
    try {
      const buf = await fs.readFile(filePath(f));
      if (/spreadsheetml|ms-excel/.test(f.mime) || /\.xlsx$/i.test(f.name)) {
        const rel = `files/${f.id.slice(0, 8)}-${safe}.csv`;
        await fs.writeFile(path.join(cwd, rel), await xlsxToCsv(buf));
        notes.push(`- ${f.name}: Excel converted to CSV at ${rel} (Read it)`);
      } else {
        const rel = `files/${f.id.slice(0, 8)}-${safe}`;
        await fs.writeFile(path.join(cwd, rel), buf);
        notes.push(`- ${f.name} (${f.mime}) at ${rel} (Read it)${f.publicUrl ? `; public URL for ads: ${f.publicUrl}` : ""}`);
      }
    } catch (e) { notes.push(`- ${f.name}: could not be prepared (${(e as Error).message})`); }
  }
  return notes;
}

/**
 * Whose Claude subscription answers for this person: their own linked token (claude setup-token), or the server's
 * Claude Code login for the listed panel emails (the server login's own holder). Never someone else's subscription.
 */
export interface CcIdentity { actorId: string; token?: string; apiKey?: string; serverLogin: boolean }

export async function ccIdentity(actor: { actorId: string; email: string }): Promise<CcIdentity | null> {
  if (!claudeCodeEnabled()) return null;
  const [link] = await db.select().from(claudeLinks).where(eq(claudeLinks.userId, actor.actorId)).limit(1);
  const token = link ? decryptToken(link.encryptedToken) : null;
  if (token) return { actorId: actor.actorId, token, serverLogin: false };
  const listed = (process.env.CHAT_CLAUDE_CODE_USERS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return listed.includes(actor.email.toLowerCase()) ? { actorId: actor.actorId, serverLogin: true } : null;
}

/** Child environment: only what Claude Code needs (no app secrets). Linked tokens get their own home folder. */
async function childEnv(id: CcIdentity, mcpKey: string): Promise<NodeJS.ProcessEnv> {
  const home = id.serverLogin && !id.apiKey ? (process.env.CLAUDE_CODE_HOME ?? "/root") : path.join(CC_DIR, ".homes", id.actorId.replace(/[^\w-]/g, ""));
  if (!id.serverLogin) await fs.mkdir(home, { recursive: true, mode: 0o700 });
  return {
    PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: home, LANG: "C.UTF-8",
    // Keep big ad-account results (e.g. long account lists) in the reply instead of a side file it may not read.
    MAX_MCP_OUTPUT_TOKENS: process.env.CLAUDE_CODE_MCP_OUTPUT_TOKENS ?? "60000",
    DRX_MCP_KEY: mcpKey,
    ...(id.token ? { CLAUDE_CODE_OAUTH_TOKEN: id.token } : {}),
    ...(id.apiKey ? { ANTHROPIC_API_KEY: id.apiKey } : {}),
  };
}

/** A connector key for this one turn, as the PERSON (members get member tools), deleted afterwards. */
async function turnMcpKey(actorId: string, scope?: ChatScope | null): Promise<{ raw: string; drop: () => Promise<void> }> {
  const raw = `drx_${randomBytes(24).toString("hex")}`;
  const [row] = await db.insert(apiKeys).values({ userId: actorId, keyHash: createHash("sha256").update(raw).digest("hex"), keyPrefix: raw.slice(0, 12), name: "Panel chat turn", scope: scope ?? null }).returning({ id: apiKeys.id });
  return { raw, drop: async () => { await db.delete(apiKeys).where(eq(apiKeys.id, row.id)).catch(() => {}); } };
}

/** Checks a pasted token with one tiny request. Returns null when it works, else the problem. */
export async function testClaudeToken(actorId: string, token: string): Promise<string | null> {
  const id: CcIdentity = { actorId, token, serverLogin: false };
  let result: any = null;
  try {
    await run(["-p", "--output-format", "stream-json", "--verbose", "--strict-mcp-config", "--disallowedTools", "Bash,Edit,Write,NotebookEdit"],
      "Reply with exactly: OK", (e) => { if (e.type === "result") result = e; }, await childEnv(id, ""), 120_000, await personDir(actorId));
  } catch (e) {
    logger.warn({ err: (e as Error).message.slice(0, 300) }, "claude token test failed");
    return result?.result ? String(result.result).slice(0, 300) : "the token is not valid or has expired. Run claude setup-token again and paste the new token.";
  }
  return result && !result.is_error ? null : String(result?.result ?? "no answer").slice(0, 300);
}

function run(args: string[], prompt: string, onEvent: (e: any) => void, env: NodeJS.ProcessEnv, timeoutMs = TURN_TIMEOUT_MS, cwd = CC_DIR): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(CC_BIN, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = ""; let err = ""; let sawResult = false;
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("Claude took too long and was stopped.")); }, timeoutMs);
    child.stdout.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        try { const ev = JSON.parse(line); if (ev.type === "result") sawResult = true; onEvent(ev); } catch { /* non-JSON notice */ }
      }
    });
    child.stderr.on("data", (d) => { err += d.toString(); if (err.length > 20_000) err = err.slice(-20_000); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    // A non-zero exit after a "result" event still carries the reason (e.g. no credit): let the caller read it.
    child.on("close", (code) => { clearTimeout(timer); code === 0 || sawResult ? resolve() : reject(new Error(`claude exited ${code}: ${err.slice(-500)}`)); });
    child.stdin.end(prompt);
  });
}

export async function runClaudeCodeTurn(opts: { userId: string; sessionId: string; onProgress: (step: string) => void; cc: CcIdentity }): Promise<TurnResult> {
  const rows = await db.select({ role: chatMessages.role, text: chatMessages.text, attachments: chatMessages.attachments, meta: chatMessages.meta })
    .from(chatMessages).where(eq(chatMessages.sessionId, opts.sessionId)).orderBy(asc(chatMessages.id))
    // Failed replies (limit reached, token expired…) are not part of the conversation: "Continue" answers the message before them.
    .then((all) => all.filter((m) => !(m.role === "assistant" && (m.meta as { error?: boolean } | null)?.error)));
  const last = rows[rows.length - 1];
  if (!last || last.role !== "user") throw new Error("No new message to answer");
  const resumeId = [...rows].reverse().map((r) => (r.meta as any)?.ccSession as string | undefined).find(Boolean);
  const cwd = await personDir(opts.cc.actorId);
  const notes = await stageFiles(((last.attachments ?? []) as { fileId: string }[]).map((a) => a.fileId), cwd);
  const message = [last.text?.trim() || "(no text)", notes.length ? `\nAttached files:\n${notes.join("\n")}` : ""].join("");
  // Earlier messages of this chat, for a fresh start when the Claude session can't be resumed.
  const recap = rows.slice(-12, -1).filter((r) => !(r.meta as any)?.error)
    .map((r) => `${r.role === "user" ? "Owner" : "You"}: ${String(r.text ?? "").slice(0, 2000)}`).join("\n\n");

  const { allow, deny } = await permissionLists();
  const scope = await sessionScope(opts.sessionId);
  const extra = (await scopeContext(opts.userId, scope)).trim() + "\n\nYou are answering inside the Digital Rubix panel chat (the user reads your reply as Markdown). Files the user attaches are copied to ./files. Before factory_submit_operations, show a short summary and wait for the user's OK in the next message. If a tool is not available to this user, say the owner or a reviewer of their workspace handles that step.";
  const base = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default",
    "--mcp-config", path.join(CC_DIR, ".mcp-panel.json"), "--strict-mcp-config",
    "--allowedTools", allow.join(","), "--disallowedTools", deny.join(","), "--append-system-prompt", extra];

  const meta: TurnResult["meta"] = { tools: [], usage: { input: 0, output: 0, cacheRead: 0 }, provider: "claude-code" as any };
  const mcp = await turnMcpKey(opts.cc.actorId, scope);
  const env = await childEnv(opts.cc, mcp.raw);
  const attempt = async (args: string[], prompt: string) => {
    let result: any = null; let session: string | undefined;
    await run(args, prompt, (e) => {
      if (e.type === "system" && e.subtype === "init") { session = e.session_id; meta.model = e.model; }
      if (e.type === "assistant") for (const b of e.message?.content ?? []) if (b.type === "tool_use") {
        const name = String(b.name).replace(/^mcp__[^_]+__/, "");
        meta.tools.push({ name, ok: true });
        opts.onProgress(`Checking ${name}…`);
      }
      if (e.type === "user") for (const b of e.message?.content ?? []) if (b.type === "tool_result" && b.is_error && meta.tools.length) meta.tools[meta.tools.length - 1].ok = false;
      if (e.type === "result") result = e;
    }, env, TURN_TIMEOUT_MS, cwd);
    return { result, session: result?.session_id ?? session };
  };

  opts.onProgress("Thinking…");
  let out: { result: any; session?: string };
  try {
    try {
      out = await attempt(resumeId ? [...base, "--resume", resumeId] : base, message);
    } catch (e) {
      if (!resumeId) throw e;
      logger.warn({ err: (e as Error).message.slice(0, 300) }, "claude code resume failed, starting fresh");
      out = await attempt(base, recap ? `Earlier in this chat:\n${recap}\n\nNew message:\n${message}` : message);
    }
  } finally { await mcp.drop(); }
  if (opts.cc.token) db.update(claudeLinks).set({ lastUsedAt: new Date() }).where(eq(claudeLinks.userId, opts.cc.actorId)).catch(() => {});
  const r = out.result ?? {};
  const text = String(r.result ?? "").trim();
  if (r.is_error || !text) {
    if (opts.cc.apiKey) {
      if (/credit balance|billing|purchase credits/i.test(text)) throw new CcKeyProblemError("This Claude API key has no credit left.", 6 * 3600);
      if (/invalid.*api key|x-api-key|authentication|401|permission/i.test(text)) throw new CcKeyProblemError("This Claude API key is not valid.", 6 * 3600);
      if (/rate limit|overloaded|429|529/i.test(text)) throw new CcKeyProblemError("This Claude API key is busy.", 65);
    }
    if (/usage limit|rate limit|limit reached|out of usage|5-hour|weekly limit/i.test(text)) {
      throw new AllKeysBusyError(`Your Claude Pro usage limit is reached for now (${text.slice(0, 200)}). It resets in a few hours; a free Gemini key in Campaign Factory → AI keys can answer meanwhile.`);
    }
    if (/not logged in|login|authenticat|OAuth|invalid.*token|expired/i.test(text)) {
      if (opts.cc.token) await db.update(claudeLinks).set({ lastError: "expired" }).where(eq(claudeLinks.userId, opts.cc.actorId)).catch(() => {});
      throw new AllKeysBusyError(opts.cc.serverLogin
        ? "Claude Code on the server is logged out. On the server run: claude  then  /login  (one time)."
        : "Your Claude plan token has expired or was logged out. Update it: Ads Assistant chat → \"1. Your Claude (My Claude)\" → paste a new token from claude setup-token → Update token. Then send your message again; the chat carries on where it stopped.");
    }
    throw new Error(text || `Claude Code stopped (${r.subtype ?? "no result"})`);
  }
  meta.usage.input = r.usage?.input_tokens ?? 0; meta.usage.output = r.usage?.output_tokens ?? 0; meta.usage.cacheRead = r.usage?.cache_read_input_tokens ?? 0;
  (meta as any).ccSession = out.session;
  logger.info({ sessionId: opts.sessionId, tools: meta.tools.length, model: meta.model }, "claude code chat turn done");
  return { text, apiMessages: [{ role: "assistant", content: [{ type: "text", text }] }], meta };
}

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { db, chatMessages, chatFiles } from "@workspace/db";
import { asc, eq, inArray } from "drizzle-orm";
import { logger } from "../../lib/logger.js";
import { AllKeysBusyError, filePath, type TurnResult } from "./assistant.js";
import ExcelJS from "exceljs";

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

/** Copies the message's attachments into the workspace (Excel → CSV) and describes them for the prompt. */
async function stageFiles(fileIds: string[]): Promise<string[]> {
  if (!fileIds.length) return [];
  const files = await db.select().from(chatFiles).where(inArray(chatFiles.id, fileIds));
  const dir = path.join(CC_DIR, "files");
  await fs.mkdir(dir, { recursive: true });
  const notes: string[] = [];
  for (const f of files) {
    const safe = f.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80);
    try {
      const buf = await fs.readFile(filePath(f));
      if (/spreadsheetml|ms-excel/.test(f.mime) || /\.xlsx$/i.test(f.name)) {
        const rel = `files/${f.id.slice(0, 8)}-${safe}.csv`;
        await fs.writeFile(path.join(CC_DIR, rel), await xlsxToCsv(buf));
        notes.push(`- ${f.name}: Excel converted to CSV at ${rel} (Read it)`);
      } else {
        const rel = `files/${f.id.slice(0, 8)}-${safe}`;
        await fs.writeFile(path.join(CC_DIR, rel), buf);
        notes.push(`- ${f.name} (${f.mime}) at ${rel} (Read it)${f.publicUrl ? `; public URL for ads: ${f.publicUrl}` : ""}`);
      }
    } catch (e) { notes.push(`- ${f.name}: could not be prepared (${(e as Error).message})`); }
  }
  return notes;
}

function run(args: string[], prompt: string, onEvent: (e: any) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(CC_BIN, args, {
      cwd: CC_DIR,
      // Minimal environment: the app's secrets (database, session, tokens) are not passed on.
      env: { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: process.env.CLAUDE_CODE_HOME ?? "/root", LANG: "C.UTF-8",
        // Keep big ad-account results (e.g. long account lists) in the reply instead of a side file it may not read.
        MAX_MCP_OUTPUT_TOKENS: process.env.CLAUDE_CODE_MCP_OUTPUT_TOKENS ?? "60000",
        DRX_MCP_KEY: process.env.DRX_MCP_KEY ?? "" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = ""; let err = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("Claude took too long (15 min) and was stopped.")); }, TURN_TIMEOUT_MS);
    child.stdout.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        try { onEvent(JSON.parse(line)); } catch { /* non-JSON notice */ }
      }
    });
    child.stderr.on("data", (d) => { err += d.toString(); if (err.length > 20_000) err = err.slice(-20_000); });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(`claude exited ${code}: ${err.slice(-500)}`)); });
    child.stdin.end(prompt);
  });
}

export async function runClaudeCodeTurn(opts: { userId: string; sessionId: string; onProgress: (step: string) => void }): Promise<TurnResult> {
  const rows = await db.select({ role: chatMessages.role, text: chatMessages.text, attachments: chatMessages.attachments, meta: chatMessages.meta })
    .from(chatMessages).where(eq(chatMessages.sessionId, opts.sessionId)).orderBy(asc(chatMessages.id));
  const last = rows[rows.length - 1];
  if (!last || last.role !== "user") throw new Error("No new message to answer");
  const resumeId = [...rows].reverse().map((r) => (r.meta as any)?.ccSession as string | undefined).find(Boolean);
  const notes = await stageFiles(((last.attachments ?? []) as { fileId: string }[]).map((a) => a.fileId));
  const message = [last.text?.trim() || "(no text)", notes.length ? `\nAttached files:\n${notes.join("\n")}` : ""].join("");
  // Earlier messages of this chat, for a fresh start when the Claude session can't be resumed.
  const recap = rows.slice(-12, -1).filter((r) => !(r.meta as any)?.error)
    .map((r) => `${r.role === "user" ? "Owner" : "You"}: ${String(r.text ?? "").slice(0, 2000)}`).join("\n\n");

  const { allow, deny } = await permissionLists();
  const extra = "You are answering inside the Digital Rubix panel chat (the owner reads your reply as Markdown). Files the owner attaches are copied to ./files. Before factory_submit_operations, show a short summary and wait for the owner's OK in the next message.";
  if (!process.env.DRX_MCP_KEY) throw new Error("DRX_MCP_KEY is not set on the server (panel chat connection key).");
  const base = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "default",
    "--mcp-config", path.join(CC_DIR, ".mcp-panel.json"), "--strict-mcp-config",
    "--allowedTools", allow.join(","), "--disallowedTools", deny.join(","), "--append-system-prompt", extra];

  const meta: TurnResult["meta"] = { tools: [], usage: { input: 0, output: 0, cacheRead: 0 }, provider: "claude-code" as any };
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
    });
    return { result, session: result?.session_id ?? session };
  };

  opts.onProgress("Thinking…");
  let out: { result: any; session?: string };
  try {
    out = await attempt(resumeId ? [...base, "--resume", resumeId] : base, message);
  } catch (e) {
    if (!resumeId) throw e;
    logger.warn({ err: (e as Error).message.slice(0, 300) }, "claude code resume failed, starting fresh");
    out = await attempt(base, recap ? `Earlier in this chat:\n${recap}\n\nNew message from the owner:\n${message}` : message);
  }
  const r = out.result ?? {};
  const text = String(r.result ?? "").trim();
  if (r.is_error || !text) {
    if (/usage limit|rate limit|limit reached|out of usage|5-hour|weekly limit/i.test(text)) {
      throw new AllKeysBusyError(`Your Claude Pro usage limit is reached for now (${text.slice(0, 200)}). It resets in a few hours; a free Gemini key in Campaign Factory → AI keys can answer meanwhile.`);
    }
    if (/not logged in|login|authenticat|OAuth/i.test(text)) throw new AllKeysBusyError("Claude Code on the server is logged out. On the server run: claude  then  /login  (one time).");
    throw new Error(text || `Claude Code stopped (${r.subtype ?? "no result"})`);
  }
  meta.usage.input = r.usage?.input_tokens ?? 0; meta.usage.output = r.usage?.output_tokens ?? 0; meta.usage.cacheRead = r.usage?.cache_read_input_tokens ?? 0;
  (meta as any).ccSession = out.session;
  logger.info({ sessionId: opts.sessionId, tools: meta.tools.length, model: meta.model }, "claude code chat turn done");
  return { text, apiMessages: [{ role: "assistant", content: [{ type: "text", text }] }], meta };
}

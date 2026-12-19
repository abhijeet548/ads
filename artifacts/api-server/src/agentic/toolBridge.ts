import { z } from "zod";
import { checkToolMedia } from "./mediaGuard.js";
import { accessOf, checkToolAccess } from "../lib/access.js";
import { actorInfo, logActivity, toolActionLabel } from "../lib/activity.js";
import type { Brief } from "./types.js";
import { checkToolScope, type ChatScope } from "./chat/scope.js";
import { tagCurrency } from "../mcp/currency.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGoogleAdsTools } from "../mcp/tools/google.js";
import { registerMetaAdsTools } from "../mcp/tools/meta.js";
import type { AuthContext } from "../mcp/server.js";
import { FORCE_PAUSED_ARGS, GO_LIVE_TOOLS, type ToolResult } from "./types.js";

type Handler = (args: Record<string, unknown>, extra: unknown) => Promise<{
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}>;

interface RegisteredTool {
  name: string;
  description: string;
  shape: z.ZodRawShape;
  handler: Handler;
}

/**
 * Captures the existing MCP tool registrations for one user so the engine can call
 * them in-process. Re-uses all OAuth / token / MCC / retry logic in mcp/tools/*.
 */
function captureTools(userId: string): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();
  const capture = {
    tool: (...args: unknown[]) => {
      const name = args[0] as string;
      const description = typeof args[1] === "string" ? args[1] : "";
      const handler = args[args.length - 1] as Handler;
      const shape = (args.find((a, i) => i >= 1 && a && typeof a === "object" && !Array.isArray(a)) ?? {}) as z.ZodRawShape;
      tools.set(name, { name, description, shape, handler });
    },
  };
  const auth: AuthContext = { userId, apiKeyId: 0, plan: "max" };
  registerGoogleAdsTools(capture as unknown as McpServer, auth);
  registerMetaAdsTools(capture as unknown as McpServer, auth);
  return tools;
}

const cache = new Map<string, { tools: Map<string, RegisteredTool>; at: number }>();
const CACHE_MS = 10 * 60_000;

function toolsFor(userId: string) {
  const hit = cache.get(userId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tools;
  const tools = captureTools(userId);
  cache.set(userId, { tools, at: Date.now() });
  if (cache.size > 5000) cache.delete(cache.keys().next().value as string);
  return tools;
}

export class ToolGuardError extends Error {}

export interface CallContext {
  userId: string;
  /** Only true for go_live jobs that reference an approved approval. */
  allowGoLive: boolean;
  /** Panel chat: only these accounts (see chat/scope.ts). */
  scope?: ChatScope | null;
  /** Campaign build: uploads used must be tagged for this brief's project. */
  brief?: Partial<Brief>;
  /** The person acting (panel chat): their Team access is enforced and the call goes into the activity log. */
  actorId?: string;
}

export function listToolNames(userId: string): string[] {
  return [...toolsFor(userId).keys()];
}

export async function callTool(ctx: CallContext, name: string, rawArgs: Record<string, unknown>): Promise<ToolResult> {
  const tool = toolsFor(ctx.userId).get(name);
  if (!tool) throw new ToolGuardError(`Unknown tool "${name}"`);

  if (!ctx.allowGoLive) {
    if (GO_LIVE_TOOLS.has(name)) {
      throw new ToolGuardError(`"${name}" can only run after human approval (go-live gate).`);
    }
    // Any tool that can switch an entity on via a status argument is also gated.
    const status = String(rawArgs.status ?? "").toUpperCase();
    if (status === "ACTIVE" || status === "ENABLED") {
      throw new ToolGuardError(`"${name}" with status ${status} requires human approval (go-live gate).`);
    }
  }

  let scoped = rawArgs;
  if (ctx.scope) {
    const chk = await checkToolScope(ctx.userId, ctx.scope, name, rawArgs);
    if ("error" in chk) return { ok: false, text: chk.error, json: null };
    scoped = chk.args;
  }
  // Team access: a member may use only the platforms / ad accounts the owner gave them.
  if (ctx.actorId) {
    const denied = checkToolAccess(await accessOf(ctx.actorId), name, scoped);
    if (denied) {
      const who = await actorInfo(ctx.actorId);
      logActivity({ workspaceId: ctx.userId, actorId: ctx.actorId, actorEmail: who?.email, kind: "denied", action: `AI tool refused: ${name}`, target: denied.slice(0, 200), ok: false, via: "chat" });
      return { ok: false, text: denied, json: null };
    }
  }
  const args = { ...scoped, ...(FORCE_PAUSED_ARGS[name] ?? {}) };
  // Wrong-photo guard: panel uploads must be the team's own, tagged, and (in a build) for this project.
  const mediaErrors = await checkToolMedia(ctx.userId, args, ctx.brief);
  if (mediaErrors.length) return { ok: false, text: `File check failed: ${mediaErrors.join(" ")}`, json: null };
  const parsed = z.object(tool.shape).safeParse(args);
  if (!parsed.success) {
    return {
      ok: false,
      text: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      json: null,
    };
  }

  const res = await tool.handler(parsed.data as Record<string, unknown>, {});
  // Same currency rule as the MCP server: account currency, never "Usd" labels.
  const text = await tagCurrency(ctx.userId, name, parsed.data as Record<string, unknown>, (res.content ?? []).map((c) => c.text ?? "").join("\n"))
    .catch(() => (res.content ?? []).map((c) => c.text ?? "").join("\n"));
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* plain-text result */ }
  if (ctx.actorId) {
    const a = parsed.data as Record<string, unknown>;
    const acct = a.customerId ?? a.accountId ?? a.adAccountId;
    const who = await actorInfo(ctx.actorId);
    logActivity({ workspaceId: ctx.userId, actorId: ctx.actorId, actorEmail: who?.email, kind: "tool", action: toolActionLabel(name), target: acct ? `account ${String(acct)}` : null, ok: !res.isError, via: "chat" });
  }
  return { ok: !res.isError, text, json };
}

// ── Read-only tool catalogue (panel assistant) ──
// Only names that read: the assistant can look at accounts, never change them (changes go through operations + review).
const READ_TOOL = /^(google|meta)_(list_|get_|search_|analyze_|check_|detect_|keyword_suggestions$)/;
export function isReadOnlyTool(name: string): boolean {
  return READ_TOOL.test(name) && !GO_LIVE_TOOLS.has(name);
}

function zodInfo(s: any): { type: string; optional: boolean; description?: string } {
  let optional = false; let cur = s; const description = s?.description;
  while (cur?._def && ["ZodOptional", "ZodDefault", "ZodNullable"].includes(cur._def.typeName)) {
    optional = true; cur = cur._def.innerType;
  }
  const t = cur?._def?.typeName ?? "unknown";
  const type = t === "ZodEnum" ? `one of ${JSON.stringify(cur._def.values)}`
    : t === "ZodArray" ? `array of ${zodInfo(cur._def.type).type}` : t.replace(/^Zod/, "").toLowerCase();
  return { type, optional, description: description ?? cur?.description };
}

export function readToolCatalogue(userId: string): { name: string; summary: string }[] {
  return [...toolsFor(userId).values()].filter((t) => isReadOnlyTool(t.name)).sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ name: t.name, summary: t.description.split(/(?<=\.)\s/)[0].slice(0, 160) }));
}

export function describeTool(userId: string, name: string) {
  const t = toolsFor(userId).get(name);
  if (!t) return null;
  return {
    name: t.name, description: t.description,
    params: Object.entries(t.shape).map(([k, v]) => ({ name: k, ...zodInfo(v) })),
  };
}

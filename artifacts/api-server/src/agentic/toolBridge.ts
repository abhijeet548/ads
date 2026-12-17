import { z } from "zod";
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

  const args = { ...rawArgs, ...(FORCE_PAUSED_ARGS[name] ?? {}) };
  const parsed = z.object(tool.shape).safeParse(args);
  if (!parsed.success) {
    return {
      ok: false,
      text: `Invalid arguments for ${name}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
      json: null,
    };
  }

  const res = await tool.handler(parsed.data as Record<string, unknown>, {});
  const text = (res.content ?? []).map((c) => c.text ?? "").join("\n");
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* plain-text result */ }
  return { ok: !res.isError, text, json };
}

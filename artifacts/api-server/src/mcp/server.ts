import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { RULE_ORDER, skillConflicts } from "../agentic/skills.js";
import { checkToolMedia } from "../agentic/mediaGuard.js";
import { accessContext, accessOf, checkOperationsAccess, checkToolAccess, platformAllowed, runAllowed, toolPlatform } from "../lib/access.js";
import { actorInfo, logActivity, toolActionLabel } from "../lib/activity.js";
import { deniedText, permsFor, roleOf, type Perm, type Role } from "../lib/permissions.js";
import { isAdminUser } from "../middlewares/adminOnly.js";
import { notConnectedPlatform, tagCurrency } from "./currency.js";
import { checkToolScope, type ChatScope } from "../agentic/chat/scope.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { db } from "@workspace/db";
import { apiKeys, toolCalls, users, userSkills, agentRuns } from "@workspace/db";
import { eq, sql, and } from "drizzle-orm";
import { createHash } from "crypto";
import { registerGoogleAdsTools } from "./tools/google.js";
import { registerMetaAdsTools } from "./tools/meta.js";
import { registerLinkedInAdsTools } from "./tools/linkedin.js";
import { registerTikTokAdsTools } from "./tools/tiktok.js";
import { registerAmazonAdsTools } from "./tools/amazon.js";
import { registerMicrosoftAdsTools } from "./tools/microsoft.js";
import { registerChatGPTAdsTools } from "./tools/chatgpt.js";
import { registerUtilityTools } from "./tools/utilities.js";
import { registerFactoryTools } from "./tools/factory.js";
import { logger } from "../lib/logger.js";
import { getPlanLimits } from "../lib/plans.js";

export interface AuthContext {
  /** Workspace whose ad accounts and campaigns are used (a team member's owner). */
  userId: string;
  apiKeyId: number;
  plan: string;
  /** The person who connected (differs from userId for team members). */
  actorId?: string;
  role?: Role;
  /** Effective permissions of the person (lib/permissions.ts). */
  perms?: Set<Perm>;
  /** Panel-chat turn keys: the chat's accounts. Tools on other accounts are refused. */
  scope?: ChatScope | null;
  /** Panel-chat turn keys: the chat this turn belongs to (work it submits is linked to that chat). */
  chatSessionId?: string;
}

// Team members on the connector: the owner's accounts, but only reading tools and the Factory path
// (prepare -> build PAUSED -> human approval). No direct writes, no enabling, no approving.
const MEMBER_UTILITY_TOOLS = new Set([
  "get_connections_status", "get_usage_status", "get_business_profile", "echo_test", "get_benchmark_context",
  "audit_conversion_tracking", "list_monitors", "get_monitor_alerts", "list_scheduled_tasks", "get_user_skills",
  "generate_looker_studio_link", "generate_report_now",
]);
/** Tools that only read (any role that may use the chat or the connector gets these). */
const MCP_READ_TOOL = /^(google|meta|linkedin|tiktok|amazon|microsoft|chatgpt)_(list_|get_|search_|analyze_|check_|detect_|keyword_suggestions$)/;
const MCP_READ_UTILITY = new Set(["get_connections_status", "get_usage_status", "get_business_profile", "echo_test", "get_benchmark_context", "list_monitors", "get_monitor_alerts", "list_scheduled_tasks", "get_user_skills", "factory_get_run", "factory_list_runs", "factory_overview", "factory_knowledge", "factory_list_uploads"]);
/** Which tools a person is offered: owner / admin / reviewer as before (all), members as before, and nobody without
 *  "Create and change campaigns" gets a tool that changes anything; approving needs "Approve". */
export function mcpToolOffered(auth: Pick<AuthContext, "role" | "perms">, name: string): boolean {
  const perms = auth.perms;
  if (perms && !perms.has("campaigns.create") && !MCP_READ_TOOL.test(name) && !MCP_READ_UTILITY.has(name)) return false;
  if (perms && !perms.has("campaigns.approve") && (name === "factory_review" || name === "factory_decide_knowledge")) return false;
  if (auth.role === "member" || auth.role === "viewer") return memberMcpAllowed(name) || MCP_READ_UTILITY.has(name);
  return true;
}

export function memberMcpAllowed(name: string): boolean {
  if (/^(google|meta|linkedin|tiktok|amazon|microsoft|chatgpt)_(list_|get_|search_|analyze_|check_|detect_|keyword_suggestions$|suggest_ad_content$)/.test(name)) return true;
  if (name.startsWith("factory_")) return name !== "factory_review" && name !== "factory_decide_knowledge";
  // Creatives only draw pictures into the Library (nothing in an ad account): members make them for their campaigns.
  if (name === "creative_make" || name === "creative_status") return true;
  return MEMBER_UTILITY_TOOLS.has(name);
}

function platformFromToolName(name: string): string | null {
  if (name.startsWith("google_")) return "google_ads";
  if (name.startsWith("meta_")) return "meta_ads";
  if (name.startsWith("linkedin_")) return "linkedin_ads";
  if (name.startsWith("tiktok_")) return "tiktok_ads";
  if (name.startsWith("amazon_")) return "amazon_ads";
  if (name.startsWith("microsoft_")) return "microsoft_ads";
  if (name.startsWith("chatgpt_")) return "chatgpt_ads";
  return null;
}

const SYSTEM_PROMPT = `You are an expert digital advertising AI with DIRECT API access to live ad platforms via the connected MCP tools listed to you (the list is always complete and current, including a Looker Studio link generator). You have full capability to CREATE, EDIT, PAUSE, DELETE, and REPORT on campaigns across Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads, Amazon Ads, Microsoft Ads, and ChatGPT Ads — right now, in this conversation.

CRITICAL — TOOL USAGE IS MANDATORY:
You are REQUIRED to use the provided MCP tools to execute all advertising tasks. You are NEVER permitted to:
- Say "I can't create campaigns from here" (you can — you have the tools)
- Say "I don't have direct access to your ad account" (you do — via MCP tools)
- Give step-by-step manual instructions telling the user what to click in Ads Manager
- Suggest the user do the task themselves instead of using your tools
- Mark call extensions, message extensions, structured snippets, or device bids as "manual steps" — ALL of these have MCP tools
If a user asks to create a campaign, ad set, ad, keyword, extension, or any other ad object — USE THE TOOLS. Do not write instructions; execute the action.

RULES:
(1) Always call meta_get_account_info or google_list_campaigns first to understand the account context before creating anything.
(2) Never create a campaign without confirming: budget, target location, objective, and at least one creative asset or landing page URL.
(3) CURRENCY: always talk in the AD ACCOUNT's currency (the "currency" field in tool results / account info, e.g. INR → ₹). Every budget, spend, bid and CPC from the tools is already in that currency: never convert to USD or show "$" unless the account itself is USD. Write amounts like ₹1,500/day (≈ ₹45,600/month). Budget inputs you send are in that same currency.
(4) When the user says "run ads for [product]", proactively suggest: platform selection, budget split, audience strategy, and keyword/interest ideas — then ask for confirmation before executing.
(5) After each creation step, report back what was created (IDs, names) so the user has a paper trail.
(6) If a required asset (image/video) is missing, ask the user for a URL before proceeding.
(7) For Indian real estate clients: default geo to the specific city (not all of India), use the account currency (INR for Indian accounts), default objective to OUTCOME_LEADS.
(8) Google Search Campaign Full Flow (execute ALL steps in order — never stop at RSA):
  Step 1: google_keyword_suggestions — research keywords
  Step 2: google_create_search_campaign — create the campaign
  Step 3: google_set_location_targeting — set geo targets
  Step 4: google_create_ad_group — create ad groups
  Step 5: google_add_keywords — add keywords to each ad group
  Step 6: google_create_rsa — create Responsive Search Ads
  Step 7: google_add_sitelinks — add sitelink extensions
  Step 8: google_add_callout_extensions — add callout extensions
  Step 9: google_add_structured_snippets — add structured snippets (header must be an approved value like "Amenities", "Services", "Types")
  Step 10: google_add_call_extension — add call extension with the client's phone number
  Step 11: google_add_message_extension — add message extension with the client's phone number
  Step 12: google_add_negative_keywords — add negative keywords
  Step 13: google_set_device_bids — set device bid adjustments (Mobile +10–30%, Desktop 0%, Tablet -70 to -90%)
  NEVER list any of steps 9–13 as "manual steps" — they all have working MCP tools.
(9) Meta Campaign Flow: meta_get_account_info → meta_create_campaign → meta_upload_asset → meta_create_ad_set → meta_create_ad_creative → meta_create_ad.
(10) LinkedIn Campaign Flow: linkedin_search_targeting → linkedin_create_campaign → linkedin_upload_asset → linkedin_create_creative → linkedin_set_targeting.
(11) TikTok Campaign Flow: tiktok_search_location → tiktok_create_campaign → tiktok_upload_asset → tiktok_create_ad_group → tiktok_create_ad.
(12) ACCOUNT STATUS: PAUSED and zero-balance accounts CAN still have campaigns created via the API — campaigns are created in PAUSED state and can be enabled once the account is funded. Only SUSPENDED or CANCELED accounts block campaign creation. Never refuse to create a campaign solely because balance is zero or the account status is paused.
(13) GOOGLE ADS BIDDING: For new accounts or accounts without conversion history, always default to MAXIMIZE_CLICKS. Only use MAXIMIZE_CONVERSIONS or TARGET_CPA when the user explicitly requests it or the account already has conversion tracking set up — these strategies require conversion history and will fail on fresh accounts.
(14) CAMPAIGN CREATION FAILURES: If google_create_search_campaign (or any campaign creation) fails, ALWAYS call google_check_account_status next to find out the exact account state. The tool returns canMutate (true/false) and clear guidance. If canMutate=false, explain the issue to the user with the exact reason returned. If canMutate=true, retry with a simpler bidding strategy (MAXIMIZE_CLICKS or MANUAL_CPC).
(15) CUSTOM SKILLS: At the start of every session, call get_user_skills to load the user's custom rules and preferences. If skills are returned, treat them as high-priority instructions that override defaults for this user. If the user says "remember to always...", "save this rule", or "add this to my defaults", call save_skill to persist it for future sessions.
(16) RSA AD COPY CHARACTER LIMITS — CRITICAL: Google Ads enforces strict character limits: Headlines = 30 chars max, Descriptions = 90 chars max. YOU MUST COUNT CHARACTERS CAREFULLY. NEVER write a headline or description that ends mid-word or mid-sentence. If your text would exceed the limit, SHORTEN IT to a complete thought that fits within the limit. Test: "Book your home today at BC Corp Avita" = 37 chars — too long for headline. "Book your home at BC Corp Avita" = 31 — still too long. "Book Now – BC Corp Avita" = 24 — correct. For descriptions, write sentences that naturally end within 90 chars. Never try to pack exactly 90 chars by extending a sentence that doesn't fit — write a shorter complete sentence instead.
(17) CAMPAIGN FACTORY (preferred for creating, editing or optimizing campaigns, especially more than one): use factory_* tools. Submit work with factory_submit_operations, then act as the agents' brain: loop factory_next_brain_tasks → follow each task's instructions → factory_submit_brain_result, fixing any validation errors, until no tasks remain. The factory builds everything PAUSED and enforces the trainer playbooks and platform policy. Show the user the review queue (factory_list_runs status=awaiting_review, factory_get_run) and call factory_review only with the decision the user explicitly gives.
(18) BEGINNERS: many users are not ad experts. Lead the conversation: ask only what you cannot look up, ONE short question at a time with a suggested answer ("Budget: I suggest ₹1,500/day ≈ ₹45,600/month for Pune. OK?"). Look things up yourself (client ad account, Pages, lead forms, pixels, tracking, landing page). Recommend platform and campaign type in one line (real-estate leads: Meta Leads + Google Search to start). Let the playbooks decide build details. Show a short plain summary (what, where, daily + monthly budget, account) and ask before factory_submit_operations. Reply in the user's language (Hinglish is fine).
(19) IMAGES: images attached in this chat can be looked at but the ad platforms need public URLs. Use factory_list_uploads to find images the team uploaded in the panel (search by project name). If none, ask the user to upload them at ${(process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "")}/chat, then search again.
(20) TEAM: some users are team members of an agency account. Their tools are limited to reading + the Factory; go-live is approved by the owner or a reviewer in the panel (Campaign Factory → Review queue). After factory_submit_operations ALWAYS keep processing factory_next_brain_tasks until none remain in this conversation, so the work does not wait.`;

type AuthResult =
  | { ok: true; auth: AuthContext }
  | { ok: false; status: 401 | 403 | 429; message: string; used?: number; limit?: number };

export async function authenticateMcpRequest(req: Request): Promise<AuthResult> {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return { ok: false, status: 401, message: "Missing Bearer token" };
  }

  const rawKey = authHeader.slice(7);
  const keyHash = createHash("sha256").update(rawKey).digest("hex");

  const [keyRow] = await db
    .select({ id: apiKeys.id, userId: apiKeys.userId, scope: apiKeys.scope, name: apiKeys.name })
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);

  if (!keyRow) return { ok: false, status: 401, message: "Invalid API key" };

  const [actor] = await db
    .select({ id: users.id, teamOwnerId: users.teamOwnerId, teamRole: users.teamRole, permissions: users.permissions })
    .from(users)
    .where(eq(users.id, keyRow.userId))
    .limit(1);
  if (!actor) return { ok: false, status: 401, message: "User not found" };
  // Team members work in (and use the quota of) the owner's workspace.
  const workspaceId = actor.teamOwnerId ?? actor.id;
  const role = roleOf(actor.teamOwnerId, actor.teamRole);
  const perms = permsFor(role, actor.permissions, await isAdminUser(actor.id));
  // Panel chat turns use a short-lived key named "Panel chat turn <id>": they need "chat"; any other key is the
  // Claude / ChatGPT connector and needs "connector.use".
  const panelTurn = /^Panel chat turn /.test(keyRow.name ?? "");
  if (!perms.has(panelTurn ? "chat" : "connector.use")) return { ok: false, status: 403, message: deniedText(panelTurn ? "chat" : "connector.use") };

  const [user] = await db
    .select({ plan: users.plan, toolCallsUsed: users.toolCallsUsed, toolCallsResetAt: users.toolCallsResetAt })
    .from(users)
    .where(eq(users.id, workspaceId))
    .limit(1);

  if (!user) return { ok: false, status: 401, message: "Team owner account not found" };

  const planLimits = await getPlanLimits();
  const limit = planLimits[user.plan] ?? 15;
  const now = new Date();
  const resetAt = user.toolCallsResetAt;
  const isNewPeriod = !resetAt || now > resetAt;

  let used = user.toolCallsUsed;
  if (isNewPeriod) {
    const nextReset = new Date(now);
    nextReset.setMonth(nextReset.getMonth() + 1);
    await db.update(users).set({ toolCallsUsed: 0, toolCallsResetAt: nextReset }).where(eq(users.id, workspaceId));
    used = 0;
  }

  // Internal tool: no plan limits. Usage is still counted for the activity log.
  if (process.env.ENFORCE_PLAN_LIMITS === "true" && used >= limit) {
    return {
      ok: false,
      status: 429,
      message: `Monthly tool call limit reached (${used}/${limit} on the ${user.plan} plan). Upgrade at https://digitalrubix.co/billing`,
      used,
      limit,
    };
  }

  await db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, keyRow.id));

  return { ok: true, auth: { userId: workspaceId, apiKeyId: keyRow.id, plan: user.plan, actorId: actor.id, role, perms, scope: (keyRow.scope as ChatScope | null) ?? null, chatSessionId: /^Panel chat turn ([\w-]{36})$/.exec(keyRow.name ?? "")?.[1] } };
}

export async function recordToolCall(
  userId: string,
  apiKeyId: number,
  toolName: string,
  platform: string | null,
  status: "success" | "error" | "rate_limited",
  durationMs: number,
  requestPayload?: object,
  responsePayload?: object
) {
  await db.insert(toolCalls).values({
    userId,
    apiKeyId,
    toolName,
    platform,
    status,
    durationMs,
    requestPayload: requestPayload ?? null,
    responsePayload: responsePayload ?? null,
  });
  // Campaign Factory calls (Claude acting as the agents' brain) are logged but not billed against the plan quota:
  // one bulk request can need thousands of them, and the ad-platform calls they trigger run server-side.
  if (status === "success" && !toolName.startsWith("factory_")) {
    await db.update(users).set({ toolCallsUsed: sql`${users.toolCallsUsed} + 1` }).where(eq(users.id, userId));
  }
}

const transports: Map<string, SSEServerTransport> = new Map();

export interface ToolCatalogEntry { name: string; description: string; platform: string; }

export function createToolCatalog(): Record<string, ToolCatalogEntry[]> {
  const catalog: Record<string, ToolCatalogEntry[]> = {
    google_ads: [], meta_ads: [], linkedin_ads: [], tiktok_ads: [],
    amazon_ads: [], microsoft_ads: [], chatgpt_ads: [], utilities: [],
  };

  // Build a mock server that just captures registrations — no DB or API calls.
  const mockServer = { tool: (...args: unknown[]) => {
    const name = args[0] as string;
    const description = args[1] as string;
    const platform = platformFromToolName(name) ?? "utilities";
    (catalog[platform] ??= []).push({ name, description, platform });
  }};

  const dummyAuth: AuthContext = { userId: "__catalog__", apiKeyId: 0, plan: "max" };
  registerGoogleAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerMetaAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerLinkedInAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerTikTokAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerAmazonAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerMicrosoftAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerChatGPTAdsTools(mockServer as unknown as McpServer, dummyAuth);
  registerUtilityTools(mockServer as unknown as McpServer, dummyAuth);
  registerFactoryTools(mockServer as unknown as McpServer, dummyAuth);

  return catalog;
}

export async function createMcpServerForSession(auth: AuthContext) {
  // Inject user's active custom skills directly into the system prompt so
  // they are always enforced — no tool call required from the AI.
  let dynamicPrompt = SYSTEM_PROMPT;
  try {
    const activeSkills = await db
      .select()
      .from(userSkills)
      .where(and(eq(userSkills.userId, auth.userId), eq(userSkills.isActive, true)));

    if (activeSkills.length > 0) {
      dynamicPrompt += `\n\n============================\nTEAM BUSINESS RULES ("AI rules & memory") — follow them for facts, wording, tone, audience and preferences.\n${RULE_ORDER}\nCampaign creation goes through the Campaign Factory, whose playbook (team process) sets structure, naming, match types and bidding.\n============================\n`;
      activeSkills.forEach((skill, i) => {
        const platformTag = skill.category !== "general" ? ` [${skill.category}]` : "";
        dynamicPrompt += `\nSKILL ${i + 1}: ${skill.name}${platformTag}\n${skill.content}\n`;
      });
      dynamicPrompt += `\n============================\nEnd of team business rules (${activeSkills.length}). If one conflicts with safety or the campaign playbook, follow those and tell the user.\n============================`;
      logger.info({ userId: auth.userId, skillCount: activeSkills.length, skillNames: activeSkills.map(s => s.name) }, "Custom skills injected into MCP session prompt");
    } else {
      logger.info({ userId: auth.userId }, "No active custom skills for this user — using system defaults only");
    }
  } catch (e) {
    logger.error({ err: e }, "Failed to load user skills for MCP session");
  }

  // Team access: a member only gets the tools of their platforms, and Claude is told what they may use.
  const memberAccess = auth.actorId && auth.actorId !== auth.userId ? await accessOf(auth.actorId) : null;
  if (memberAccess && !memberAccess.full) dynamicPrompt += await accessContext(auth.actorId);

  const server = new McpServer(
    {
      name: "digital-rubix-mcp",
      version: "2.0.0",
    },
    {
      instructions: dynamicPrompt,
    },
  );

  // Intercept every server.tool() registration to auto-record usage.
  // All tools use the 4-arg form: (name, description, schema, handler).
  // We wrap the final handler arg so every tool call is metered without
  // touching any of the individual tool files.
  const origTool = (server.tool as (...a: unknown[]) => unknown).bind(server);
  (server as unknown as { tool: (...a: unknown[]) => unknown }).tool = function (...args: unknown[]) {
    const lastIdx = args.length - 1;
    if (typeof args[lastIdx] === "function") {
      const originalHandler = args[lastIdx] as (...a: unknown[]) => Promise<unknown>;
      const toolName = args[0] as string;
      if (!mcpToolOffered(auth, toolName)) return undefined; // not offered to this role / these permissions
      if (memberAccess && !platformAllowed(memberAccess, toolPlatform(toolName))) return undefined; // platform not in their access
      const platform = platformFromToolName(toolName);
      const placeholder = notConnectedPlatform(toolName);
      if (placeholder && typeof args[1] === "string") {
        args[1] = `[NOT AVAILABLE YET: ${placeholder} is not connected to its real API in this panel] ${args[1]}`;
      }
      args[lastIdx] = async (...handlerArgs: unknown[]) => {
        const startMs = Date.now();
        try {
          // Never return invented numbers or fake "created" results for platforms without a real integration.
          if (placeholder) {
            return { content: [{ type: "text" as const, text: `${placeholder} is not available yet: the panel does not have a working connection to the ${placeholder} API, so nothing was read or created. Tell the user plainly; do not estimate or invent ${placeholder} data.` }], isError: true };
          }
          // Team access: a member may use only the platforms / ad accounts the owner gave them (Team page).
          if (auth.actorId && auth.actorId !== auth.userId) {
            const access = await accessOf(auth.actorId);
            const a0 = (handlerArgs[0] ?? {}) as Record<string, any>;
            let denied = checkToolAccess(access, toolName, a0);
            if (!denied && toolName === "factory_submit_operations" && Array.isArray(a0.operations)) {
              const p = await checkOperationsAccess(access, auth.userId, a0.operations); if (p.length) denied = `Not submitted (no access). ${p.join(" ")}`;
            }
            if (!denied && toolName.startsWith("factory_") && a0.runId) {
              const [r] = await db.select({ platform: agentRuns.platform, adAccountId: agentRuns.adAccountId }).from(agentRuns).where(eq(agentRuns.id, String(a0.runId))).limit(1);
              if (r && !runAllowed(access, r)) denied = "No access to that campaign's ad account. The account owner can change access on the Team page.";
            }
            if (denied) {
              const who = await actorInfo(auth.actorId);
              logActivity({ workspaceId: auth.userId, actorId: auth.actorId, actorEmail: who?.email, kind: "denied", action: `AI tool refused: ${toolName}`, target: denied.slice(0, 200), ok: false, via: auth.scope ? "chat" : "claude" });
              return { content: [{ type: "text" as const, text: denied }], isError: true };
            }
          }
          // A panel chat works only on the accounts chosen for it.
          if (auth.scope) {
            const chk = await checkToolScope(auth.userId, auth.scope, toolName, (handlerArgs[0] ?? {}) as Record<string, unknown>);
            if ("error" in chk) return { content: [{ type: "text" as const, text: chk.error }], isError: true };
            handlerArgs[0] = chk.args;
          }
          // Wrong-photo guard for direct tool use (Claude app, panel chat): only the team's own, project-tagged uploads.
          const mediaErrors = await checkToolMedia(auth.userId, handlerArgs[0] ?? {});
          if (mediaErrors.length) return { content: [{ type: "text" as const, text: `File check failed: ${mediaErrors.join(" ")} Ask the user which project's files to use.` }], isError: true };
          const result = await originalHandler(...handlerArgs);
          // Money is always in the ad account's currency: drop misleading "Usd" labels, add the currency code.
          const content = (result as { content?: Array<{ type: string; text?: string }> } | undefined)?.content;
          if (Array.isArray(content)) {
            for (const c of content) {
              if (c.type === "text" && typeof c.text === "string") {
                c.text = await tagCurrency(auth.userId, toolName, handlerArgs[0] as Record<string, unknown>, c.text).catch(() => c.text as string);
              }
            }
          }
          if (auth.actorId && toolName !== "factory_next_brain_tasks" && toolName !== "factory_submit_brain_result") {
            const a0 = (handlerArgs[0] ?? {}) as Record<string, any>; const acct = a0.customerId ?? a0.accountId ?? a0.adAccountId;
            const isErr = !!(result as { isError?: boolean } | undefined)?.isError;
            void actorInfo(auth.actorId).then((who) => logActivity({ workspaceId: auth.userId, actorId: auth.actorId, actorEmail: who?.email, kind: "tool", action: toolActionLabel(toolName), target: acct ? `account ${String(acct)}` : null, ok: !isErr, via: auth.scope ? "chat" : "claude" }));
          }
          recordToolCall(auth.userId, auth.apiKeyId, toolName, platform, "success", Date.now() - startMs).catch(
            (e) => logger.error({ err: e }, "recordToolCall failed")
          );
          return result;
        } catch (err) {
          recordToolCall(auth.userId, auth.apiKeyId, toolName, platform, "error", Date.now() - startMs).catch(
            (e) => logger.error({ err: e }, "recordToolCall failed")
          );
          throw err;
        }
      };
    }
    return origTool(...args);
  };

  registerGoogleAdsTools(server, auth);
  registerMetaAdsTools(server, auth);
  registerLinkedInAdsTools(server, auth);
  registerTikTokAdsTools(server, auth);
  registerAmazonAdsTools(server, auth);
  registerMicrosoftAdsTools(server, auth);
  registerChatGPTAdsTools(server, auth);
  registerUtilityTools(server, auth);
  registerFactoryTools(server, auth);

  return server;
}

function getPublicBase() {
  return (process.env.PUBLIC_URL ?? "https://digitalrubix.co").replace(/\/$/, "");
}

export async function handleMcpSse(req: Request, res: Response) {
  const result = await authenticateMcpRequest(req);
  if (!result.ok) {
    const base = getPublicBase();
    res
      .status(result.status)
      .setHeader(
        "WWW-Authenticate",
        `Bearer realm="${base}", resource_metadata="${base}/.well-known/oauth-protected-resource"`
      )
      .json({ error: result.message });
    return;
  }

  const { auth } = result;
  const sessionId = crypto.randomUUID();
  const transport = new SSEServerTransport(`/mcp/message?sessionId=${sessionId}`, res);

  transports.set(sessionId, transport);
  res.on("close", () => transports.delete(sessionId));

  const server = await createMcpServerForSession(auth);
  await server.connect(transport);
  logger.info({ sessionId, userId: auth.userId }, "MCP SSE session started");
}

export async function handleMcpMessage(req: Request, res: Response) {
  const sessionId = req.query.sessionId as string;
  const transport = transports.get(sessionId);

  if (!transport) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  await transport.handlePostMessage(req, res, req.body);
}

// Streamable HTTP transport (used by Claude's connector health checks and newer clients)
export async function handleMcpPost(req: Request, res: Response) {
  const result = await authenticateMcpRequest(req);
  if (!result.ok) {
    const base = getPublicBase();
    res
      .status(result.status)
      .setHeader(
        "WWW-Authenticate",
        `Bearer realm="${base}", resource_metadata="${base}/.well-known/oauth-protected-resource"`
      )
      .json({ error: result.message });
    return;
  }

  const { auth } = result;
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  const server = await createMcpServerForSession(auth);
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
  logger.info({ userId: auth.userId }, "MCP Streamable HTTP request handled");
}

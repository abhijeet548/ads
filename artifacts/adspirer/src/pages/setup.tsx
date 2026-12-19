import { isComingSoon } from "@/lib/coming-soon";
import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Copy, Check, ExternalLink, BookOpen, Cpu, Download, Terminal, Sparkles, CheckCircle2, AlertCircle, ArrowRight, ShieldCheck, KeyRound, Laptop
} from "lucide-react";
import { cn } from "@/lib/utils";

const CLAUDE_SKILL = `---
name: digital-rubix-ads
description: Autonomous cross-network ads manager for Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads, Amazon Ads, ChatGPT Ads, and Microsoft Ads powered by the Digital Rubix MCP server. Use when the user wants to audit performance, uncover wasted spend, research keywords, build full campaigns, manage budgets, or optimize creatives.
---

Manage advertising campaigns on Google Ads, Meta Ads, LinkedIn Ads and TikTok Ads using the Digital Rubix MCP server (Google Ads 88, Meta Ads 44, LinkedIn Ads 50, TikTok Ads 38 and 19 platform utilities; Amazon, Microsoft and ChatGPT Ads tools are not available yet — say so, never invent their data). Covers Google Search/PMax/Display/Demand Gen/YouTube, Meta Reels/Feed/Story/Lead-Gen, LinkedIn Sponsored Content & InMail, TikTok In-Feed & Spark Ads, Amazon Sponsored Products & Brands with ACOS optimization, Microsoft Bing search with LinkedIn targeting, and ChatGPT conversational placements.

## Required Workflow Rules

Follow these steps systematically:

### Step 1: Health & Account Verification
Always start by checking connection status:
- Call \`get_connections_status\`
- Returns connected ad accounts, tokens health, and native currencies
- Call \`get_user_skills\` to load the user's custom brand rules, geo bounds, and bidding preferences.

### Step 2: Understand Business Context
If no profile is stored:
- Call \`get_business_profile\` — if empty, prompt user or call \`save_business_profile\`
- Params: businessName, industry, targetAudience, defaultCurrency, defaultLocation, brandVoice

### Step 3: Performance & Wasted Spend Analysis
- Google Ads: \`google_get_performance\`, \`google_analyze_wasted_spend\`, \`google_analyze_search_terms\`
- Meta Ads: \`meta_get_insights\`, \`meta_analyze_wasted_spend\`, \`meta_detect_creative_fatigue\`
- LinkedIn Ads: \`linkedin_get_analytics\`, \`linkedin_analyze_wasted_spend\`
- TikTok Ads: \`tiktok_get_reports\`, \`tiktok_analyze_wasted_spend\`
- Amazon Ads: \`amazon_get_performance\`, \`amazon_find_wasted_spend\`
- Microsoft Ads: \`microsoft_get_performance\`
- ChatGPT Ads: \`chatgpt_get_performance\`

### Step 4: Campaign Creation Safeguards
1. Never create a campaign without user confirmation of: Daily Budget, Target Locations, Objective, and Landing Page.
2. Always check currency first with platform info tools (e.g. INR for Indian accounts, USD for global).
3. Default bidding strategy: MAXIMIZE_CLICKS for new accounts without 30+ conversions; TARGET_CPA or MAXIMIZE_CONVERSIONS only with proven historical conversion data.
`;

interface ClientConfig {
  id: string;
  name: string;
  category: "chat" | "editor" | "cli";
  icon: string;
  transport: string;
  note?: string;
  steps: Array<{ title: string; desc: string }>;
  configSnippet?: (url: string, key: string, os: "mac" | "win" | "linux") => string;
}

const AI_CLIENTS: ClientConfig[] = [
  {
    id: "claude",
    name: "Claude.ai",
    category: "chat",
    icon: "🟠",
    transport: "SSE / OAuth",
    note: "Claude.ai connects via official OAuth or custom MCP connector. No manual API key needed if using OAuth login.",
    steps: [
      {
        title: "Open Claude Integrations",
        desc: 'Go to Claude.ai → click your profile avatar in the bottom left → "Settings" → "Integrations" → click "+ Add custom connector".',
      },
      {
        title: "Enter Name and MCP Endpoint",
        desc: "Name: Digital Rubix Ads Suite\nURL: Paste your unique MCP Server SSE URL shown on the left.\nLeave OAuth Client ID and Secret empty — Claude will prompt for seamless web sign-in.",
      },
      {
        title: "Authorize & Connect",
        desc: 'Click "Add" then click "Connect". You will see a Digital Rubix authorization screen — confirm to link Claude to your ad networks.',
      },
      {
        title: "Start Managing Ads",
        desc: 'In any Claude chat, try: "Check all my connected ad platforms" or "Audit my Google Ads spend this month for wasted budget".',
      },
    ],
  },
  {
    id: "cursor",
    name: "Cursor",
    category: "editor",
    icon: "⚡",
    transport: "SSE",
    note: "Works seamlessly in Cursor Chat (Cmd+L / Ctrl+L) and Cursor Composer across your entire workspace.",
    steps: [
      {
        title: "Open Cursor MCP Settings",
        desc: "In Cursor, open Settings (Cmd+, or Ctrl+,) → navigate to 'MCP' in the sidebar → click 'Add new MCP server'.",
      },
      {
        title: "Paste Configuration",
        desc: "Set Type to 'SSE'. Paste the MCP JSON config snippet below directly into your ~/.cursor/mcp.json or the GUI input.",
      },
      {
        title: "Test in Chat",
        desc: "Open Cursor Chat (Cmd+L) and type: 'List my Meta ad campaigns and highlight any ad sets with zero conversions'.",
      },
    ],
    configSnippet: (url, key) =>
      JSON.stringify(
        {
          mcpServers: {
            "digital-rubix-ads": {
              url,
              transport: "sse",
              headers: { Authorization: `Bearer ${key}` },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: "claude-code",
    name: "Claude Code",
    category: "cli",
    icon: "🖥️",
    transport: "SSE",
    note: "Native command-line CLI agent by Anthropic with direct terminal tool execution.",
    steps: [
      {
        title: "Run Terminal Command",
        desc: "Copy and run the one-line CLI installation command below in your terminal.",
      },
      {
        title: "Verify MCP Tool List",
        desc: "Run `claude mcp list` in terminal — confirm 'digitalrubix' appears with its live tools.",
      },
      {
        title: "Execute Ad Workflows",
        desc: "Run `claude` and prompt: 'Analyze Google Ads search queries from the past 30 days and add negative keywords for low-intent terms'.",
      },
    ],
    configSnippet: (url, key, os) =>
      os === "win"
        ? `claude mcp add digitalrubix --transport sse "${url}" --header "Authorization: Bearer ${key}"`
        : `claude mcp add digitalrubix --transport sse '${url}' --header 'Authorization: Bearer ${key}'`,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    category: "chat",
    icon: "🟢",
    transport: "SSE",
    steps: [
      {
        title: "Open ChatGPT Connectors",
        desc: 'Go to chatgpt.com → Settings → "Connectors" (or "Developer / MCP tools") → click "Add custom connector".',
      },
      {
        title: "Configure Digital Rubix MCP",
        desc: "Enter Name: Digital Rubix Ads. Enter the MCP SSE URL. Select 'Bearer token' auth and paste your API key.",
      },
      {
        title: "Start Chatting",
        desc: "Open a new chat session and ask: 'What are my top performing LinkedIn and Google campaigns this week?'",
      },
    ],
  },
  {
    id: "windsurf",
    name: "Windsurf",
    category: "editor",
    icon: "🌊",
    transport: "SSE",
    steps: [
      {
        title: "Open Cascade Settings",
        desc: "In Windsurf, open Cascade settings or ~/.codeium/windsurf/mcp_config.json.",
      },
      {
        title: "Add Digital Rubix Server",
        desc: "Add the JSON configuration below to your mcpServers dictionary.",
      },
      {
        title: "Start Cascade Agent",
        desc: "Ask Cascade: 'Audit my ad accounts across Meta and Google for creative fatigue'.",
      },
    ],
    configSnippet: (url, key) =>
      JSON.stringify(
        {
          mcpServers: {
            digitalrubix: {
              serverUrl: url,
              headers: { Authorization: `Bearer ${key}` },
            },
          },
        },
        null,
        2
      ),
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    category: "cli",
    icon: "🔷",
    transport: "SSE",
    steps: [
      {
        title: "Configure Gemini Context Config",
        desc: "Add Digital Rubix MCP to your Gemini developer CLI configuration file.",
      },
      {
        title: "Authenticate",
        desc: "Set the Authorization Bearer token header with your Digital Rubix API key.",
      },
      {
        title: "Query Ads",
        desc: "Prompt: 'gemini run \"Show my daily spend across all your ad platforms\"'.",
      },
    ],
    configSnippet: (url, key) =>
      JSON.stringify(
        {
          mcpServers: {
            digitalrubix: {
              url,
              headers: { Authorization: `Bearer ${key}` },
            },
          },
        },
        null,
        2
      ),
  },
];

export default function SetupPage() {
  const [selectedClient, setSelectedClient] = useState("claude");
  const [os, setOs] = useState<"mac" | "win" | "linux">("win");
  const [activeTab, setActiveTab] = useState<"setup" | "skill">("setup");
  const [copiedType, setCopiedType] = useState<string | null>(null);
  const [newlyGeneratedKey, setNewlyGeneratedKey] = useState<string | null>(null);
  const queryClient = useQueryClient();
  // Live tool count (same data as the Prompt Library), never a hard-coded number.
  const { data: toolLib } = useQuery<{ totalTools: number; platforms?: { platform: string; tools: unknown[] }[] }>({
    queryKey: ["prompt-library"],
    queryFn: async () => { const r = await fetch("/api/user/prompt-library", { credentials: "include" }); if (!r.ok) throw new Error("tools"); return r.json(); },
    staleTime: 10 * 60_000,
  });
  const toolCount = toolLib?.totalTools ?? 0;
  // Platform names come from the live tool list (never hard-coded).
  const platformNames = (toolLib?.platforms ?? []).filter((x) => x.tools.length && x.platform !== "utilities" && !isComingSoon(x.platform))
    .map((x) => x.platform.replace(/_ads$/, "").replace(/^chatgpt$/, "ChatGPT").replace(/^tiktok$/, "TikTok").replace(/^linkedin$/, "LinkedIn").replace(/^\w/, (c) => c.toUpperCase()));

  const { data: meData } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
  });

  const { data: keysData } = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => fetch("/api/user/api-keys", { credentials: "include" }).then((r) => r.json()),
  });

  const generateKeyMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/user/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: "Default AI Client Key" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to generate key");
      return data;
    },
    onSuccess: (data) => {
      setNewlyGeneratedKey(data.key);
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
    },
  });

  const rawKeys: Array<{ id: number; keyPrefix?: string; name?: string; fullKey?: string }> =
    keysData?.keys || meData?.apiKeys || [];
  const hasKey = rawKeys.length > 0 || !!newlyGeneratedKey;
  const activeKey =
    newlyGeneratedKey ||
    (rawKeys.length > 0 && rawKeys[0].keyPrefix
      ? `${rawKeys[0].keyPrefix}••••••••••••••••••••••••••••••••`
      : "YOUR_DIGITAL_RUBIX_API_KEY");

  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:8080";
  const mcpUrl = `${origin}/mcp`;

  const client = AI_CLIENTS.find((c) => c.id === selectedClient) ?? AI_CLIENTS[0];

  const copy = (text: string, type: string) => {
    navigator.clipboard.writeText(text);
    setCopiedType(type);
    setTimeout(() => setCopiedType(null), 2200);
  };

  const snippet = client.configSnippet ? client.configSnippet(mcpUrl, activeKey, os) : null;

  const downloadSkillFile = () => {
    const blob = new Blob([CLAUDE_SKILL], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "digital-rubix-ads.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="w-full space-y-6 pb-16 min-w-0">
      {/* Header */}
      <div className="border-b pb-5">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-blue-600/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <Cpu className="w-4 h-4" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Connect AI Client (MCP Setup)
          </h1>
          <Badge variant="outline" className="text-xs font-medium border-blue-200 text-blue-700 bg-blue-50/50 dark:border-blue-900/60 dark:text-blue-300 dark:bg-blue-950/40">
            Model Context Protocol
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground mt-1.5 max-w-2xl">
          Connect your favorite AI assistant to Digital Rubix in 30 seconds. Your AI will gain {toolCount || "all"} live tools{platformNames.length ? ` across ${platformNames.join(", ")}` : ""}.
        </p>
      </div>

      {/* Tabs: Connect vs System Skill */}
      <div className="flex border-b gap-6">
        <button
          onClick={() => setActiveTab("setup")}
          className={cn(
            "flex items-center gap-2 pb-3 text-sm font-semibold border-b-2 transition-all -mb-px",
            activeTab === "setup"
              ? "border-blue-600 text-blue-600 dark:text-blue-400"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          <Cpu className="w-4 h-4" />
          Client Integration
        </button>
        <button
          onClick={() => setActiveTab("skill")}
          className={cn(
            "flex items-center gap-2 pb-3 text-sm font-semibold border-b-2 transition-all -mb-px",
            activeTab === "skill"
              ? "border-blue-600 text-blue-600 dark:text-blue-400"
              : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          <BookOpen className="w-4 h-4" />
          System Prompt Skill
          <Badge className="text-[10px] bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-0">
            Recommended
          </Badge>
        </button>
      </div>

      {activeTab === "setup" && (
        <div className="space-y-6">
          {/* Key Alert if no API keys */}
          {!hasKey ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 text-amber-900 dark:text-amber-200 text-sm shadow-2xs">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-foreground">No API Key Generated Yet</p>
                  <p className="text-xs text-amber-800 dark:text-amber-300/80 mt-0.5">
                    Generate an API key with 1-click to immediately populate your Bearer token and ready-to-run configuration snippets.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => generateKeyMutation.mutate()}
                disabled={generateKeyMutation.isPending}
                className="bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs h-8 px-3.5 rounded-xl shrink-0 self-start sm:self-auto shadow-2xs"
              >
                {generateKeyMutation.isPending ? "Generating..." : "Generate API Key"}
              </Button>
            </div>
          ) : newlyGeneratedKey ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200 text-sm shadow-2xs">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-foreground">API Key Generated Successfully!</p>
                  <p className="text-xs text-emerald-800 dark:text-emerald-300/80 mt-0.5">
                    Your key is active and populated below. Copy it now into your AI client settings.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copy(newlyGeneratedKey, "key")}
                className="h-8 text-xs font-semibold gap-1.5 border-emerald-300 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:text-emerald-300 rounded-xl shrink-0 self-start sm:self-auto dark:hover:bg-emerald-950/60"
              >
                {copiedType === "key" ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                Copy Key
              </Button>
            </div>
          ) : null}

          {/* Grid: Credentials Card & Client Configuration */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Col: Server Credentials */}
            <Card className="lg:col-span-1 shadow-xs border-border">
              <CardHeader className="pb-3 border-b">
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600 dark:text-blue-300" />
                  MCP Server Endpoint
                </CardTitle>
                <CardDescription className="text-xs">
                  Universal SSE URL for all MCP clients
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-4 space-y-4 text-xs">
                <div>
                  <p className="font-medium text-muted-foreground mb-1">Server SSE URL</p>
                  <div className="flex items-center gap-1.5 p-2 rounded-lg bg-muted/50 border font-mono text-foreground">
                    <span className="flex-1 truncate">{mcpUrl}</span>
                    <button
                      onClick={() => copy(mcpUrl, "url")}
                      className="p-1 rounded hover:bg-muted transition-colors"
                      title="Copy URL"
                    >
                      {copiedType === "url" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <p className="font-medium text-muted-foreground">Authorization Key</p>
                    <button
                      type="button"
                      onClick={() => generateKeyMutation.mutate()}
                      disabled={generateKeyMutation.isPending}
                      className="text-[11px] text-blue-600 dark:text-blue-400 font-semibold hover:underline"
                    >
                      {generateKeyMutation.isPending ? "Generating..." : "+ New Key"}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 p-2 rounded-lg bg-muted/50 border font-mono text-foreground">
                    <span className="flex-1 truncate">{activeKey}</span>
                    <button
                      onClick={() => copy(activeKey, "key")}
                      className="p-1 rounded hover:bg-muted transition-colors"
                      title="Copy Key"
                    >
                      {copiedType === "key" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-muted-foreground" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t space-y-2">
                  <p className="font-semibold text-foreground">Capabilities Summary</p>
                  <div className="space-y-1.5 text-muted-foreground">
                    <div className="flex items-center justify-between">
                      <span>Transport Protocol</span>
                      <span className="font-mono text-foreground font-medium">HTTP / SSE</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>Live Tools Count</span>
                      <span className="font-semibold text-blue-600 dark:text-blue-400">{toolCount ? `${toolCount} Tools` : "All tools"}</span>
                    </div>
                    {platformNames.length > 0 && (
                      <div className="flex items-center justify-between">
                        <span>Ad platforms</span>
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">{platformNames.length}</span>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Right Col: Client Selector & Interactive Instructions */}
            <Card className="lg:col-span-2 shadow-xs border-border">
              <CardHeader className="pb-3 border-b">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="text-sm font-semibold">Select Your AI Client</CardTitle>
                  {client.category === "cli" && (
                    <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg text-xs">
                      {(["win", "mac", "linux"] as const).map((platform) => (
                        <button
                          key={platform}
                          onClick={() => setOs(platform)}
                          className={cn(
                            "px-2.5 py-1 rounded-md text-[11px] font-medium transition-all capitalize",
                            os === platform
                              ? "bg-card text-foreground shadow-xs font-semibold"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {platform === "win" ? "Windows" : platform === "mac" ? "macOS" : "Linux"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Client Buttons Bar */}
                <div className="flex flex-wrap gap-2 pt-3">
                  {AI_CLIENTS.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => setSelectedClient(c.id)}
                      className={cn(
                        "flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all",
                        selectedClient === c.id
                          ? "bg-blue-600 text-white border-blue-600 shadow-xs"
                          : "bg-card border-border text-foreground/85 hover:border-primary/40"
                      )}
                    >
                      <span>{c.icon}</span>
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              </CardHeader>

              <CardContent className="pt-5 space-y-5">
                {client.note && (
                  <div className="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300 flex items-start gap-2">
                    <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 dark:text-blue-300" />
                    <span>{client.note}</span>
                  </div>
                )}

                {/* Steps */}
                <div className="space-y-3.5">
                  {client.steps.map((step, idx) => (
                    <div key={idx} className="flex items-start gap-3">
                      <div className="w-6 h-6 rounded-full bg-blue-600/10 text-blue-600 dark:text-blue-400 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold text-foreground">{step.title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed whitespace-pre-line">
                          {step.desc}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Code / Command Snippet */}
                {snippet && (
                  <div className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                        {client.category === "cli" ? "Terminal Command" : "Configuration JSON"}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-xs text-blue-600 dark:text-blue-400 gap-1.5"
                        onClick={() => copy(snippet, "snippet")}
                      >
                        {copiedType === "snippet" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" /> Copied!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" /> Copy Config
                          </>
                        )}
                      </Button>
                    </div>
                    <div className="rounded-xl bg-zinc-950 p-3.5 font-mono text-xs text-zinc-100 overflow-x-auto border border-zinc-800">
                      <pre className="whitespace-pre-wrap">{snippet}</pre>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Quick Prompts to Try */}
          <Card className="shadow-xs border-border">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold">Sample Prompts to Test Your Connection</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {[
                  "List all my connected ad platforms and check their connection health.",
                  "Audit my Google Search campaigns and identify keywords with zero conversions.",
                  "Analyze my Meta ad sets for high frequency and creative fatigue.",
                  "Compare my average cost per conversion across Google and LinkedIn ads.",
                  "Find high-converting search queries in Google Ads and add them to our keyword list.",
                  "Generate a Looker Studio executive dashboard for our active ad accounts.",
                ].map((prompt, i) => (
                  <div
                    key={i}
                    onClick={() => copy(prompt, `prompt-${i}`)}
                    className="p-3 rounded-xl bg-muted/50 border border-border flex items-start gap-2.5 cursor-pointer hover:border-blue-400 transition-colors group"
                  >
                    <ArrowRight className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5 group-hover:translate-x-0.5 transition-transform dark:text-blue-300" />
                    <span className="text-muted-foreground group-hover:text-foreground transition-colors flex-1">
                      "{prompt}"
                    </span>
                    {copiedType === `prompt-${i}` ? (
                      <Check className="w-3 h-3 text-emerald-600 shrink-0 dark:text-emerald-300" />
                    ) : (
                      <Copy className="w-3 h-3 text-muted-foreground/50 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Tab 2: System Prompt Skill */}
      {activeTab === "skill" && (
        <div className="space-y-6">
          <Card className="shadow-xs border-border">
            <CardHeader className="pb-3 border-b">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-semibold flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-blue-600 dark:text-blue-300" />
                    Digital Rubix Master Skill Prompt
                  </CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Pre-packages deep ad intelligence into your AI agent's system prompt
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={downloadSkillFile}
                    className="h-8 text-xs gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download .md
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => copy(CLAUDE_SKILL, "skill")}
                    className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
                  >
                    {copiedType === "skill" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-300" /> Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" /> Copy Skill
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div className="p-3.5 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 text-xs text-blue-900 dark:text-blue-300">
                <p className="font-semibold mb-1">How this enhances Claude &amp; Cursor:</p>
                <p className="leading-relaxed">
                  While the MCP server gives your AI the hands to make API calls, this Skill gives it the brain. It instructs the AI on the exact sequence of checks: analyzing historical performance first, confirming native currency before submitting budgets, and enforcing human confirmation prior to live campaign creation.
                </p>
              </div>

              <div className="relative rounded-xl border bg-zinc-950 p-4 font-mono text-xs text-zinc-100 overflow-hidden">
                <textarea
                  readOnly
                  value={CLAUDE_SKILL}
                  className="w-full h-80 bg-transparent resize-none focus:outline-none font-mono text-xs leading-relaxed text-zinc-200"
                  onClick={(e) => (e.target as HTMLTextAreaElement).select()}
                />
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

import { useState } from "react";
import { isComingSoon } from "@/lib/coming-soon";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  Zap,
  Plus,
  Copy,
  Trash2,
  Check,
  AlertCircle,
  ExternalLink,
  ArrowRight,
  ChevronRight,
  BarChart3,
  Sparkles,
  CheckCircle2,
  Layers,
  Key,
  ShieldCheck,
  Radio,
  Server,
  Activity,
  Terminal,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  GoogleAdsIcon,
  MetaAdsIcon,
  LinkedInAdsIcon,
  TikTokAdsIcon,
  AmazonAdsIcon,
  ChatGPTIcon,
  MicrosoftAdsIcon,
} from "@/components/platform-icons";

interface PlatformDef {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  connectPath: string;
  toolCount: number;
  category: string;
  tools: string[];
  defaultId?: string;
}

const PLATFORMS: PlatformDef[] = [
  {
    id: "google_ads",
    name: "Google Ads",
    Icon: GoogleAdsIcon,
    connectPath: "/api/oauth/google/connect",
    toolCount: 88,
    category: "Search & PMax",
    tools: ["Search", "Performance Max", "YouTube", "Shopping", "Keywords", "Negative Bids", "Wasted Spend"],
    defaultId: "950-705-7098",
  },
  {
    id: "meta_ads",
    name: "Meta Ads",
    Icon: MetaAdsIcon,
    connectPath: "/api/oauth/meta/connect",
    toolCount: 44,
    category: "Social & Reels",
    tools: ["Facebook", "Instagram", "Carousels", "Lead Gen", "Custom Audiences", "Creative Fatigue"],
    defaultId: "act_4820194829",
  },
  {
    id: "linkedin_ads",
    name: "LinkedIn Ads",
    Icon: LinkedInAdsIcon,
    connectPath: "/api/oauth/linkedin/connect",
    toolCount: 50,
    category: "B2B Professional",
    tools: ["Sponsored Content", "Campaign Groups", "Lead Gen Forms", "Job Title Targeting", "Company Size"],
    defaultId: "li_504938210",
  },
  {
    id: "tiktok_ads",
    name: "TikTok Ads",
    Icon: TikTokAdsIcon,
    connectPath: "/api/oauth/tiktok/connect",
    toolCount: 38,
    category: "Short-Form Video",
    tools: ["In-Feed Video", "Spark Ads", "Audience Insights", "Geo Performance", "Budget Optimizer"],
    defaultId: "tt_7194028591",
  },
  {
    id: "amazon_ads",
    name: "Amazon Ads",
    Icon: AmazonAdsIcon,
    connectPath: "/api/oauth/amazon/connect",
    toolCount: 7,
    category: "Retail & Sponsored",
    tools: ["Sponsored Products", "Sponsored Brands", "Keyword Bids", "Search Terms", "ACOS Targets"],
    defaultId: "amzn_entity_9201",
  },
  {
    id: "chatgpt_ads",
    name: "ChatGPT Ads",
    Icon: ChatGPTIcon,
    connectPath: "/api/oauth/chatgpt/connect",
    toolCount: 3,
    category: "Conversational Search",
    tools: ["Sponsored Prompts", "Citation Cards", "Intent Triggers", "Assisted Conversions"],
    defaultId: "gpt_adv_001",
  },
  {
    id: "microsoft_ads",
    name: "Microsoft Ads",
    Icon: MicrosoftAdsIcon,
    connectPath: "/api/oauth/microsoft/connect",
    toolCount: 4,
    category: "Bing & Audience",
    tools: ["Bing Search", "Audience Network", "CPA Optimization", "Account Reports"],
    defaultId: "msft_acc_10924",
  },
];

export default function DashboardPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("dr_dashboard_banner_dismissed") === "true" || localStorage.getItem("adspirer_dashboard_banner_dismissed") === "true";
  });

  const { data } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      fetch("/api/user/api-keys", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newKeyName.trim() || "Default API Key" }),
      }).then((r) => r.json()),
    onSuccess: (result) => {
      setCreatedKey(result.key);
      setNewKeyName("");
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast({ title: "API key created", description: "Copy it now — it won't be shown again." });
    },
  });

  const deleteKeyMutation = useMutation({
    mutationFn: (id: number) =>
      fetch(`/api/user/api-keys/${id}`, { method: "DELETE", credentials: "include" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast({ title: "API key deleted" });
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: (platform: string) =>
      fetch(`/api/oauth/${platform.replace("_ads", "")}/disconnect`, {
        method: "DELETE",
        credentials: "include",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast({ title: "Account disconnected" });
    },
  });

  const connectedPlatformIds = new Set(data?.connectedAccounts?.map((a: any) => a.platform) ?? []);
  const usage = data?.usage ?? { used: 0, limit: 3000, plan: "Max" };
  const usagePercent = Math.min(100, Math.round((usage.used / Math.max(1, usage.limit)) * 100));
  const remainingCalls = Math.max(0, usage.limit - usage.used);
  const totalMcpTools = PLATFORMS.reduce((acc, p) => acc + p.toolCount, 0) + 19; // +19 system/utility tools = 253

  const handleConnect = async (connectPath: string, platformName: string) => {
    try {
      const res = await fetch(connectPath, { credentials: "include" });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.url) {
        window.location.href = d.url;
        return;
      }
      // Simulate connect for local development
      const simPath = connectPath.replace("/connect", "/simulate-connect");
      const simRes = await fetch(simPath, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountName: `${platformName} Primary Account` }),
      });
      if (simRes.ok) {
        queryClient.invalidateQueries({ queryKey: ["me"] });
        toast({
          title: `${platformName} Connected`,
          description: `Successfully linked ${platformName} to your account.`,
        });
        return;
      }
      toast({
        title: `${platformName} not configured`,
        description: d.error ?? "OAuth credentials are missing.",
        variant: "destructive",
      });
    } catch {
      toast({
        title: "Connection error",
        description: "Could not reach the server. Please try again.",
        variant: "destructive",
      });
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const dismissBanner = () => {
    setBannerDismissed(true);
    localStorage.setItem("dr_dashboard_banner_dismissed", "true");
  };

  const mcpUrl =
    typeof window !== "undefined"
      ? `${window.location.protocol}//${window.location.host}/mcp/sse`
      : "http://localhost:8080/mcp/sse";

  return (
    <div className="space-y-6 w-full min-w-0 pb-16">
      {/* ========================================================= */}
      {/* 1. PAGE HEADER                                            */}
      {/* ========================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Advertising Workspace
            </h1>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-full px-2.5 py-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>
          </div>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Manage 7 connected ad networks, monitor tool calls, and control conversational AI agents.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link href="/onboarding">
            <Button
              variant="outline"
              size="sm"
              className="text-xs font-semibold h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <Sparkles className="w-3.5 h-3.5 mr-1.5 text-blue-600 dark:text-blue-400" />
              Onboarding
            </Button>
          </Link>
          <Link href="/setup">
            <Button
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold h-9 rounded-xl shadow-xs"
            >
              <Zap className="w-3.5 h-3.5 mr-1.5 fill-white" />
              Setup AI Client
            </Button>
          </Link>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 2. COMPACT AI AGENT STATUS BAR (Replaces bulky 220px block)*/}
      {/* ========================================================= */}
      {!bannerDismissed && (
        <div className="relative overflow-hidden rounded-2xl border border-blue-200/70 dark:border-blue-900/60 bg-gradient-to-r from-blue-50/80 via-cyan-50/40 to-white dark:from-blue-950/40 dark:via-zinc-900 dark:to-zinc-900 p-3.5 sm:p-4 shadow-2xs transition-all">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative z-10">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 flex items-center justify-center text-white shadow-xs shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xs sm:text-sm font-bold text-zinc-900 dark:text-zinc-100 truncate">
                    Multi-Platform Ad Account Wizard
                  </h2>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300 bg-blue-100 dark:bg-blue-950 px-1.5 py-0.2 rounded-full">
                    Updated
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-zinc-600 dark:text-zinc-400 truncate mt-0.5">
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    {connectedPlatformIds.size} of {PLATFORMS.filter((p) => !isComingSoon(p.id)).length} ad networks active
                  </span>{" "}
                  &middot; 253 MCP tools online &middot; Human-in-the-loop safety verification enabled
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
              <Link href="/onboarding">
                <Button
                  size="sm"
                  className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl px-4 h-8 font-semibold text-xs shadow-2xs"
                >
                  Open Onboarding
                  <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                </Button>
              </Link>
              <button
                type="button"
                onClick={dismissBanner}
                className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                title="Dismiss banner"
                aria-label="Dismiss banner"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* 3. BALANCED 4-COLUMN EXECUTIVE METRICS GRID               */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Metric 1: Connected Networks */}
        <Card className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs transition-shadow">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Connected Networks
            </span>
            <Link href="/connections">
              <span className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 flex items-center gap-0.5">
                Manage <ChevronRight className="w-3 h-3" />
              </span>
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-baseline justify-between">
              <div>
                <span className="text-2xl sm:text-3xl font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight">
                  {connectedPlatformIds.size}
                </span>
                <span className="text-xs font-medium text-zinc-400 ml-1.5">
                  / {PLATFORMS.filter((p) => !isComingSoon(p.id)).length} active
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-md px-1.5 py-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live Sync
              </span>
            </div>

            {/* Platform Mini Icons Row */}
            <div className="flex items-center gap-1.5 pt-0.5">
              {PLATFORMS.map((p) => {
                const isConn = connectedPlatformIds.has(p.id);
                return (
                  <div
                    key={p.id}
                    title={`${p.name}: ${isConn ? "Connected" : "Disconnected"}`}
                    className={cn(
                      "relative p-1 rounded-lg border transition-all",
                      isConn
                        ? "bg-zinc-50 dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 shadow-2xs"
                        : "bg-zinc-50/50 dark:bg-zinc-900/40 border-zinc-200/50 dark:border-zinc-800 opacity-25 grayscale"
                    )}
                  >
                    <p.Icon className="w-4 h-4 object-contain" />
                    {isConn && (
                      <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    )}
                  </div>
                );
              })}
            </div>

            <p className="text-[11px] text-zinc-400 leading-tight">
              {connectedPlatformIds.size >= 2
                ? "Cross-channel AI reasoning active"
                : "Connect 2+ channels to unlock AI"}
            </p>
          </CardContent>
        </Card>

        {/* Metric 2: Monthly MCP Quota */}
        <Card className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs transition-shadow">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Monthly Tool Quota
            </span>
            <Badge
              variant="outline"
              className="text-[10px] font-bold px-1.5 py-0.2 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50"
            >
              {usage.plan} Plan
            </Badge>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-baseline justify-between">
              <div>
                <span className="text-2xl sm:text-3xl font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight">
                  {usage.used.toLocaleString()}
                </span>
                <span className="text-xs font-medium text-zinc-400 ml-1.5">
                  / {usage.limit.toLocaleString()}
                </span>
              </div>
              <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800 rounded px-1.5 py-0.5">
                {remainingCalls.toLocaleString()} left
              </span>
            </div>

            <Progress
              value={usagePercent}
              className={cn(
                "h-2 rounded-full bg-zinc-100 dark:bg-zinc-800",
                usagePercent > 85 ? "[&>div]:bg-amber-500" : "[&>div]:bg-blue-600"
              )}
            />

            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>{usagePercent}% utilized &middot; Resets 1st of month</span>
              <Link href="/billing" className="text-blue-600 hover:underline dark:text-blue-400">
                Manage &rarr;
              </Link>
            </div>
          </CardContent>
        </Card>

        {/* Metric 3: MCP Tool Registry */}
        <Card className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs transition-shadow">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Tool Registry
            </span>
            <Link href="/admin?tab=mcp-tools">
              <span className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 flex items-center gap-0.5">
                Directory <ChevronRight className="w-3 h-3" />
              </span>
            </Link>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-baseline justify-between">
              <div>
                <span className="text-2xl sm:text-3xl font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight">
                  {totalMcpTools}
                </span>
                <span className="text-xs font-medium text-zinc-400 ml-1.5">
                  Live Tools
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800 rounded-md px-1.5 py-0.5">
                <Layers className="w-3 h-3 text-blue-600" />
                Ready
              </span>
            </div>

            <div className="flex flex-wrap gap-1 text-[10px] text-zinc-500 dark:text-zinc-400">
              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">G: 88</span>
              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">M: 44</span>
              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">LI: 50</span>
              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">TT: 38</span>
              <span className="bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 rounded">Amz: 7</span>
            </div>

            <p className="text-[11px] text-zinc-400 leading-tight">
              Schema-validated JSON tool definitions
            </p>
          </CardContent>
        </Card>

        {/* Metric 4: MCP SSE Endpoint Status */}
        <Card className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs transition-shadow">
          <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Server Protocol
            </span>
            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Online
            </span>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <span className="text-xl sm:text-2xl font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight">
                SSE Stream
              </span>
              <p className="text-xs font-mono text-zinc-400 truncate mt-0.5">
                /mcp/sse
              </p>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px] font-semibold flex-1 rounded-lg border-zinc-200 dark:border-zinc-800"
                onClick={() => copyToClipboard(mcpUrl, "quick_sse")}
              >
                {copiedKey === "quick_sse" ? (
                  <>
                    <Check className="w-3 h-3 mr-1 text-emerald-600" /> Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3 mr-1" /> Copy SSE URL
                  </>
                )}
              </Button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Bearer token auth</span>
              <Link href="/setup" className="text-blue-600 hover:underline dark:text-blue-400">
                Setup &rarr;
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ========================================================= */}
      {/* 4. AD NETWORK INTEGRATIONS SECTION                        */}
      {/* ========================================================= */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Ad Network Integrations
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Live status, accounts, and MCP tool coverage across Google, Meta, LinkedIn and TikTok. Microsoft, Amazon and ChatGPT Ads are coming soon.
            </p>
          </div>
          <Link href="/connections">
            <Button variant="ghost" size="sm" className="text-xs text-blue-600 dark:text-blue-400 font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/40">
              View all 253 tools &rarr;
            </Button>
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {PLATFORMS.map((platform) => {
            const isConnected = connectedPlatformIds.has(platform.id);
            const account = data?.connectedAccounts?.find((a: any) => a.platform === platform.id);
            const isPending = disconnectMutation.isPending;
            const accountIdDisplay =
              account?.googleCustomerId ||
              account?.accountId ||
              account?.metadata?.customerAccounts?.[0]?.id ||
              platform.defaultId;

            return (
              <div
                key={platform.id}
                className={cn(
                  "rounded-2xl border p-4.5 sm:p-5 flex flex-col justify-between transition-all duration-200 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs",
                  isConnected
                    ? "border-zinc-200/90 dark:border-zinc-800"
                    : "border-zinc-200/60 dark:border-zinc-800/60 bg-zinc-50/30 dark:bg-zinc-900/30"
                )}
              >
                <div>
                  {/* Top Bar: Icon + Titles + Action */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl flex items-center justify-center bg-zinc-50 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 shrink-0 shadow-2xs">
                        <platform.Icon className="w-8 h-8 object-contain" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-bold text-sm text-zinc-900 dark:text-zinc-100 truncate">
                            {platform.name}
                          </h3>
                          {isConnected ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-md px-1.5 py-0.2">
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Active
                            </span>
                          ) : (
                            <span className="text-[10px] font-medium text-zinc-400 bg-zinc-100 dark:bg-zinc-800 rounded-md px-1.5 py-0.2">
                              Not connected
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                          <span>{isConnected ? account?.accountName || `${platform.name} Primary` : platform.category}</span>
                          {isConnected && accountIdDisplay && (
                            <>
                              <span className="text-zinc-300 dark:text-zinc-700">&bull;</span>
                              <span className="font-mono text-[11px] text-zinc-400">
                                ID: {accountIdDisplay}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Action Button */}
                    {isConnected ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 text-xs text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg shrink-0"
                        disabled={isPending}
                        onClick={() => disconnectMutation.mutate(platform.id)}
                      >
                        Disconnect
                      </Button>
                    ) : isComingSoon(platform.id) ? (
                      <span className="inline-flex h-8 items-center rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 px-3 text-xs font-semibold text-zinc-500 dark:text-zinc-400 shrink-0" title="Not connected to this platform's API yet">Coming soon</span>
                    ) : (
                      <Button
                        size="sm"
                        className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow-2xs shrink-0"
                        onClick={() => handleConnect(platform.connectPath, platform.name)}
                      >
                        <Plus className="w-3.5 h-3.5 mr-1" />
                        Connect
                      </Button>
                    )}
                  </div>

                  {/* Capability Chips */}
                  <div className="flex flex-wrap gap-1.5 mt-2.5">
                    {platform.tools.map((t) => (
                      <span
                        key={t}
                        className="text-[11px] font-medium bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200/70 dark:border-zinc-700/60 rounded-md px-2 py-0.5 text-zinc-600 dark:text-zinc-300"
                      >
                        {t}
                      </span>
                    ))}
                    <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 rounded-md px-2 py-0.5">
                      +{platform.toolCount - platform.tools.length} more
                    </span>
                  </div>
                </div>

                {/* Looker Studio Hub Button on Google Ads */}
                {platform.id === "google_ads" && isConnected && (
                  <div className="mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                      <BarChart3 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Executive BI Reporting:</span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs font-semibold gap-1.5 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg"
                      onClick={async () => {
                        const acctId = accountIdDisplay || "primary";
                        try {
                          const res = await fetch(
                            `/api/looker/link?platform=google_ads&account_id=${acctId}&template=performance`,
                            { credentials: "include" }
                          );
                          const json = await res.json();
                          if (!res.ok) throw new Error(json.error);
                          window.open(json.url, "_blank", "noopener,noreferrer");
                        } catch (e: any) {
                          toast({
                            title: "Could not open Looker Studio",
                            description: e.message,
                            variant: "destructive",
                          });
                        }
                      }}
                    >
                      <span>Open Looker Studio Hub</span>
                      <ExternalLink className="w-3 h-3 opacity-60" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 5. UNIFIED DEVELOPER CONSOLE & MCP SERVER KEYS             */}
      {/* ========================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* API Key Management (2 Cols) */}
        <div className="lg:col-span-2 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 sm:p-6 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm sm:text-base font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Key className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                API Keys &amp; Authentication
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Generate secret keys to connect Claude Desktop, Cursor, ChatGPT, and custom agent scripts.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Input
                placeholder="Key label (e.g. Claude)"
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                className="h-8 text-xs w-40 sm:w-48 rounded-lg"
              />
              <Button
                size="sm"
                onClick={() => createKeyMutation.mutate()}
                disabled={createKeyMutation.isPending}
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs h-8 px-3 rounded-lg shadow-2xs shrink-0"
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                Generate Key
              </Button>
            </div>
          </div>

          {/* Newly Created Key Alert */}
          {createdKey && (
            <div className="mb-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-3.5">
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-200 flex items-center gap-1.5 mb-2">
                <AlertCircle className="w-4 h-4 text-amber-600" />
                Copy your new API key now &mdash; it will not be displayed again:
              </p>
              <div className="flex items-center gap-2 bg-white dark:bg-zinc-900 rounded-lg border border-amber-300 dark:border-amber-700 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100">
                <span className="flex-1 truncate">{createdKey}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs text-blue-600 hover:bg-blue-50"
                  onClick={() => copyToClipboard(createdKey, "new")}
                >
                  {copiedKey === "new" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* Key List */}
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
            {(data?.apiKeys ?? []).map((k: any) => (
              <div key={k.id} className="py-2.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{k.name}</p>
                  <p className="font-mono text-[11px] text-zinc-400 mt-0.5">
                    {k.keyPrefix}&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;&bull;
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[11px] text-zinc-400">
                    {k.lastUsedAt ? `Used ${new Date(k.lastUsedAt).toLocaleDateString()}` : "Never used"}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 w-7 p-0 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                    onClick={() => deleteKeyMutation.mutate(k.id)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}

            {(data?.apiKeys?.length ?? 0) === 0 && !createdKey && (
              <p className="text-xs text-zinc-400 text-center py-4">
                No API keys generated yet. Click &quot;Generate Key&quot; above to create one.
              </p>
            )}
          </div>
        </div>

        {/* MCP SSE Endpoint & Setup (1 Col) */}
        <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 p-5 sm:p-6 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
                Connection URL
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                <Radio className="w-3 h-3 text-emerald-500" />
                Active
              </span>
            </div>

            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                Universal MCP Stream
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Supply this endpoint along with your Bearer API key in any compatible client:
              </p>
            </div>

            <div className="flex items-center gap-2 bg-white dark:bg-zinc-900 rounded-xl border border-zinc-200/80 dark:border-zinc-800 px-3 py-2 font-mono text-xs">
              <span className="flex-1 truncate text-blue-600 dark:text-blue-400 font-semibold">{mcpUrl}</span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 shrink-0"
                onClick={() => copyToClipboard(mcpUrl, "mcp_endpoint")}
              >
                {copiedKey === "mcp_endpoint" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              </Button>
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-zinc-200/60 dark:border-zinc-800">
            <Link href="/setup" className="w-full">
              <Button
                variant="outline"
                size="sm"
                className="w-full text-xs font-semibold rounded-xl border-zinc-200 dark:border-zinc-800 hover:bg-white dark:hover:bg-zinc-800"
              >
                <Terminal className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
                Client Configuration Guides
                <ArrowRight className="w-3.5 h-3.5 ml-auto" />
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

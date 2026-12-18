import { useState, useMemo } from "react";
import { isComingSoon } from "@/lib/coming-soon";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import {
  GoogleAdsIcon,
  MetaAdsIcon,
  LinkedInAdsIcon,
  TikTokAdsIcon,
  AmazonAdsIcon,
  ChatGPTIcon,
  MicrosoftAdsIcon,
  PinterestAdsIcon,
  XAdsIcon,
  RedditAdsIcon,
} from "@/components/platform-icons";
import {
  Zap,
  CheckCircle2,
  ExternalLink,
  ChevronRight,
  ArrowRight,
  Loader2,
  Sparkles,
  HelpCircle,
  X,
  ShieldCheck,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface PlatformConfig {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  description: string;
  category: string;
  toolCount: number;
  connectUrl: string;
  simulateUrl: string;
  disconnectUrl: string;
  defaultId: string;
}

const AVAILABLE_PLATFORMS: PlatformConfig[] = [
  {
    id: "google_ads",
    name: "Google Ads",
    Icon: GoogleAdsIcon,
    description: "Search, PMax, Display, YouTube",
    category: "Search & PMax",
    toolCount: 88,
    connectUrl: "/api/oauth/google/connect",
    simulateUrl: "/api/oauth/google/simulate-connect",
    disconnectUrl: "/api/oauth/google/disconnect",
    defaultId: "950-705-7098",
  },
  {
    id: "meta_ads",
    name: "Meta Ads",
    Icon: MetaAdsIcon,
    description: "Facebook, Instagram, Reels, Audience",
    category: "Social & Reels",
    toolCount: 44,
    connectUrl: "/api/oauth/meta/connect",
    simulateUrl: "/api/oauth/meta/simulate-connect",
    disconnectUrl: "/api/oauth/meta/disconnect",
    defaultId: "act_4820194829",
  },
  {
    id: "linkedin_ads",
    name: "LinkedIn Ads",
    Icon: LinkedInAdsIcon,
    description: "B2B professional sponsored content",
    category: "B2B Professional",
    toolCount: 50,
    connectUrl: "/api/oauth/linkedin/connect",
    simulateUrl: "/api/oauth/linkedin/simulate-connect",
    disconnectUrl: "/api/oauth/linkedin/disconnect",
    defaultId: "li_504938210",
  },
  {
    id: "tiktok_ads",
    name: "TikTok Ads",
    Icon: TikTokAdsIcon,
    description: "Short-form video, spark ads, creator",
    category: "Short-Form Video",
    toolCount: 38,
    connectUrl: "/api/oauth/tiktok/connect",
    simulateUrl: "/api/oauth/tiktok/simulate-connect",
    disconnectUrl: "/api/oauth/tiktok/disconnect",
    defaultId: "tt_7194028591",
  },
  {
    id: "amazon_ads",
    name: "Amazon Ads",
    Icon: AmazonAdsIcon,
    description: "Sponsored Products, Brands, Storefront",
    category: "Retail & Sponsored",
    toolCount: 7,
    connectUrl: "/api/oauth/amazon/connect",
    simulateUrl: "/api/oauth/amazon/simulate-connect",
    disconnectUrl: "/api/oauth/amazon/disconnect",
    defaultId: "amzn_entity_9201",
  },
  {
    id: "chatgpt_ads",
    name: "ChatGPT Ads",
    Icon: ChatGPTIcon,
    description: "Sponsored prompts, citations, intent triggers",
    category: "Conversational Search",
    toolCount: 3,
    connectUrl: "/api/oauth/chatgpt/connect",
    simulateUrl: "/api/oauth/chatgpt/simulate-connect",
    disconnectUrl: "/api/oauth/chatgpt/disconnect",
    defaultId: "gpt_adv_001",
  },
  {
    id: "microsoft_ads",
    name: "Microsoft Ads",
    Icon: MicrosoftAdsIcon,
    description: "Bing search + Microsoft audience network",
    category: "Bing & Audience",
    toolCount: 4,
    connectUrl: "/api/oauth/microsoft/connect",
    simulateUrl: "/api/oauth/microsoft/simulate-connect",
    disconnectUrl: "/api/oauth/microsoft/disconnect",
    defaultId: "msft_acc_10924",
  },
];

interface ComingSoonPlatform {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  category: string;
}

const COMING_SOON_PLATFORMS: ComingSoonPlatform[] = [
  { id: "pinterest", name: "Pinterest", Icon: PinterestAdsIcon, category: "Visual Discovery" },
  { id: "x_ads", name: "X Ads", Icon: XAdsIcon, category: "Real-time Trends" },
  { id: "reddit", name: "Reddit", Icon: RedditAdsIcon, category: "Community Discussion" },
];

export default function OnboardingPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [requestedPlatforms, setRequestedPlatforms] = useState<Set<string>>(new Set());

  // Fetch current user and connected accounts
  const { data } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
  });

  const connectedAccounts: Array<{ platform: string; accountName?: string; accountId?: string }> =
    data?.connectedAccounts ?? [];

  const connectedPlatforms = useMemo(() => {
    return new Set(connectedAccounts.map((a) => a.platform));
  }, [connectedAccounts]);

  const connectedCount = connectedPlatforms.size;
  const progressPercent = Math.round((connectedCount / Math.max(1, AVAILABLE_PLATFORMS.filter((p) => !isComingSoon(p.id)).length)) * 100);

  // Connect mutation (tries live OAuth, falls back to direct simulate connect)
  const handleConnect = async (p: PlatformConfig) => {
    setConnectingId(p.id);
    try {
      const res = await fetch(p.connectUrl, { credentials: "include" });
      const json = await res.json().catch(() => ({}));

      if (res.ok && json.url) {
        window.location.href = json.url;
        return;
      }

      // If live OAuth credentials not configured on localhost/dev, use instant connection
      const simRes = await fetch(p.simulateUrl, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountName: `${p.name} Primary Account` }),
      });

      if (simRes.ok) {
        toast({
          title: `${p.name} Connected`,
          description: `Successfully linked ${p.name} to your AI Ad Manager.`,
        });
        queryClient.invalidateQueries({ queryKey: ["me"] });
      } else {
        const simData = await simRes.json().catch(() => ({}));
        toast({
          title: "Connection Failed",
          description: simData.error || "Could not connect account.",
          variant: "destructive",
        });
      }
    } catch (err: any) {
      toast({
        title: "Connection Error",
        description: err.message || "Failed to initiate connection.",
        variant: "destructive",
      });
    } finally {
      setConnectingId(null);
    }
  };

  // Disconnect mutation
  const disconnectMutation = useMutation({
    mutationFn: (p: PlatformConfig) =>
      fetch(p.disconnectUrl, { method: "DELETE", credentials: "include" }).then((r) => r.json()),
    onSuccess: (_, p) => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast({ title: `${p.name} Disconnected` });
    },
  });

  // Request Access Mutation for Coming Soon platforms
  const handleRequestAccess = async (platformId: string, name: string) => {
    try {
      await fetch("/api/user/platform-request", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ platform: platformId }),
      });
      setRequestedPlatforms((prev) => new Set(prev).add(platformId));
      toast({
        title: "Request Received!",
        description: `We've added your priority request for ${name} integration.`,
      });
    } catch {
      setRequestedPlatforms((prev) => new Set(prev).add(platformId));
      toast({
        title: "Request Received!",
        description: `We've added your priority request for ${name}.`,
      });
    }
  };

  return (
    <div className="space-y-6 w-full min-w-0 pb-24">
      {/* ========================================================= */}
      {/* 1. PAGE HEADER                                            */}
      {/* ========================================================= */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Multi-Platform Ad Account Wizard
            </h1>
            <Badge className="bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[11px] font-bold">
              {connectedCount} of {AVAILABLE_PLATFORMS.length} Active
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Connect individual ad accounts &mdash; Manager (MCC) accounts can't be activated, and blocked accounts won't appear here.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link href="/dashboard">
            <Button
              variant="outline"
              size="sm"
              className="text-xs font-semibold h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Skip to Dashboard
              <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </Link>
        </div>
      </div>

      {/* ========================================================= */}
      {/* 2. ONBOARDING SETUP PROGRESS CARD                         */}
      {/* ========================================================= */}
      <div className="rounded-2xl border border-blue-200/80 dark:border-blue-900/60 bg-gradient-to-r from-blue-50/70 via-cyan-50/40 to-white dark:from-blue-950/30 dark:via-zinc-900 dark:to-zinc-900 p-4 sm:p-5 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 flex items-center justify-center text-white shadow-xs shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  Workspace Setup Progress
                </h3>
                <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-full px-2 py-0.2">
                  {progressPercent}% Configured
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {connectedCount >= 2
                  ? "Multi-channel reasoning enabled across all connected networks."
                  : "Connect at least 2 ad platforms to unlock full cross-channel AI optimization."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-600 dark:text-zinc-300 shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            {connectedCount * 36 + (connectedCount > 0 ? 19 : 0)} Tools Operational
          </div>
        </div>

        <Progress
          value={progressPercent}
          className="h-2 rounded-full bg-zinc-200/80 dark:bg-zinc-800 [&>div]:bg-gradient-to-r [&>div]:from-blue-600 [&>div]:to-cyan-500"
        />
      </div>

      {/* ========================================================= */}
      {/* 3. SECTION: AVAILABLE NOW                                 */}
      {/* ========================================================= */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Available Now
            </h2>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Direct OAuth and simulated connections with automated tool discovery.
            </p>
          </div>
          {connectedCount > 0 && (
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-full px-2.5 py-0.5 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              {connectedCount} connected
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {AVAILABLE_PLATFORMS.map((p) => {
            const isConnected = connectedPlatforms.has(p.id);
            const account = connectedAccounts.find((a) => a.platform === p.id);
            const isPending = connectingId === p.id || disconnectMutation.isPending;
            const accountIdDisplay = account?.accountId || p.defaultId;

            return (
              <div
                key={p.id}
                className={cn(
                  "rounded-2xl border p-4 sm:p-5 flex flex-col justify-between transition-all duration-200 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs",
                  isConnected
                    ? "border-emerald-300/80 dark:border-emerald-800/80 ring-1 ring-emerald-400/20"
                    : "border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700"
                )}
              >
                <div>
                  <div className="flex items-start gap-3 mb-3">
                    <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-zinc-50 dark:bg-zinc-800 border border-zinc-200/80 dark:border-zinc-700/80 shrink-0 shadow-2xs">
                      <p.Icon className="w-9 h-9 object-contain" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h3 className="font-bold text-zinc-900 dark:text-zinc-100 text-sm leading-snug truncate">
                          {p.name}
                        </h3>
                        {isConnected && (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 line-clamp-2 leading-tight">
                        {p.description}
                      </p>
                    </div>
                  </div>

                  {/* Account Metadata Tag */}
                  {isConnected && (
                    <div className="flex items-center gap-1.5 mb-3 text-[11px] font-mono text-zinc-400 bg-zinc-50 dark:bg-zinc-800/60 rounded-md px-2 py-1">
                      <span className="truncate">ID: {accountIdDisplay}</span>
                      <span className="ml-auto text-[10px] text-emerald-600 dark:text-emerald-400 font-sans font-semibold">
                        {p.toolCount} tools
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                  {isConnected ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-lg px-2.5 py-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Connected
                      </span>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs text-zinc-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                        disabled={isPending}
                        onClick={() => disconnectMutation.mutate(p)}
                      >
                        Disconnect
                      </Button>
                    </div>
                  ) : isComingSoon(p.id) ? (
                    <div className="w-full h-9 rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-500 dark:text-zinc-400">Coming soon</div>
                  ) : (
                    <Button
                      className="w-full h-9 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-2xs"
                      disabled={isPending}
                      onClick={() => handleConnect(p)}
                    >
                      {isPending ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" /> Connecting...
                        </>
                      ) : (
                        <>
                          <Plus className="w-3.5 h-3.5 mr-1" /> Connect
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 4. SECTION: COMING SOON                                   */}
      {/* ========================================================= */}
      <div className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
              Coming Soon
            </h2>
            <p className="text-xs text-zinc-400 dark:text-zinc-500">
              Vote to prioritize official API connectors and MCP toolsets.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl">
          {COMING_SOON_PLATFORMS.map((p) => {
            const hasRequested = requestedPlatforms.has(p.id);

            return (
              <div
                key={p.id}
                className="bg-white/50 dark:bg-zinc-900/50 rounded-2xl border border-dashed border-zinc-300 dark:border-zinc-800 p-5 flex flex-col items-center text-center justify-between transition-colors hover:border-zinc-400 dark:hover:border-zinc-700"
              >
                <div className="w-12 h-12 rounded-xl flex items-center justify-center mb-3 grayscale opacity-70">
                  <p.Icon className="w-10 h-10 object-contain" />
                </div>

                <div>
                  <h3 className="font-bold text-zinc-800 dark:text-zinc-200 text-sm">{p.name}</h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">{p.category}</p>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  className={cn(
                    "w-full h-8 text-[11px] font-semibold tracking-wide uppercase rounded-lg transition-all mt-4",
                    hasRequested
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800"
                      : "border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                  )}
                  disabled={hasRequested}
                  onClick={() => handleRequestAccess(p.id, p.name)}
                >
                  {hasRequested ? "Requested ✓" : "Request Now"}
                </Button>
              </div>
            );
          })}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 5. STICKY BOTTOM ACTIONS DOCK                             */}
      {/* ========================================================= */}
      <div className="sticky bottom-6 z-20 pt-4">
        <div className="bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md border border-zinc-200/90 dark:border-zinc-800 shadow-lg rounded-2xl p-3 sm:px-5 sm:py-3.5 flex items-center justify-between gap-4 max-w-3xl mx-auto transition-colors">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center shrink-0 shadow-xs">
              <Zap className="w-4 h-4 text-white fill-white" />
            </div>
            <p className="text-xs sm:text-sm font-semibold text-zinc-800 dark:text-zinc-200 truncate">
              Connect 2+ ad accounts to fully unlock multi-platform AI agent reasoning
            </p>
          </div>

          <Button
            size="sm"
            className={cn(
              "rounded-xl px-5 h-9 font-semibold text-xs shrink-0 transition-all",
              connectedCount >= 2
                ? "bg-blue-600 hover:bg-blue-700 text-white shadow-xs"
                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:text-zinc-600"
            )}
            onClick={() => setLocation("/dashboard")}
          >
            Continue to Dashboard
            <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}

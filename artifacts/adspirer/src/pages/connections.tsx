import { useState, useMemo, useEffect } from "react";
import { isComingSoon } from "@/lib/coming-soon";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Plus, CheckCircle2, Link2, RefreshCw, Star, ChevronDown, ChevronUp,
  Building2, Search, X, Sparkles, Wrench, MessageSquare, BarChart3, ExternalLink,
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
  PinterestAdsIcon,
  XAdsIcon,
  RedditAdsIcon,
} from "@/components/platform-icons";

type Platform = {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  color: string;
  badgeColor: string;
  connectPath: string;
  disconnectPath: string;
  description: string;
};

const PLATFORMS: Platform[] = [
  {
    id: "google_ads",
    name: "Google Ads",
    Icon: GoogleAdsIcon,
    color: "bg-yellow-500/10 border-yellow-500/20",
    badgeColor: "bg-yellow-100 text-yellow-700 dark:bg-yellow-950/40 dark:text-yellow-300",
    connectPath: "/api/oauth/google/connect",
    disconnectPath: "/api/oauth/google/disconnect",
    description: "Search, Display, Performance Max, Demand Gen, and YouTube advertising.",
  },
  {
    id: "meta_ads",
    name: "Meta Ads",
    Icon: MetaAdsIcon,
    color: "bg-blue-500/10 border-blue-500/20",
    badgeColor: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
    connectPath: "/api/oauth/meta/connect",
    disconnectPath: "/api/oauth/meta/disconnect",
    description: "Facebook, Instagram, Audience Network, and Messenger advertising.",
  },
  {
    id: "linkedin_ads",
    name: "LinkedIn Ads",
    Icon: LinkedInAdsIcon,
    color: "bg-sky-500/10 border-sky-500/20",
    badgeColor: "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
    connectPath: "/api/oauth/linkedin/connect",
    disconnectPath: "/api/oauth/linkedin/disconnect",
    description: "B2B campaigns with professional audience targeting on LinkedIn.",
  },
  {
    id: "tiktok_ads",
    name: "TikTok Ads",
    Icon: TikTokAdsIcon,
    color: "bg-pink-500/10 border-pink-500/20",
    badgeColor: "bg-pink-100 text-pink-700 dark:bg-pink-950/40 dark:text-pink-300",
    connectPath: "/api/oauth/tiktok/connect",
    disconnectPath: "/api/oauth/tiktok/disconnect",
    description: "Short-form video advertising on TikTok with audience insights.",
  },
  {
    id: "amazon_ads",
    name: "Amazon Ads",
    Icon: AmazonAdsIcon,
    color: "bg-orange-500/10 border-orange-500/20",
    badgeColor: "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300",
    connectPath: "/api/oauth/amazon/connect",
    disconnectPath: "/api/oauth/amazon/disconnect",
    description: "Sponsored Products, Sponsored Brands, and store promotions on Amazon.",
  },
  {
    id: "chatgpt_ads",
    name: "ChatGPT Ads",
    Icon: ChatGPTIcon,
    color: "bg-emerald-500/10 border-emerald-500/20",
    badgeColor: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
    connectPath: "/api/oauth/chatgpt/connect",
    disconnectPath: "/api/oauth/chatgpt/disconnect",
    description: "Run conversational ads and citation cards directly inside ChatGPT prompts.",
  },
  {
    id: "microsoft_ads",
    name: "Microsoft Ads",
    Icon: MicrosoftAdsIcon,
    color: "bg-blue-500/10 border-blue-500/20",
    badgeColor: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300",
    connectPath: "/api/oauth/microsoft/connect",
    disconnectPath: "/api/oauth/microsoft/disconnect",
    description: "Bing Search, Copilot placements, and Microsoft Audience Network advertising.",
  },
];

function formatCustomerId(id: string) {
  const clean = id.replace(/-/g, "");
  if (clean.length === 10) return `${clean.slice(0, 3)}-${clean.slice(3, 6)}-${clean.slice(6)}`;
  return id;
}

function ClientAccountRow({ acct, isPrimary, onSelect, isPending }: { acct: any; isPrimary: boolean; onSelect: () => void; isPending: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center justify-between rounded-xl px-2.5 py-1.5 text-xs border transition-all",
        isPrimary
          ? "bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 shadow-2xs"
          : "bg-card hover:bg-blue-50/60 dark:hover:bg-blue-950/30 hover:border-blue-200 dark:hover:border-blue-800 border-border cursor-pointer"
      )}
      onClick={() => !isPrimary && onSelect()}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {isPrimary && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 shrink-0" />}
        <span className={cn("font-medium truncate", isPrimary ? "text-amber-900 dark:text-amber-200 font-semibold" : "text-foreground")}>
          {acct.name}
        </span>
        {acct.isTest && (
          <Badge variant="outline" className="text-[10px] px-1 py-0 h-4 shrink-0 text-muted-foreground border-border">test</Badge>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0 ml-2">
        <span className="text-muted-foreground font-mono text-[10px]">{formatCustomerId(acct.id)}</span>
        {isPrimary
          ? <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">Active</span>
          : (
            <Button size="sm" variant="ghost" className="h-5 px-2 text-[10px] text-blue-600 dark:text-blue-400 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50"
              disabled={isPending} onClick={(e) => { e.stopPropagation(); onSelect(); }}>
              Select
            </Button>
          )
        }
      </div>
    </div>
  );
}

function MccGroup({ mcc, primaryId, onSelect, isPending, searchQuery }: {
  mcc: any; primaryId: string | null; onSelect: (id: string) => void; isPending: boolean; searchQuery: string;
}) {
  const children: any[] = mcc.children ?? [];
  const filteredChildren = searchQuery
    ? children.filter((c: any) =>
        c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.id.includes(searchQuery.replace(/-/g, ""))
      )
    : children;

  const [open, setOpen] = useState(false);
  const clientCount = children.filter((c: any) => !c.isManager).length;
  const hasActiveChild = children.some((c: any) => c.id === primaryId);
  const isOpen = searchQuery ? filteredChildren.length > 0 : open;

  return (
    <div className="rounded-xl border border-border overflow-hidden shadow-2xs">
      <button
        className={cn(
          "w-full flex items-center gap-2 px-3 py-2 text-xs font-medium transition-colors text-left",
          hasActiveChild ? "bg-amber-50/70 dark:bg-amber-950/30" : "bg-muted/50 hover:bg-muted"
        )}
        onClick={() => !searchQuery && setOpen(!isOpen)}
      >
        {isOpen ? <ChevronUp className="w-3 h-3 text-muted-foreground shrink-0" /> : <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />}
        <Building2 className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
        <span className={cn("truncate flex-1", hasActiveChild ? "text-amber-800 dark:text-amber-300 font-semibold" : "text-foreground/85")}>{mcc.name}</span>
        <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 shrink-0 text-muted-foreground border-border">MCC</Badge>
        <span className="text-[10px] text-muted-foreground shrink-0 font-normal">{clientCount} account{clientCount !== 1 ? "s" : ""}</span>
      </button>
      {(isOpen || (searchQuery && filteredChildren.length > 0)) && (
        <div className="divide-y divide-border border-t border-border">
          {filteredChildren.length === 0 ? (
            <p className="px-4 py-2 text-[10px] text-muted-foreground">No matching accounts</p>
          ) : (
            filteredChildren.map((child: any) => (
              <div key={child.id} className="px-1 py-0.5">
                <div className="flex items-center gap-1">
                  <div className="flex-1 min-w-0">
                    <ClientAccountRow
                      acct={child}
                      isPrimary={child.id === primaryId}
                      onSelect={() => !child.isManager && onSelect(child.id)}
                      isPending={isPending}
                    />
                  </div>
                  {!child.isManager && (
                    <LookerStudioButton platform="google_ads" accountId={child.id} accountName={child.name} size="xs" />
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function GoogleAdsAccountPicker({ account }: { account: any }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [panelOpen, setPanelOpen] = useState(false);
  const [search, setSearch] = useState("");

  const { data: accountsData, isFetching, refetch } = useQuery({
    queryKey: ["google-customer-accounts"],
    queryFn: async () => {
      const res = await fetch("/api/oauth/google/customer-accounts", { credentials: "include" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to fetch accounts");
      return json as { accounts: any[]; primaryCustomerId: string | null };
    },
    enabled: false,
    retry: false,
  });

  const selectMutation = useMutation({
    mutationFn: (customerId: string) =>
      fetch("/api/oauth/google/customer-accounts/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ customerId }),
      }).then((r) => r.json()),
    onSuccess: (_, customerId) => {
      const found = allFlat.find((a: any) => a.id === customerId);
      toast({ title: "Active account set", description: `Now using "${found?.name ?? formatCustomerId(customerId)}"` });
      queryClient.invalidateQueries({ queryKey: ["me"] });
      queryClient.invalidateQueries({ queryKey: ["google-customer-accounts"] });
      refetch();
    },
  });

  const handleFetch = async () => {
    setPanelOpen(true);
    try { await refetch(); } catch (e: any) {
      toast({ title: "Could not fetch accounts", description: e.message, variant: "destructive" });
    }
  };

  const primaryId = accountsData?.primaryCustomerId ?? account?.googleCustomerId;
  const topAccounts: any[] = accountsData?.accounts ?? (account?.metadata?.customerAccounts ?? []);
  const allFlat: any[] = useMemo(() => topAccounts.flatMap(a =>
    a.isManager ? [a, ...(a.children ?? [])] : [a]
  ), [topAccounts]);
  const activeName = useMemo(() => {
    if (!primaryId) return null;
    return allFlat.find(a => a.id === primaryId)?.name ?? null;
  }, [primaryId, allFlat]);
  const mccGroups = topAccounts.filter(a => a.isManager);
  const standaloneClients = topAccounts.filter(a => !a.isManager);
  const filteredStandalone = search
    ? standaloneClients.filter(a =>
        a.name.toLowerCase().includes(search.toLowerCase()) ||
        a.id.includes(search.replace(/-/g, ""))
      )
    : standaloneClients;
  const totalAccounts = allFlat.filter(a => !a.isManager).length;

  return (
    <div className="border-t pt-3 mt-1 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
          <Building2 className="w-3.5 h-3.5" />
          Google Ads Accounts
        </p>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs gap-1" onClick={handleFetch} disabled={isFetching}>
          <RefreshCw className={cn("w-3 h-3", isFetching && "animate-spin")} />
          {isFetching ? "Loading…" : "Refresh"}
        </Button>
      </div>
      {primaryId && (
        <div className="flex items-center gap-1.5 text-xs bg-yellow-50 border border-yellow-200 rounded px-2 py-1.5 dark:bg-yellow-950/40 dark:border-yellow-900/60">
          <Star className="w-3 h-3 text-yellow-600 fill-yellow-400 shrink-0 dark:text-yellow-300" />
          <div className="min-w-0 flex-1">
            <span className="font-medium text-yellow-800 dark:text-yellow-300">{activeName ?? formatCustomerId(primaryId)}</span>
            <span className="text-yellow-600 ml-1.5 font-mono text-[10px] dark:text-yellow-300">{formatCustomerId(primaryId)}</span>
          </div>
          <span className="text-yellow-600 text-[10px] shrink-0 dark:text-yellow-300">active for all AI tools</span>
        </div>
      )}
      {!primaryId && topAccounts.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {account?.metadata?.customerAccounts === undefined
            ? "Click Refresh to load your Google Ads accounts."
            : "No Google Ads accounts found."}
        </p>
      )}
      {topAccounts.length > 0 && (
        <div>
          <button
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground w-full mb-2"
            onClick={() => setPanelOpen(!panelOpen)}
          >
            {panelOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{panelOpen ? "Hide" : "Show"} all accounts</span>
            <span className="ml-1 text-[10px] text-muted-foreground">({totalAccounts} client account{totalAccounts !== 1 ? "s" : ""})</span>
            {!primaryId && <span className="ml-auto text-[10px] text-blue-600 font-medium dark:text-blue-300">Select one to use with Claude →</span>}
          </button>
          {panelOpen && (
            <div className="space-y-2">
              <div className="relative">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground pointer-events-none" />
                <Input
                  className="h-7 pl-6 pr-6 text-xs"
                  placeholder="Search by name or account ID…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button className="absolute right-2 top-1/2 -translate-y-1/2" onClick={() => setSearch("")}>
                    <X className="w-3 h-3 text-muted-foreground hover:text-foreground" />
                  </button>
                )}
              </div>
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                {mccGroups.map((mcc: any) => (
                  <MccGroup
                    key={mcc.id}
                    mcc={mcc}
                    primaryId={primaryId}
                    onSelect={(id) => selectMutation.mutate(id)}
                    isPending={selectMutation.isPending}
                    searchQuery={search}
                  />
                ))}
                {filteredStandalone.length > 0 && (
                  <div className="space-y-1">
                    {mccGroups.length > 0 && (
                      <p className="text-[10px] text-muted-foreground px-1 pt-1">Standalone accounts</p>
                    )}
                    {filteredStandalone.map((acct: any) => (
                      <div key={acct.id} className="flex items-center gap-1">
                        <div className="flex-1 min-w-0">
                          <ClientAccountRow
                            acct={acct}
                            isPrimary={acct.id === primaryId}
                            onSelect={() => selectMutation.mutate(acct.id)}
                            isPending={selectMutation.isPending}
                          />
                        </div>
                        <LookerStudioButton platform="google_ads" accountId={acct.id} accountName={acct.name} size="xs" />
                      </div>
                    ))}
                  </div>
                )}
                {mccGroups.length === 0 && filteredStandalone.length === 0 && search && (
                  <p className="text-xs text-muted-foreground text-center py-3">No accounts match "{search}"</p>
                )}
              </div>
              <p className="text-[10px] text-muted-foreground pt-0.5">
                MCC accounts are manager accounts — select a client account underneath. You can also tell Claude to "switch to [account name]".
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GA4PropertiesPicker({ account }: { account: any }) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const cached: Array<{ propertyId: string; displayName: string; accountName?: string }> =
    account?.metadata?.ga4Properties ?? [];

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["ga4-properties"],
    queryFn: async () => {
      const res = await fetch("/api/oauth/google/ga4-properties?refresh=true", { credentials: "include" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to fetch GA4 properties");
      return json as { properties: typeof cached };
    },
    enabled: false,
    retry: false,
  });

  const properties = data?.properties ?? cached;
  const filtered = search
    ? properties.filter((p) =>
        p.displayName.toLowerCase().includes(search.toLowerCase()) ||
        p.propertyId.includes(search) ||
        (p.accountName ?? "").toLowerCase().includes(search.toLowerCase())
      )
    : properties;

  const handleRefresh = async () => {
    setOpen(true);
    try { await refetch(); }
    catch (e: any) { toast({ title: "Could not refresh GA4 properties", description: e.message, variant: "destructive" }); }
  };

  return (
    <div className="border-t pt-3 mt-1 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-foreground flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5" />
          GA4 Properties
          {properties.length > 0 && (
            <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4 font-normal">
              {properties.length}
            </Badge>
          )}
        </p>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs gap-1" onClick={handleRefresh} disabled={isFetching}>
          <RefreshCw className={cn("w-3 h-3", isFetching && "animate-spin")} />
          {isFetching ? "Loading…" : "Refresh"}
        </Button>
      </div>

      {properties.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No GA4 properties found. Click Refresh, or grant Google Analytics access to your Google account and reconnect.
        </p>
      ) : (
        <div>
          <button
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground w-full mb-2"
            onClick={() => setOpen(!open)}
          >
            {open ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{open ? "Hide" : "Show"} GA4 properties</span>
          </button>
          {open && (
            <div className="space-y-2">
              {properties.length > 5 && (
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground pointer-events-none" />
                  <Input
                    className="h-7 pl-6 pr-6 text-xs"
                    placeholder="Search properties…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
              )}
              <div className="space-y-1 max-h-72 overflow-y-auto pr-0.5">
                {filtered.length === 0 ? (
                  <p className="px-2 py-1 text-[10px] text-muted-foreground">No matching properties</p>
                ) : filtered.map((p) => (
                  <div key={p.propertyId} className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-muted/50 hover:bg-muted border border-border transition-colors">
                    <div className="flex-1 min-w-0">
                      <div className="text-xs font-semibold text-foreground truncate">{p.displayName}</div>
                      <div className="text-[10px] text-muted-foreground font-mono">
                        {p.propertyId}{p.accountName ? <span className="ml-1.5 font-sans">· {p.accountName}</span> : null}
                      </div>
                    </div>
                    <LookerStudioButton platform="ga4" accountId={p.propertyId} accountName={p.displayName} size="xs" />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LookerStudioButton({ platform, accountId, accountName, label = "Open in Looker Studio", size = "sm" }: {
  platform: "google_ads" | "ga4";
  accountId: string;
  accountName?: string;
  label?: string;
  size?: "sm" | "xs";
}) {
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  const handleClick = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ platform, account_id: accountId, template: "performance" });
      const res = await fetch(`/api/looker/link?${params.toString()}`, { credentials: "include" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to build Looker link");
      window.open(json.url, "_blank", "noopener,noreferrer");
      toast({
        title: "Opening Looker Studio",
        description: json.template?.configured
          ? `${json.template.name}${accountName ? ` · ${accountName}` : ""}`
          : `Blank report — ${accountName ?? "your account"} pre-connected`,
      });
    } catch (e: any) {
      toast({ title: "Couldn't open Looker Studio", description: e.message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  if (size === "xs") {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="h-5 px-2 text-[10px] text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 gap-1 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
        disabled={loading}
        onClick={(e) => { e.stopPropagation(); handleClick(); }}
      >
        <BarChart3 className="w-3 h-3" />
        {loading ? "..." : "Looker"}
      </Button>
    );
  }

  return (
    <Button
      size="sm"
      variant="outline"
      className="text-xs gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 dark:border-emerald-900/60 dark:text-emerald-300 dark:hover:bg-emerald-950/60"
      disabled={loading}
      onClick={handleClick}
    >
      <BarChart3 className="w-3.5 h-3.5" />
      {loading ? "Building link…" : label}
      <ExternalLink className="w-3 h-3 opacity-60" />
    </Button>
  );
}

function PlatformCard({ platform, isConnected, account, onConnect, onDisconnect, isDisconnecting }: {
  platform: Platform;
  isConnected: boolean;
  account: any;
  onConnect: () => void;
  onDisconnect: () => void;
  isDisconnecting: boolean;
}) {
  // Live tool count from the one tool/prompt list (never hard-coded); the prompts themselves live in the Prompt library.
  const { data: lib } = useQuery<{ platforms: { platform: string; tools?: unknown[]; prompts?: unknown[] }[] }>({
    queryKey: ["prompt-library"],
    queryFn: async () => { const r = await fetch("/api/user/prompt-library", { credentials: "include" }); if (!r.ok) throw new Error("tools"); return r.json(); },
    staleTime: 300000,
  });
  const toolCount = lib?.platforms.find((g) => g.platform === platform.id)?.tools?.length ?? 0;

  return (
    <Card className={cn(
      "rounded-2xl border transition-all duration-200 bg-card shadow-2xs hover:shadow-xs flex flex-col justify-between",
      isConnected
        ? "border-border"
        : "border-border opacity-90"
    )}>
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-muted/50 border border-border shrink-0 flex items-center justify-center shadow-2xs">
              <platform.Icon className="w-8 h-8 object-contain" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <CardTitle className="text-sm font-bold text-foreground truncate">
                  {platform.name}
                </CardTitle>
                {isConnected && account?.switchedOff ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-300/70 dark:border-amber-800 rounded-md px-1.5 py-0.2" title="App keys removed in Admin → Integrations">
                    Switched off
                  </span>
                ) : isConnected ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-md px-1.5 py-0.2">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-300" /> Active
                  </span>
                ) : (
                  <span className="text-[10px] font-medium text-muted-foreground bg-muted rounded-md px-1.5 py-0.2">
                    Not connected
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1 leading-tight">
                {isConnected && account?.switchedOff ? "Off: app keys removed in Admin → Integrations. Login kept."
                  : isConnected && account?.accountName ? `Signed in as ${account.accountName}` : platform.description}
              </p>
            </div>
          </div>

          {/* Header Action Button */}
          {isConnected ? (
            <div className="flex shrink-0 items-center gap-1">
              {/* Sign in with another login: replaces the current one only when the new sign-in succeeds. */}
              <Button size="sm" variant="outline" className="h-8 text-xs rounded-lg" onClick={onConnect}
                title="Sign in with a different login. The current one keeps working until the new sign-in succeeds.">
                Switch login
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-8 text-xs text-muted-foreground hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg"
                onClick={onDisconnect}
                disabled={isDisconnecting}
              >
                Disconnect
              </Button>
            </div>
          ) : isComingSoon(platform.id) ? (
            <span className="inline-flex h-8 items-center rounded-lg border border-dashed border-border px-3 text-xs font-semibold text-muted-foreground shrink-0" title="Not connected to this platform's API yet">Coming soon</span>
          ) : (
            <Button
              size="sm"
              className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-lg shadow-2xs shrink-0"
              onClick={onConnect}
            >
              <Plus className="w-3.5 h-3.5 mr-1" />
              Connect
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="pt-0 space-y-3 flex-1 flex flex-col justify-between">
        <div className="space-y-3">
          {isConnected && account && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 rounded-xl px-3 py-2 border border-border">
              <span className="text-muted-foreground">Account:</span>
              <span className="font-semibold text-foreground truncate">
                {account.accountName || "Primary Account"}
              </span>
              {account.metadata?.email && account.metadata.email !== account.accountName && (
                <span className="text-muted-foreground truncate">({account.metadata.email})</span>
              )}
            </div>
          )}

          {/* Tool count + link to the Prompt library (the one place for prompts) */}
          {toolCount > 0 && (
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800 rounded-md px-2 py-0.5">
                <Wrench className="w-3 h-3 text-blue-600 dark:text-blue-300" />
                {toolCount} AI tools
              </span>
              <button
                type="button"
                className="tap relative text-xs text-primary hover:underline flex items-center gap-1 font-medium ml-auto"
                onClick={() => { window.history.pushState(null, "", `/prompts?p=${platform.id}`); window.dispatchEvent(new PopStateEvent("popstate")); }}
              >
                <MessageSquare className="w-3 h-3" /> See what you can ask →
              </button>
            </div>
          )}

          {/* Google account picker */}
          {isConnected && platform.id === "google_ads" && account && (
            <GoogleAdsAccountPicker account={account} />
          )}

          {/* GA4 properties (auto-detected via Google OAuth) */}
          {isConnected && platform.id === "google_ads" && account && (
            <GA4PropertiesPicker account={account} />
          )}
        </div>

        {/* Dedicated Looker Studio Action for Google Ads */}
        {isConnected && platform.id === "google_ads" && (account?.googleCustomerId || account?.metadata?.customerAccounts?.[0]?.id) && (
          <div className="mt-4 pt-3 border-t border-border flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <BarChart3 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
              <span>Executive Reporting:</span>
            </div>
            <LookerStudioButton
              platform="google_ads"
              accountId={account.googleCustomerId ?? account.metadata.customerAccounts[0].id}
              accountName={account.accountName}
              label="Open in Looker Studio Hub"
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

type AccStatus = { platform: string; accountId: string; name: string | null; status: string; statusWords: string; changedAt: string; inUse: boolean;
  sinceFirstCheck: boolean; note: string | null; noteBy: string | null; noteAt: string | null };
type AccChange = { platform: string; accountId: string; name: string | null; from: string; to: string; toStatus: string; seenAt: string; prevCheckAt: string | null; inUse: boolean };
type AccStatusData = { checkedAt: string | null; total: number; active: number; suspended: number; inUseProblems: AccStatus[]; otherProblems: AccStatus[]; history: AccChange[]; canNote?: boolean };
const when = (d: string) => new Date(d).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** Google gives no exact date: the change happened between the previous check and the one that saw it. */
const between = (prev: string | null, seen: string) => prev ? `between ${when(prev)} and ${when(seen)}` : `noticed ${when(seen)}`;
const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");

/** Ad account status: suspended / cancelled / closed accounts. In-use ones (campaigns in the panel) first. Read-only. */
function AccountStatusSection() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [showOther, setShowOther] = useState(false);
  const [q, setQ] = useState("");
  const [onlySuspended, setOnlySuspended] = useState(true);
  const [showLog, setShowLog] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [noteText, setNoteText] = useState("");
  const saveNote = useMutation({
    mutationFn: async (a: { platform: string; accountId: string; note: string }) => { const r = await fetch("/api/agentic/account-status/note", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Not saved"); return j; },
    onSuccess: (j: any) => { qc.setQueryData(["account-status"], j); setEditing(null); toast({ title: "Note saved" }); },
    onError: (e: Error) => toast({ title: "Note not saved", description: e.message, variant: "destructive" }),
  });
  const { data } = useQuery<AccStatusData>({
    queryKey: ["account-status"],
    queryFn: () => fetch("/api/agentic/account-status", { credentials: "include" }).then((r) => r.json()),
    refetchInterval: 10 * 60_000,
  });
  const check = useMutation({
    mutationFn: async () => { const r = await fetch("/api/agentic/account-status/check", { method: "POST", credentials: "include" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Check failed"); return j; },
    onSuccess: (j: any) => { qc.setQueryData(["account-status"], j); qc.invalidateQueries({ queryKey: ["user", "notifications"] }); toast({ title: "Account status checked", description: `${j.checked} Google Ads accounts read. Nothing was changed in them.` }); },
    onError: (e: Error) => toast({ title: "Could not check", description: e.message, variant: "destructive" }),
  });
  useEffect(() => { if (window.location.hash === "#account-status") document.getElementById("account-status")?.scrollIntoView({ behavior: "smooth" }); }, [data?.checkedAt]);
  if (!data) return null;
  const canNote = !!data.canNote;   // the owner (full access) writes reasons; members read them
  const other = data.otherProblems.filter((a) => (!onlySuspended || a.status === "SUSPENDED")
    && (!q.trim() || `${a.name ?? ""} ${a.accountId} ${fmtId(a.accountId)}`.toLowerCase().includes(q.trim().toLowerCase())));
  const lastChange = (a: AccStatus) => data?.history.find((h) => h.accountId === a.accountId && h.platform === a.platform);
  const Row = ({ a }: { a: AccStatus }) => {
    const key = a.platform + a.accountId;
    const ch = lastChange(a);
    return (
      <div className="border-b border-border/60 py-2 text-sm last:border-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="min-w-0 flex-1 truncate"><b>{a.name || "Account"}</b> <span className="font-mono text-xs text-muted-foreground">{fmtId(a.accountId)}</span></span>
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", a.status === "SUSPENDED" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : "bg-muted text-muted-foreground")}>{a.statusWords}</span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {a.sinceFirstCheck ? <>Already {a.statusWords.charAt(0).toLowerCase() + a.statusWords.slice(1)} at the panel's first check ({when(a.changedAt)}); Google does not give the exact date.</>
            : <>{a.statusWords}: {ch ? between(ch.prevCheckAt, ch.seenAt) : `noticed ${when(a.changedAt)}`}.</>}
        </div>
        <div className="mt-1 text-xs">
          {editing === key ? (
            <div className="flex flex-wrap items-center gap-2">
              <Input className="h-8 max-w-md flex-1" maxLength={500} placeholder="Reason, e.g. unpaid balance / suspicious payment / circumventing systems; what Google support said" value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              <Button size="sm" onClick={() => saveNote.mutate({ platform: a.platform, accountId: a.accountId, note: noteText })} disabled={saveNote.isPending}>Save</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
            </div>
          ) : a.note ? (
            <span><b>Reason:</b> {a.note} <span className="text-muted-foreground">({a.noteBy ?? "team"}{a.noteAt ? `, ${new Date(a.noteAt).toLocaleDateString()}` : ""})</span>
              {canNote && <button className="ml-2 text-primary hover:underline" onClick={() => { setEditing(key); setNoteText(a.note ?? ""); }}>edit</button>}</span>
          ) : canNote ? (
            <button className="text-primary hover:underline" onClick={() => { setEditing(key); setNoteText(""); }}>+ Add the reason</button>
          ) : <span className="text-muted-foreground">Reason not noted yet (ask the owner).</span>}
        </div>
      </div>
    );
  };
  return (
    <div id="account-status" className="scroll-mt-20 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Account status</h2>
          <p className="text-xs text-muted-foreground">
            {data.checkedAt ? <>Google Ads, checked {new Date(data.checkedAt).toLocaleString()} (every 6 hours). </> : "Not checked yet. "}
            {data.total > 0 && <>{data.active} active · {data.suspended} suspended · {data.total - data.active - data.suspended} cancelled or closed. </>}
            Only read from Google; nothing is changed.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? "Checking…" : "Check now"}</Button>
      </div>

      <div className="mt-3">
        <div className="mb-1 text-sm font-medium">Accounts with campaigns in the panel</div>
        {data.inUseProblems.length === 0
          ? <p className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">All active. No account you use is suspended or closed.</p>
          : <div className="rounded-lg border border-red-200 bg-red-50/60 px-3 dark:border-red-900/60 dark:bg-red-950/30">
              {data.inUseProblems.map((a) => <Row key={a.platform + a.accountId} a={a} />)}
              <p className="py-2 text-xs text-muted-foreground">Campaigns in a suspended account cannot run. Google shows the reason only inside Google Ads (open the account: red banner) or through Google Ads support, so note it here for the team. The panel only reads the status.</p>
            </div>}
      </div>


      {data.history.length > 0 && (
        <div className="mt-3">
          <button className="text-sm font-medium text-primary underline-offset-2 hover:underline" onClick={() => setShowLog(!showLog)}>
            {showLog ? "Hide" : "Show"} history ({data.history.length} change{data.history.length === 1 ? "" : "s"} in 180 days)
          </button>
          {showLog && (
            <div className="mt-2 max-h-80 overflow-y-auto rounded-lg border px-3">
              {data.history.map((h, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 border-b border-border/60 py-2 text-sm last:border-0">
                  <span className="min-w-0 flex-1 truncate"><b>{h.name || "Account"}</b> <span className="font-mono text-xs text-muted-foreground">{fmtId(h.accountId)}</span>{h.inUse && <span className="ml-1 text-xs text-muted-foreground">· in use</span>}</span>
                  <span className={cn("text-xs font-semibold", h.toStatus === "SUSPENDED" ? "text-red-700 dark:text-red-300" : h.toStatus === "ENABLED" ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground")}>{h.from} → {h.to}</span>
                  <span className="text-xs text-muted-foreground">{between(h.prevCheckAt, h.seenAt)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {data.otherProblems.length > 0 && (
        <div className="mt-3">
          <button className="text-sm font-medium text-primary underline-offset-2 hover:underline" onClick={() => setShowOther(!showOther)}>
            {showOther ? "Hide" : "Show"} other accounts with a problem ({data.otherProblems.filter((a) => a.status === "SUSPENDED").length} suspended, {data.otherProblems.length} in all)
          </button>
          {showOther && (
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <Input className="h-8 max-w-xs" placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={onlySuspended} onChange={(e) => setOnlySuspended(e.target.checked)} /> Only suspended</label>
              </div>
              <div className="max-h-96 overflow-y-auto rounded-lg border px-3">
                {other.slice(0, 300).map((a) => <Row key={a.platform + a.accountId} a={a} />)}
                {other.length === 0 && <p className="py-2 text-sm text-muted-foreground">None.</p>}
                {other.length > 300 && <p className="py-2 text-xs text-muted-foreground">Showing 300 of {other.length}; search to narrow it down.</p>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ConnectionsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [confirmDisconnect, setConfirmDisconnect] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const error = params.get("error");
    const detail = params.get("detail");
    const connected = params.get("connected");

    if (connected) {
      const names: Record<string, string> = {
        google_ads: "Google Ads", meta_ads: "Meta Ads",
        linkedin_ads: "LinkedIn Ads", tiktok_ads: "TikTok Ads",
      };
      toast({ title: `${names[connected] ?? connected} connected`, description: "Your account is now linked." });
      window.history.replaceState({}, "", "/connections");
    } else if (error) {
      const messages: Record<string, string> = {
        meta_oauth_failed: "Meta Ads connection failed",
        meta_oauth_denied: "Meta Ads access was denied",
        google_oauth_failed: "Google Ads connection failed",
        linkedin_oauth_failed: "LinkedIn Ads connection failed",
        tiktok_oauth_failed: "TikTok Ads connection failed",
        not_authenticated: "You were logged out — please sign in again",
      };
      toast({
        title: messages[error] ?? "Connection failed",
        description: detail ? decodeURIComponent(detail) : "Please try again or contact support.",
        variant: "destructive",
        duration: 15000,
      });
      window.history.replaceState({}, "", "/connections");
    }
  }, []);

  const { data, isLoading } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
  });

  const disconnectMutation = useMutation({
    mutationFn: (platform: string) => fetch(`/api/oauth/${platform.replace("_ads", "")}/disconnect`, {
      method: "DELETE", credentials: "include",
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      toast({ title: "Platform disconnected" });
    },
  });

  const connectedPlatformIds = new Set(data?.connectedAccounts?.map((a: any) => a.platform) ?? []);
  // Header icons + count: a platform switched off in Admin → Integrations does not count as connected.
  const workingPlatformIds = new Set(data?.connectedAccounts?.filter((a: any) => !a.switchedOff).map((a: any) => a.platform) ?? []);
  const connectedCount = workingPlatformIds.size;

  const handleConnect = async (connectPath: string, platformName: string) => {
    try {
      const res = await fetch(connectPath, { credentials: "include" });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.url) {
        window.location.href = json.url;
        return;
      }
      // If live OAuth credentials not configured on localhost/dev, use instant connection
      const simPath = connectPath.replace("/connect", "/simulate-connect");
      const simRes = await fetch(simPath, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountName: `${platformName} (Connected Account)` }),
      });
      if (simRes.ok) {
        queryClient.invalidateQueries({ queryKey: ["connections"] });
        queryClient.invalidateQueries({ queryKey: ["me"] });
        toast({
          title: `${platformName} Connected`,
          description: `Successfully connected ${platformName}.`,
        });
        return;
      }
      toast({
        title: `${platformName} not configured`,
        description: json.error ?? "OAuth credentials are missing.",
        variant: "destructive",
      });
    } catch {
      toast({ title: "Connection error", description: "Could not reach the server.", variant: "destructive" });
    }
  };

  return (
    <div className="w-full space-y-6 min-w-0 pb-16">
      {/* Page Title & Platform Icons Row */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              Ad accounts
            </h1>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-full px-2.5 py-0.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Connected
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Connect Google and Meta (LinkedIn and TikTok too) once. The AI then works only on the accounts you choose in each chat. Connecting does not change or spend anything.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <div className="flex items-center gap-1.5 p-1 bg-muted rounded-xl border border-border">
            {PLATFORMS.filter((p) => !isComingSoon(p.id)).map((p) => {
              const isConn = workingPlatformIds.has(p.id);
              return (
                <div
                  key={p.id}
                  title={`${p.name}: ${isConn ? "Connected" : "Not connected"}`}
                  className={cn(
                    "relative p-1 rounded-lg transition-all",
                    isConn ? "opacity-100" : "opacity-30 grayscale"
                  )}
                >
                  <p.Icon className="w-5 h-5 object-contain" />
                  {isConn && (
                    <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  )}
                </div>
              );
            })}
          </div>
          <Badge className="font-bold text-xs bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800 px-3 py-1 rounded-xl">
            {connectedCount} / {PLATFORMS.filter((p) => !isComingSoon(p.id)).length} Connected
          </Badge>
        </div>
      </div>

      {(data?.connectedAccounts ?? []).filter((a: any) => a.switchedOff).map((a: any) => (
        <div key={a.platform} className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          <span className="font-semibold">{PLATFORMS.find((p) => p.id === a.platform)?.name ?? a.platform} is switched off.</span>
          <span>Its app keys were removed in Admin → Integrations, so the AI, campaigns, sync and performance don't use it. Your login is kept: add the keys back to switch it on again (no reconnect needed).</span>
        </div>
      ))}

      {workingPlatformIds.has("google_ads") && <AccountStatusSection />}

      {connectedCount === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center bg-card">
          <Link2 className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
          <p className="font-semibold text-foreground">No platforms connected yet</p>
          <p className="text-xs text-muted-foreground mt-1">Connect at least one ad account so the AI can see your campaigns. Click Connect on Google Ads or Meta below.</p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {isLoading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <Card key={i} className="animate-pulse"><CardContent className="pt-6 h-32 bg-muted/30 rounded" /></Card>
          ))
        ) : PLATFORMS.filter((platform) => !isComingSoon(platform.id)).map((platform) => {
          const isConnected = connectedPlatformIds.has(platform.id);
          const account = data?.connectedAccounts?.find((a: any) => a.platform === platform.id);
          return (
            <PlatformCard
              key={platform.id}
              platform={platform}
              isConnected={isConnected}
              account={account}
              onConnect={() => handleConnect(platform.connectPath, platform.name)}
              onDisconnect={() => setConfirmDisconnect({ id: platform.id, name: platform.name })}
              isDisconnecting={disconnectMutation.isPending && disconnectMutation.variables === platform.id}
            />
          );
        })}
      </div>

      <div className="pt-6 border-t border-border">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-[11px] font-bold tracking-widest text-muted-foreground uppercase">
            Upcoming Integrations (Coming Soon)
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[
            { id: "pinterest", name: "Pinterest Ads", Icon: PinterestAdsIcon },
            { id: "x_ads", name: "X Ads (Twitter)", Icon: XAdsIcon },
            { id: "reddit", name: "Reddit Ads", Icon: RedditAdsIcon },
          ].map((item) => (
            <div key={item.id} className="rounded-2xl border border-dashed border-border p-4 flex flex-col items-center text-center justify-between bg-muted/50">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-2 grayscale opacity-75">
                <item.Icon className="w-8 h-8 object-contain" />
              </div>
              <p className="font-semibold text-xs text-foreground/85 mb-3">{item.name}</p>
              <Button
                variant="outline"
                size="sm"
                className="w-full h-7 text-[10px] font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
                onClick={async () => {
                  try {
                    await fetch("/api/user/platform-request", {
                      method: "POST",
                      credentials: "include",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ platform: item.id }),
                    });
                    toast({ title: "Priority Request Received!", description: `We've prioritized your access request for ${item.name}.` });
                  } catch {
                    toast({ title: "Request Noted", description: `We've logged your interest in ${item.name}.` });
                  }
                }}
              >
                Request Access
              </Button>
            </div>
          ))}
        </div>
      </div>

      <AlertDialog open={!!confirmDisconnect} onOpenChange={(open) => { if (!open) setConfirmDisconnect(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {confirmDisconnect?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove your {confirmDisconnect?.name} connection. Your ad data won't be deleted, but AI tools for this platform will stop working until you reconnect.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDisconnect) { disconnectMutation.mutate(confirmDisconnect.id); setConfirmDisconnect(null); } }}
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

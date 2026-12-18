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

type ToolCategory = { label: string; tools: string[] };
type Platform = {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  color: string;
  badgeColor: string;
  connectPath: string;
  disconnectPath: string;
  description: string;
  toolCount: number;
  toolCategories: ToolCategory[];
  samplePrompts: string[];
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
    toolCount: 81,
    toolCategories: [
      { label: "Campaigns", tools: ["List all campaigns", "Create search campaign", "Create display campaign", "Create Smart Display campaign", "Create Performance Max", "Create Demand Gen", "Create YouTube campaign", "Create Shopping campaign", "Pause / enable", "Update budget & bid strategy", "Duplicate campaign", "Get change history"] },
      { label: "Ad Groups & Ads", tools: ["List ad groups", "Create ad group", "Update ad group (name/bid/status)", "Pause / enable ad groups", "List all ads", "Pause / enable individual ads", "Create RSA (responsive search ad)", "Update RSA headlines & descriptions", "Create Responsive Display Ad (RDA)", "Create Call Ad (call-only)", "Suggest headlines & descriptions"] },
      { label: "Keywords & Quality", tools: ["List keywords", "Add keywords (broad/phrase/exact)", "Remove keywords", "Add negative keywords", "Update keyword bids", "Keyword suggestions", "Analyze search terms", "Get keyword quality scores (QS 1–10, expected CTR, ad relevance, landing page)"] },
      { label: "Extensions", tools: ["Add sitelinks", "Add callout extensions", "Add structured snippets", "Add price extensions (3–8 items)", "List campaign extensions"] },
      { label: "Performance Max", tools: ["Add search themes", "Get/remove search themes", "Add audience signals", "List asset groups", "Create asset groups"] },
      { label: "Analytics & Insights", tools: ["Account performance summary (total spend, ROAS, CTR, conv rate)", "Get performance (clicks/cost/conv/ROAS)", "Impression share + lost IS (budget & rank) per campaign", "Find wasted spend", "Get campaign structure", "Auction insights (competitive data)", "Landing page performance", "Audience performance breakdown", "Shopping performance by product", "Bid simulation (impressions/clicks at different bid levels)"] },
      { label: "Targeting", tools: ["Set location targeting", "Set device bid adjustments", "Search geo targets", "Add geo exclusions", "Set ad schedule (dayparting)", "Create remarketing audience", "Create customer match audience", "Search audiences", "List ad group criteria (all targeting types)"] },
      { label: "Assets", tools: ["Upload image asset from URL (JPEG/PNG for Display & PMax)", "Upload creative asset"] },
      { label: "Conversions & Labels", tools: ["List conversions", "Create conversion action", "List labels", "Create label", "Apply labels to campaigns/ad groups"] },
      { label: "Budgets", tools: ["Create shared budget pool (shared across campaigns)", "List all shared budgets"] },
      { label: "App & Other Campaigns", tools: ["Create App Install campaign (UAC — Search, Display, YouTube, Play Store)"] },
      { label: "Optimization", tools: ["Get optimization recommendations", "Apply recommendations", "Get account info", "Switch Google Ads account"] },
    ],
    samplePrompts: [
      "Show me all campaigns and their performance for the last 30 days",
      "Which keywords are wasting money? High spend, zero conversions",
      "Create a search campaign for 'running shoes' with $50/day budget targeting the US",
      "Add negative keywords to my brand campaign for irrelevant terms",
      "What search themes are in my Performance Max campaign and how are they performing?",
      "Pause all campaigns where ROAS is below 2x this month",
      "Suggest headlines and descriptions for my RSA about cloud accounting software",
      "Show me the top 10 search terms by conversions last month",
    ],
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
    toolCount: 45,
    toolCategories: [
      { label: "Campaigns", tools: ["List all campaigns", "Create campaign", "Update campaign", "Pause / enable", "Duplicate campaign (deep copy with all ad sets + ads)", "Get performance insights"] },
      { label: "Ad Sets", tools: ["List ad sets", "Create ad set", "Update ad set", "Pause / enable ad sets", "Update ad set targeting (age, gender, geo, interests, audiences, devices)"] },
      { label: "Ads & Creatives", tools: ["List all ads", "Create ad creative (image/video/carousel)", "Create Dynamic Product Ad (DPA from catalog)", "Create ad", "Update ad", "Pause / enable individual ads", "Get creative details", "Upload creative asset"] },
      { label: "Image & Video Library", tools: ["List all uploaded images", "List all uploaded videos", "Get video performance metrics (completion rate, watch time)"] },
      { label: "Targeting & Audiences", tools: ["Search targeting options", "List saved audiences", "Create custom audience", "Get audience reach estimate (size before creating)", "List Meta Pixels", "List Instagram accounts", "List all ad accounts", "List connected Facebook Pages"] },
      { label: "Analytics & Insights", tools: ["Audience demographic breakdown", "Find wasted spend", "Creative fatigue detection", "Placement performance breakdown"] },
      { label: "Product Catalogs", tools: ["List product catalogs (for Dynamic Product Ads)"] },
      { label: "Lead Generation", tools: ["List lead gen forms", "Create complete lead ad campaign (OUTCOME_LEADS)"] },
      { label: "Conversions", tools: ["List custom conversions", "Create custom conversion"] },
      { label: "Account", tools: ["Get account info & spend", "Get audience insights (demographics)"] },
    ],
    samplePrompts: [
      "Show all campaigns with spend and ROAS for the last 7 days",
      "Which ad sets are spending money but getting zero conversions?",
      "Create a retargeting campaign for website visitors with $100/day budget",
      "Which creatives are showing signs of fatigue? High frequency, declining CTR",
      "Give me a demographic breakdown of who's converting in my top campaign",
      "Duplicate my best-performing campaign and set it to paused",
      "What placements are underperforming? I want to exclude them",
      "List all my active ads with their approval status and click-through rates",
    ],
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
    toolCount: 50,
    toolCategories: [
      { label: "Campaigns", tools: ["List all campaigns", "Get single campaign details", "Create campaign", "Update campaign", "Pause / enable / resume", "Archive campaign", "Clone / duplicate campaign", "Update bid strategy", "Update budget", "Get analytics", "Bulk update status (pause/enable up to 20 campaigns at once)"] },
      { label: "Campaign Groups", tools: ["List campaign groups", "Create campaign group", "Update campaign group", "Pause campaign group", "Get campaign group analytics"] },
      { label: "Creatives", tools: ["List all creatives", "Create sponsored content creative", "Create Carousel Ad (2–10 swipeable cards)", "Create Document Ad (PDF/whitepaper)", "Create Message Ad (InMail)", "Create Conversation Ad (choose-your-path inbox ad)", "Update creative (status/text/CTA)", "Pause / enable creative", "Delete creative", "Duplicate creative", "Analyze creative performance", "Detect creative fatigue", "Get ad (creative)-level analytics", "List uploaded image assets"] },
      { label: "Targeting", tools: ["Search 14 LinkedIn targeting facets (job title, company, industry, seniority, function, company size, geography, skills)", "Set targeting on campaign", "Forecast audience reach & size", "List matched audiences (contact lists, retargeting)"] },
      { label: "Lead Gen & Conversions", tools: ["Create lead gen form", "Get lead form responses", "Create conversion tracking rule", "List conversion rules", "Get conversion insights by campaign"] },
      { label: "Analytics", tools: ["Get account spend summary (total spend, CTR, CPL, ROAS)", "Get demographic report (title, function, seniority, industry, company size, country)", "Audience demographic insights", "Find wasted spend", "Detect creative fatigue", "Company page analytics (follower growth, page views, visitor demographics)"] },
      { label: "Account", tools: ["List all ad accounts", "Get account info", "Get company page info"] },
    ],
    samplePrompts: [
      "Show all LinkedIn campaigns and their CPL for the last 30 days",
      "Which campaigns are spending over $500 with zero conversions?",
      "Create a sponsored content campaign targeting VP-level finance professionals in the US",
      "Which of my creatives are fatiguing? Compare CTR this week vs last week",
      "What's the demographic breakdown of people engaging with my top campaign?",
      "Clone my best campaign and point it at the APAC region",
      "List all my lead gen forms and how many leads each has captured",
      "Search for targeting options for 'Chief Marketing Officer' in the SaaS industry",
    ],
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
    toolCount: 38,
    toolCategories: [
      { label: "Campaigns", tools: ["List all campaigns", "Get single campaign details", "Create campaign", "Create App Promotion campaign (app install/retargeting)", "Update campaign", "Pause / enable", "Get campaign-level performance report", "List all ad accounts"] },
      { label: "Ad Groups", tools: ["List ad groups", "Create ad group", "Pause / enable ad groups", "Search geo location targets"] },
      { label: "Ads (Full Lifecycle)", tools: ["List all ads", "Create in-feed video ad", "Create Spark Ad (boost organic TikTok post)", "Create Carousel Ad (2–10 product image cards)", "Update ad (name, copy, CTA)", "Pause / enable individual ads", "Upload video/image asset", "Creative performance analysis (views, CTR, 6s holds)"] },
      { label: "Video Insights", tools: ["Get detailed video ad insights (play rate, 2s/6s view rate, completion rate 25/50/75/100%, avg watch time, likes/comments/shares)"] },
      { label: "Audiences", tools: ["List custom audiences", "Create custom audience (customer file upload)", "Get audience reach estimate (before launching)", "Get audience insights (age, gender, device breakdown)"] },
      { label: "Asset Library", tools: ["List all creative assets (images + videos with dimensions & size)"] },
      { label: "Pixels & Tracking", tools: ["List TikTok Pixels", "Get account info & balance"] },
      { label: "Analytics", tools: ["Get ad-level performance", "Find wasted spend", "Detect creative fatigue", "Geo performance analysis", "Anomaly detection", "Budget optimization suggestions"] },
    ],
    samplePrompts: [
      "Show all TikTok campaigns and ROAS for the last 14 days",
      "Which ad groups are spending money but getting no conversions?",
      "Create a new campaign for 'summer sale' with $200/day budget targeting 18-35 US users",
      "Detect any creatives with declining engagement — high spend but low CTR",
      "Give me a breakdown of performance by country / region for my top campaign",
      "Why did my CPM spike last Tuesday? Explain the anomaly",
      "Which demographics (age/gender/device) are converting best on my ads?",
      "Suggest how I should redistribute budget across my active campaigns to maximize ROAS",
    ],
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
    toolCount: 7,
    toolCategories: [
      { label: "Campaigns", tools: ["List campaigns", "Create Sponsored Products campaign", "Get performance (spend, sales, ACOS, ROAS)"] },
      { label: "Keywords & Targeting", tools: ["List keywords", "Add keywords (Exact/Phrase/Broad)", "Update bids"] },
      { label: "Optimization", tools: ["Search terms report", "Find wasted spend", "Bid optimization"] },
    ],
    samplePrompts: [
      "Show my Amazon Ads performance and ACOS for the last 30 days",
      "Find search queries wasting money on Amazon with zero sales",
      "Create a Sponsored Products campaign with $50/day budget for wireless earbuds",
      "Optimize keyword bids to keep my target ACOS under 25%",
    ],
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
    toolCount: 3,
    toolCategories: [
      { label: "Placements", tools: ["List sponsored prompt campaigns", "Create sponsored prompt ad", "Target conversational queries"] },
      { label: "Analytics", tools: ["Prompt appearances", "Citation click-through rate", "Assisted conversions"] },
    ],
    samplePrompts: [
      "Show active ChatGPT sponsored responses and citation clicks",
      "Create a sponsored citation unit targeting 'best accounting tool for startups'",
      "What is my assisted conversion rate from ChatGPT prompts this month?",
    ],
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
    toolCount: 4,
    toolCategories: [
      { label: "Campaigns", tools: ["List Microsoft ad accounts", "List search & audience campaigns", "Create Bing search campaign"] },
      { label: "Analytics", tools: ["Performance summary (impressions, clicks, spend, conversions, CPA)"] },
    ],
    samplePrompts: [
      "Show my Microsoft Advertising search performance for the last 30 days",
      "Create a new Bing search campaign targeting United States with $40/day",
      "What is my CPA and conversion rate on Microsoft Audience Network?",
    ],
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
  const [showTools, setShowTools] = useState(false);
  const [showPrompts, setShowPrompts] = useState(false);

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

          {/* Tool count badge and toggle buttons */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200/60 dark:border-blue-800 rounded-md px-2 py-0.5">
              <Wrench className="w-3 h-3 text-blue-600 dark:text-blue-300" />
              {platform.toolCount} tools available
            </span>
            <button
              type="button"
              className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-0.5 font-medium"
              onClick={() => setShowTools(!showTools)}
            >
              {showTools ? "Hide" : "Show"} capabilities
              {showTools ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
            <button
              type="button"
              className="text-xs text-purple-600 dark:text-purple-400 hover:underline flex items-center gap-1 font-medium ml-auto"
              onClick={() => setShowPrompts(!showPrompts)}
            >
              <MessageSquare className="w-3 h-3" />
              {showPrompts ? "Hide" : "Show"} prompts
              {showPrompts ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>
          </div>

          {/* Tools by category — collapsible */}
          {showTools && (
            <div className="rounded-xl border border-border bg-muted/50 p-3 space-y-2.5 text-xs">
              {platform.toolCategories.map((cat) => (
                <div key={cat.label}>
                  <p className="text-[11px] font-bold text-foreground mb-1">{cat.label}</p>
                  <div className="flex flex-wrap gap-1">
                    {cat.tools.map((t) => (
                      <span key={t} className="text-[10px] bg-card border border-border rounded-md px-2 py-0.5 text-muted-foreground">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Sample prompts — collapsible */}
          {showPrompts && (
            <div className="rounded-xl border border-purple-200/80 dark:border-purple-900/60 bg-purple-50/40 dark:bg-purple-950/20 p-3 space-y-2">
              <p className="text-[10px] font-bold text-purple-700 dark:text-purple-300 flex items-center gap-1 mb-1 uppercase tracking-wider">
                <Sparkles className="w-3 h-3" />
                Suggested AI Agent Prompts
              </p>
              {platform.samplePrompts.map((prompt, i) => (
                <p key={i} className="text-[11px] text-purple-900 dark:text-purple-200 bg-card border border-purple-100 dark:border-purple-800/60 rounded-lg px-2.5 py-1.5 leading-snug">
                  &ldquo;{prompt}&rdquo;
                </p>
              ))}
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
            {PLATFORMS.map((p) => {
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

      {/* A platform connected with someone else's login: offer to switch to the signed-in person's own login. */}
      {(data?.connectedAccounts ?? []).filter((a: any) => {
        const mine = String(data?.user?.name ?? "").toLowerCase().split(/\s+/).filter((w: string) => w.length > 1);
        const theirs = String(a.accountName ?? "").toLowerCase().split(/\s+/).filter((w: string) => w.length > 1);
        return mine.length > 0 && theirs.length > 0 && !theirs.some((w: string) => mine.includes(w));
      }).map((a: any) => {
        const p = PLATFORMS.find((x) => x.id === a.platform);
        return (
          <div key={`other-${a.platform}`} className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm sm:flex-row sm:items-center">
            <div className="flex-1">
              <div className="font-semibold text-foreground">{p?.name ?? a.platform} uses {a.accountName}'s login, not yours</div>
              <p className="mt-0.5 text-muted-foreground">
                To use your own login: first check that your Google / Meta login can see your ad accounts, then click the button and choose <b>your</b> account.
                {" "}{a.accountName}'s login keeps working until your sign-in succeeds.
              </p>
            </div>
            {p && <Button className="shrink-0" onClick={() => handleConnect(p.connectPath, p.name)}>Switch to my login</Button>}
          </div>
        );
      })}

      {(data?.connectedAccounts ?? []).filter((a: any) => a.switchedOff).map((a: any) => (
        <div key={a.platform} className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
          <span className="font-semibold">{PLATFORMS.find((p) => p.id === a.platform)?.name ?? a.platform} is switched off.</span>
          <span>Its app keys were removed in Admin → Integrations, so the AI, campaigns, sync and performance don't use it. Your login is kept: add the keys back to switch it on again (no reconnect needed).</span>
        </div>
      ))}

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
        ) : PLATFORMS.map((platform) => {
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

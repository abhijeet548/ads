import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/auth";
import { DigitalRubixLogo } from "@/components/digital-rubix-logo";
import {
  LayoutDashboard,
  BarChart3,
  Globe,
  Sparkles,
  Link2,
  Brain,
  MessageSquare,
  Zap,
  CreditCard,
  Settings,
  BookOpen,
  Shield,
  Search,
  Moon,
  Sun,
  Menu,
  X,
  ChevronDown,
  ChevronRight,
  Info,
  Server,
  Activity,
  Users,
  DollarSign,
  Sliders,
  Bell,
  Key,
  LifeBuoy,
  Tag,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useTheme } from "@/hooks/use-theme";
import { PasswordDialog } from "@/components/password-dialog";
import { CommandPalette } from "@/components/command-palette";
import { NotificationsPopover } from "@/components/notifications-popover";
import { PageGuideButton, PageGuideCard } from "@/components/page-guide";
import { UserMenu } from "@/components/user-menu";

interface NavSubItem {
  name: string;
  href: string;
  info: string;
}

interface NavGroup {
  id: string;
  name: string;
  icon: any;
  info: string;
  href?: string;
  items?: NavSubItem[];
  badge?: string;
  adminOnly?: boolean;
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: "start",
    name: "Work",
    icon: Sparkles,
    info: "Everything starts with the chat: ask, create, change or optimise. Campaigns are built PAUSED; you switch them on in your ad account.",
    items: [
      { name: "Ads Assistant", href: "/chat", info: "Talk to the AI: make, change or optimise campaigns, ask about results. Attach photos, videos, PDFs or Excel." },
      { name: "Campaigns", href: "/factory", info: "Everything the AI built or manages: what needs you, what is being built, what is live" },
      { name: "Performance", href: "/dashboard", info: "Spend, clicks and leads across your ad accounts" },
      { name: "Account status", href: "/account-status", info: "Active, suspended, cancelled Google Ads accounts per MCC, and a dated + timed log of every change (today, last 7 days, any dates)" },
      { name: "Library", href: "/library", info: "Photos, videos and files for ads, by project. Attach new ones right in the chat." },
    ],
  },
  {
    id: "appeals",
    name: "Appeals",
    icon: LifeBuoy,
    info: "Suspended Google Ads accounts: which to appeal first, a ready appeal for each, and the results",
    items: [
      { name: "To appeal", href: "/appeals", info: "Suspended accounts with no appeal yet, the most important first" },
      { name: "In progress", href: "/appeals/progress", info: "Appeals being prepared, ready, sent and waiting, or rejected" },
      { name: "Report", href: "/appeals/report", info: "Prepared, sent, won and rejected, per MCC; CSV" },
    ],
  },
  {
    id: "landing-pages",
    name: "Landing pages",
    icon: Tag,
    info: "Landing pages of live Google Ads ads that miss the lead tag, with the code to fix them",
    items: [
      { name: "Overview", href: "/landing-pages", info: "The result of the last check and what to do" },
      { name: "Pages to fix", href: "/landing-pages/fix", info: "Pages that need the tag, by website, with the code to copy" },
      { name: "Report", href: "/landing-pages/report", info: "Per Google Ads account and MCC, and what was fixed" },
      { name: "All pages", href: "/landing-pages/all", info: "Every checked page with its result and reason" },
      { name: "Setup", href: "/landing-pages/setup", info: "Google Cloud access, websites, start a new check" },
    ],
  },
  {
    id: "ad-networks",
    name: "Setup",
    icon: Globe,
    info: "Connect ad accounts, teach the AI your rules, add your team",
    items: [
      { name: "Ad accounts", href: "/connections", info: "Connect Google, Meta and other ad accounts, pick which accounts the AI works on" },
      { name: "AI rules & memory", href: "/skills", info: "Your business rules the AI always follows" },
      { name: "Team", href: "/team", info: "Add employees who use the panel on your connected ad accounts" },
    ],
  },
  {
    id: "workspace",
    name: "Account",
    icon: Settings,
    info: "Your login and help",
    items: [
      { name: "My account", href: "/settings", info: "Name, password and security" },
      { name: "Help", href: "/docs", info: "Step-by-step guides" },
    ],
  },
  {
    id: "intelligence",
    name: "Advanced",
    icon: Brain,
    info: "For experts: use the panel from other AI apps, ready-made prompts",
    items: [
      { name: "Use from Claude / ChatGPT", href: "/setup", info: "Connect Claude, ChatGPT, Cursor or Gemini to your ad accounts" },
      { name: "Prompt library", href: "/prompts", info: "Ready-made instructions you can paste into the chat" },
    ],
  },
  {
    id: "admin-hub",
    name: "Administration",
    icon: Shield,
    info: "Super admin console: users, integrations, reports, tools, logs",
    adminOnly: true,
    href: "/admin",
  },
];

function getBreadcrumb(path: string, searchStr?: string): { section: string; title: string } {
  if (path.startsWith("/admin")) {
    const query = searchStr !== undefined ? searchStr : (typeof window !== "undefined" ? window.location.search : "");
    const tabMatch = new URLSearchParams(query).get("tab");
    const PLAIN: Record<string, string> = { "payment-settings": "Payment setup", integrations: "Keys & integrations", "looker-templates": "Report templates",
      "tool-calls": "Activity log", "mcp-tools": "AI tools list", "asset-library": "Images & files", "token-expiry": "Login expiry", "campaign-log": "Campaign log" };
    const tabName = tabMatch
      ? PLAIN[tabMatch] ?? tabMatch.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : "Overview";
    return { section: "Administration", title: tabName };
  }
  const crumbs: [string, string, string][] = [
    ["/appeals/progress", "Appeals", "In progress"], ["/appeals/report", "Appeals", "Report"], ["/appeals", "Appeals", "To appeal"],
    ["/landing-pages/fix", "Landing pages", "Pages to fix"], ["/landing-pages/report", "Landing pages", "Report"], ["/landing-pages/all", "Landing pages", "All pages"],
    ["/landing-pages/setup", "Landing pages", "Setup"], ["/landing-pages", "Landing pages", "Overview"],
    ["/dashboard", "Work", "Performance"], ["/factory", "Work", "Campaigns"], ["/chat", "Work", "Ads Assistant"], ["/library", "Work", "Library"],
    ["/connections", "Setup", "Ad accounts"], ["/account-status", "Work", "Account status"], ["/skills", "Setup", "AI rules & memory"], ["/team", "Setup", "Team"],
    ["/settings", "Account", "My account"], ["/docs", "Account", "Help"],
    ["/prompts", "Advanced", "Prompt library"], ["/setup", "Advanced", "Use from Claude / ChatGPT"],
  ];
  const hit = crumbs.find(([p]) => path.startsWith(p));
  if (hit) return { section: hit[1], title: hit[2] };
  return { section: "Workspace", title: "Digital Rubix Ads" };
}

function SidebarToggleButton({
  collapsed,
  onToggle,
  className,
}: {
  collapsed: boolean;
  onToggle: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        "w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-2xs shrink-0",
        className
      )}
      title={collapsed ? "Expand sidebar ( [ )" : "Collapse sidebar ( [ )"}
      aria-label="Toggle sidebar"
    >
      <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <path d="M9 3v18" />
        {collapsed ? <path d="m14 9 3 3-3 3" /> : <path d="m16 15-3-3 3-3" />}
      </svg>
    </button>
  );
}

export function Layout({ children }: { children: React.ReactNode }) {
  const [location, navigate] = useLocation();
  const { user, signOut } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const mainRef = useRef<HTMLElement>(null);

  // Reset main content scroll to top on navigation
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [location]);

  // Collapsible sidebar state (persisted)
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("dr_sidebar_collapsed") === "true" || localStorage.getItem("adspirer_sidebar_collapsed") === "true";
  });

  // Mobile drawer state
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Command palette & password modal states
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);

  // Synchronized search string for real-time query parameter tracking
  const [currentSearch, setCurrentSearch] = useState(() =>
    typeof window !== "undefined" ? window.location.search : ""
  );

  useEffect(() => {
    const syncSearch = () => {
      setCurrentSearch(window.location.search);
    };
    window.addEventListener("popstate", syncSearch);
    window.addEventListener("locationchange", syncSearch);
    return () => {
      window.removeEventListener("popstate", syncSearch);
      window.removeEventListener("locationchange", syncSearch);
    };
  }, []);

  // Determine active group based on current route
  const getActiveGroupId = (path: string) => {
    if (path.startsWith("/admin")) return "admin-hub";
    if (path.startsWith("/onboarding") || path.startsWith("/connections") || path.startsWith("/skills") || path.startsWith("/team")) return "ad-networks";
    if (path.startsWith("/prompts") || path.startsWith("/setup")) return "intelligence";
    if (path.startsWith("/settings") || path.startsWith("/docs")) return "workspace";
    if (path.startsWith("/appeals")) return "appeals";
    if (path.startsWith("/landing-pages")) return "landing-pages";
    return "start";
  };

  // All accordion groups OPEN by default (matches Leads Rubix standard)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    start: true,
    analytics: true,
    "ad-networks": true,
    intelligence: false,
    workspace: true,
    "admin-hub": true,
  });

  // Keep active group open when navigating
  useEffect(() => {
    const active = getActiveGroupId(location);
    setExpandedGroups((prev) => ({ ...prev, [active]: true }));
  }, [location]);

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const toggleSidebar = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("dr_sidebar_collapsed", String(next));
      return next;
    });
  };

  // Announcements query
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("dr_dismissed_announcements") ?? "[]");
    } catch {
      return [];
    }
  });

  // Bell: campaigns to review, failed builds, AI steps waiting, expiring connections, team announcements.
  const { data: annData } = useQuery({
    queryKey: ["user", "notifications"],
    queryFn: () => fetch("/api/user/notifications", { credentials: "include" }).then((r) => (r.ok ? r.json() : { notifications: [] })),
    enabled: !!user,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });

  // "Needs you" count for the Campaigns item: built and waiting for a check, missing input, or a problem.
  const { data: statsData } = useQuery<{ runs?: Record<string, number> }>({
    queryKey: ["agentic-stats"],
    queryFn: () => fetch("/api/agentic/stats", { credentials: "include" }).then((r) => (r.ok ? r.json() : {})),
    enabled: !!user,
    refetchInterval: 60_000,
  });
  const needsYou = ["awaiting_review", "needs_input", "failed"].reduce((n, k) => n + (statsData?.runs?.[k] ?? 0), 0);

  const { data: meData } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
    enabled: !!user,
  });

  // Connections that need a manual reconnect soon (e.g. Meta, ~60-day tokens): warn 14 days ahead.
  const PLATFORM_NAMES: Record<string, string> = { meta_ads: "Meta Ads", google_ads: "Google Ads", linkedin_ads: "LinkedIn Ads", tiktok_ads: "TikTok Ads", amazon_ads: "Amazon Ads", microsoft_ads: "Microsoft Ads" };
  const reconnectSoon = ((meData?.connectedAccounts ?? []) as Array<{ platform: string; reconnectBy: string | null }>)
    .filter((a) => a.reconnectBy && new Date(a.reconnectBy).getTime() - Date.now() < 14 * 86_400_000)
    .map((a) => ({ name: PLATFORM_NAMES[a.platform] ?? a.platform, when: new Date(a.reconnectBy!), days: Math.ceil((new Date(a.reconnectBy!).getTime() - Date.now()) / 86_400_000) }));

  const announcements = ((annData?.notifications ?? []) as Array<{ id: string; title: string; message: string; type: string; href?: string; createdAt?: string }>).filter(
    (a) => !dismissedIds.includes(a.id)
  );

  const dismissAnnouncement = (id: string) => {
    const next = [...dismissedIds, id];
    setDismissedIds(next);
    try {
      localStorage.setItem("dr_dismissed_announcements", JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const handleSignOut = async () => {
    await signOut();
    window.location.href = "/";
  };

  const isAdmin = user?.isAdmin === true;
  // Team members see the pages their role / permissions allow (Team page). The server checks every action anyway.
  const isMember = !!user?.teamRole && user.teamRole !== "owner";
  const { data: me } = useQuery<{ perms?: string[] }>({ queryKey: ["assistant-me"], queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(), staleTime: 300_000, enabled: !!user });
  const perms = new Set(me?.perms ?? []);
  const PAGE_PERM: Record<string, string | null> = {
    "/chat": "chat", "/factory": "campaigns.view", "/dashboard": "performance.view", "/account-status": "accountStatus.view",
    "/skills": "aiRules.edit", "/team": "team.manage", "/appeals": "accountStatus.view", "/appeals/progress": "accountStatus.view", "/appeals/report": "accountStatus.view",
    "/landing-pages": "landingTags.use", "/landing-pages/fix": "landingTags.use", "/landing-pages/report": "landingTags.use", "/landing-pages/all": "landingTags.use", "/landing-pages/setup": "landingTags.use", "/setup": "connector.use", "/library": null, "/prompts": null, "/settings": null, "/docs": null,
  };
  const memberSees = (href: string) => href in PAGE_PERM && (PAGE_PERM[href] === null || perms.has(PAGE_PERM[href]!));
  const navGroups = NAV_GROUPS
    .filter((g) => !g.adminOnly || isAdmin)
    .map((g) => (isMember ? { ...g, items: g.items?.filter((i) => memberSees(i.href)) } : g))
    .filter((g) => !isMember || (g.items && g.items.length > 0));
  const breadcrumb = getBreadcrumb(location, currentSearch);
  // The one sidebar item for this page: the longest link that matches (so "/appeals/report" lights "Report", not "To appeal").
  const bestHref = (items?: { href: string }[]) => (items ?? []).map((i) => i.href)
    .filter((h) => location === h || (h !== "/dashboard" && location.startsWith(h))).sort((a, b) => b.length - a.length)[0];

  return (
    <TooltipProvider delayDuration={200}>
      <div className="h-screen w-full bg-background flex antialiased selection:bg-blue-500/20 text-foreground transition-colors overflow-hidden">
        {/* ========================================================= */}
        {/* DESKTOP & MOBILE SIDEBAR                                  */}
        {/* ========================================================= */}
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-50 h-screen bg-card border-r border-border flex flex-col transition-all duration-200 ease-in-out shadow-xs",
            // Width variations based on collapsed state on desktop (272px gives ample room for labels + badges)
            isCollapsed ? "lg:w-[72px]" : "lg:w-[272px]",
            // Mobile drawer variations
            mobileDrawerOpen ? "translate-x-0 w-[272px]" : "-translate-x-full lg:translate-x-0"
          )}
        >
          {/* Sidebar Top Header */}
          <div className="flex items-center justify-between h-16 px-4 border-b border-border shrink-0">
            {!isCollapsed || mobileDrawerOpen ? (
              <div className="flex items-center justify-between w-full">
                <Link href="/chat" className="flex items-center gap-2.5 group">
                  <DigitalRubixLogo size="md" />
                </Link>

                <div className="flex items-center gap-1">
                  <SidebarToggleButton
                    collapsed={isCollapsed}
                    onToggle={toggleSidebar}
                    className="hidden lg:flex"
                  />
                  <button
                    className="lg:hidden text-muted-foreground hover:text-foreground p-1 rounded-md"
                    onClick={() => setMobileDrawerOpen(false)}
                    aria-label="Close menu"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            ) : (
              // Centered Icon Button in Collapsed Mode (Matches Reference Image 2)
              <div className="w-full flex items-center justify-center">
                <SidebarToggleButton
                  collapsed={isCollapsed}
                  onToggle={toggleSidebar}
                />
              </div>
            )}
          </div>

          {/* Navigation Area */}
          <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-4">
            {navGroups.map((group) => {
              const isGroupExpanded = expandedGroups[group.id] ?? false;
              const hasSubItems = Boolean(group.items && group.items.length > 0);

              const isDirectLinkActive = Boolean(
                group.href && (
                  group.href === "/admin"
                    ? location.startsWith("/admin")
                    : location === group.href || (group.href !== "/dashboard" && location.startsWith(group.href))
                )
              );

              // Check if any sub-item is active (excluding admin hub where Administration is the root link)
              const hasActiveChild = isDirectLinkActive || (!location.startsWith("/admin") && Boolean(group.items?.some((item) => {
                return location === item.href || (item.href !== "/dashboard" && location.startsWith(item.href));
              })));

              // ==========================================
              // COLLAPSED VIEW (MINI-SIDEBAR, Image 2)
              // ==========================================
              if (isCollapsed && !mobileDrawerOpen) {
                return (
                  <div key={group.id} className="flex flex-col items-center">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => {
                            if (group.href) {
                              navigate(group.href);
                            } else if (hasSubItems && group.items && group.items[0]) {
                              navigate(group.items[0].href);
                            }
                          }}
                          className={cn(
                            "w-11 h-11 rounded-2xl flex items-center justify-center transition-all duration-200",
                            hasActiveChild
                              ? "bg-blue-50 text-blue-600 dark:bg-blue-950/70 dark:text-blue-400 font-bold shadow-2xs"
                              : "text-muted-foreground hover:text-foreground hover:bg-muted"
                          )}
                        >
                          <group.icon className="w-5 h-5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={12} className="p-2 max-w-xs text-xs">
                        <p className="font-semibold">{group.name}</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">{group.info}</p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                );
              }

              // ==========================================
              // DIRECT LINK (NO SUB-ITEMS, e.g. Administration)
              // ==========================================
              if (!hasSubItems && group.href) {
                return (
                  <div key={group.id} className="space-y-1">
                    <div
                      className={cn(
                        "flex items-center justify-between px-2.5 py-2 rounded-xl group/header transition-all",
                        isDirectLinkActive
                          ? "bg-blue-50/80 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 shadow-2xs font-semibold"
                          : "text-foreground/85 hover:bg-muted"
                      )}
                    >
                      <Link
                        href={group.href}
                        onClick={(e: React.MouseEvent) => {
                          setMobileDrawerOpen(false);
                          if (group.href?.startsWith("/docs")) { e.preventDefault(); window.open(group.href, "_blank", "noopener"); }
                        }}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                      >
                        <group.icon
                          className={cn(
                            "w-[18px] h-[18px] shrink-0 transition-colors",
                            isDirectLinkActive ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground"
                          )}
                        />
                        <span
                          className={cn(
                            "text-[13.5px] truncate",
                            isDirectLinkActive ? "font-semibold" : "font-medium"
                          )}
                        >
                          {group.name}
                        </span>
                        {group.badge && (
                          <span
                            className={cn(
                              "text-[10px] font-bold rounded-full px-1.5 py-0.2 shrink-0 leading-none",
                              isDirectLinkActive
                                ? "bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300"
                                : "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                            )}
                          >
                            {group.badge}
                          </span>
                        )}
                      </Link>

                      <div className="flex items-center gap-1 shrink-0">
                        {/* Info Tooltip (i) */}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              className={cn(
                                "p-1 cursor-help transition-colors rounded",
                                isDirectLinkActive
                                  ? "text-blue-400 hover:text-blue-600"
                                  : "text-muted-foreground hover:text-foreground"
                              )}
                              aria-label={`About ${group.name}`}
                            >
                              <Info className="w-3.5 h-3.5" />
                            </span>
                          </TooltipTrigger>
                          <TooltipContent side="right" className="max-w-xs text-xs">
                            <p className="font-semibold">{group.name}</p>
                            <p className="text-[11px] text-muted-foreground mt-0.5">{group.info}</p>
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </div>
                  </div>
                );
              }

              // ==========================================
              // EXPANDED VIEW (FULL TREE ACCORDION, Image 1)
              // ==========================================
              return (
                <div key={group.id} className="space-y-1">
                  {/* Category Header with Chevron and Info Tooltip (i) */}
                  <div
                    className={cn(
                      "flex items-center justify-between px-2.5 py-2 rounded-xl group/header transition-all",
                      hasActiveChild
                        ? "bg-blue-50/80 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400 shadow-2xs font-semibold"
                        : "text-foreground/85 hover:bg-muted"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                    >
                      <group.icon
                        className={cn(
                          "w-[18px] h-[18px] shrink-0 transition-colors",
                          hasActiveChild ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground"
                        )}
                      />
                      <span
                        className={cn(
                          "text-[13.5px] truncate",
                          hasActiveChild ? "font-semibold" : "font-medium"
                        )}
                      >
                        {group.name}
                      </span>
                      {group.badge && (
                        <span className="text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 rounded-full px-1.5 py-0.2 shrink-0 leading-none">
                          {group.badge}
                        </span>
                      )}
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {/* Info Tooltip (i) matching Reference Image 1 */}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span
                            className={cn(
                              "p-1 cursor-help transition-colors rounded",
                              hasActiveChild
                                ? "text-blue-400 hover:text-blue-600"
                                : "text-muted-foreground hover:text-foreground"
                            )}
                            aria-label={`About ${group.name}`}
                          >
                            <Info className="w-3.5 h-3.5" />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-xs text-xs">
                          <p className="font-semibold">{group.name}</p>
                          <p className="text-[11px] text-muted-foreground mt-0.5">{group.info}</p>
                        </TooltipContent>
                      </Tooltip>

                      {/* Expand / Collapse Chevron */}
                      {hasSubItems && (
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.id)}
                          className={cn(
                            "p-1 transition-colors rounded",
                            hasActiveChild
                              ? "text-blue-600 dark:text-blue-400"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {isGroupExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Sub-items with Branch Connector Line (Tree style) */}
                  {hasSubItems && isGroupExpanded && (
                    <div className="mt-1 space-y-0.5 pl-3.5 border-l border-border ml-4.5">
                      {group.items?.map((item) => {
                        const tabMatch = new URLSearchParams(currentSearch).get("tab");
                        const isTabActive = item.href.includes("?tab=")
                          ? location.startsWith("/admin") && tabMatch === item.href.split("?tab=")[1]
                          : item.href === "/admin"
                          ? location === "/admin" && !tabMatch
                          : bestHref(group.items) === item.href;

                        return (
                          <div
                            key={item.name}
                            className="flex items-center justify-between group/item rounded-lg pr-1"
                          >
                            <Link
                              href={item.href}
                              target={item.href.startsWith("/docs") ? "_blank" : undefined}
                              rel={item.href.startsWith("/docs") ? "noopener" : undefined}
                              onClick={(e: React.MouseEvent) => {
                                setMobileDrawerOpen(false);
                                // Help is a public page: from inside the panel it opens in a new tab.
                                if (item.href.startsWith("/docs")) { e.preventDefault(); window.open(item.href, "_blank", "noopener"); return; }
                                if (item.href.includes("?tab=")) {
                                  setTimeout(() => {
                                    window.dispatchEvent(new Event("locationchange"));
                                    window.dispatchEvent(new Event("popstate"));
                                  }, 15);
                                }
                              }}
                              className={cn(
                                "flex items-center gap-2 flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-[12.5px] transition-colors leading-relaxed",
                                isTabActive
                                  ? "text-blue-600 dark:text-blue-400 font-semibold bg-blue-50/50 dark:bg-blue-950/40"
                                  : "text-muted-foreground font-normal hover:text-foreground hover:bg-muted"
                              )}
                            >
                              <span className="truncate">{item.name}</span>
                              {item.href === "/factory" && needsYou > 0 && (
                                <span title={`${needsYou} need you: check, decide or fix`} className="ml-auto shrink-0 rounded-full bg-amber-100 px-1.5 text-[10px] font-bold leading-4 text-amber-900 dark:bg-amber-950 dark:text-amber-200">{needsYou}</span>
                              )}
                            </Link>

                            {/* Sub-item Info Tooltip (i) */}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  className="p-1 text-muted-foreground/60 hover:text-foreground opacity-0 group-hover/item:opacity-100 transition-opacity cursor-help"
                                  aria-label={`About ${item.name}`}
                                >
                                  <Info className="w-3.5 h-3.5" />
                                </span>
                              </TooltipTrigger>
                              <TooltipContent side="right" className="max-w-xs text-xs">
                                <p className="font-semibold">{item.name}</p>
                                <p className="text-[11px] text-muted-foreground mt-0.5">{item.info}</p>
                              </TooltipContent>
                            </Tooltip>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Sidebar Bottom Production Status Bar (Matches Reference Image 1 & 2) */}
          <div className="p-3 border-t border-border bg-muted/50 shrink-0">
            {!isCollapsed || mobileDrawerOpen ? (
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="text-[11px] text-muted-foreground font-medium">Panel online</span>
                </div>
                <span className="text-[10px] text-muted-foreground">v1.0.1</span>
              </div>
            ) : (
              <div className="flex items-center justify-center">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" title="Panel online" />
              </div>
            )}
          </div>
        </aside>

        {/* Mobile Backdrop */}
        {mobileDrawerOpen && (
          <div
            className="fixed inset-0 z-40 bg-zinc-950/40 backdrop-blur-xs lg:hidden"
            onClick={() => setMobileDrawerOpen(false)}
          />
        )}

        {/* ========================================================= */}
        {/* MAIN APP CONTAINER                                        */}
        {/* ========================================================= */}
        <div
          className={cn(
            "flex-1 flex flex-col h-screen min-w-0 overflow-hidden transition-all duration-200 ease-in-out",
            isCollapsed ? "lg:ml-[72px]" : "lg:ml-[272px]"
          )}
        >
          {/* Top Header / App Bar (Fixed at top of main column) */}
          <header className="h-16 shrink-0 border-b border-border bg-card backdrop-blur-md z-30 flex items-center justify-between px-4 sm:px-6 lg:px-8 transition-colors">
            {/* Left Header Controls: Mobile Menu Button + Breadcrumb */}
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <button
                className="lg:hidden p-2 rounded-xl border border-border text-muted-foreground hover:bg-muted"
                aria-label="Open mobile menu"
                onClick={() => setMobileDrawerOpen(true)}
              >
                <Menu className="w-5 h-5" />
              </button>

              {/* 3-Tier Breadcrumb (Matches Reference Image 3: Home > Section > Title) */}
              <nav className="flex items-center gap-2 text-[13px] text-muted-foreground font-medium truncate">
                {/* Phones show only the page name (there is no room for "Home ›"). */}
                <Link href="/chat" className="hidden sm:inline hover:text-foreground transition-colors">
                  Home
                </Link>
                <ChevronRight className="w-3 h-3 text-muted-foreground/60 shrink-0 hidden sm:inline" />
                <span className="hidden sm:inline text-muted-foreground">
                  {breadcrumb.section}
                </span>
                <ChevronRight className="w-3 h-3 text-muted-foreground/60 shrink-0 hidden sm:inline" />
                <span className="font-semibold text-foreground text-[13.5px] truncate">
                  {breadcrumb.title}
                </span>
              </nav>
            </div>

            {/* Right Header Controls: Search + Dark Mode + Notifications + User Menu */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {/* Search Bar with ⌘K Badge (Matches Reference Image 3) */}
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="hidden lg:flex items-center gap-2.5 h-9 w-52 xl:w-72 2xl:w-80 px-3 rounded-xl bg-muted/50 border border-border text-muted-foreground hover:border-primary/40 hover:text-foreground transition-all text-xs"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 text-left truncate">Search...</span>
                <kbd className="hidden lg:inline-flex items-center gap-0.5 text-[10px] font-mono font-medium text-muted-foreground bg-card border border-border rounded px-1.5 py-0.5">
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="lg:hidden w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:bg-muted shrink-0"
                aria-label="Search"
              >
                <Search className="w-4 h-4" />
              </button>

              <PageGuideButton />

              {/* Theme Toggle (🌙 / ☀️ Button, Matches Reference Image 3) */}
              <button
                type="button"
                onClick={toggleTheme}
                className="w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-2xs"
                title={isDark ? "Switch to light mode" : "Switch to dark mode"}
                aria-label="Toggle theme"
              >
                {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* Notification Center Popover */}
              <NotificationsPopover
                announcements={announcements}
                onDismiss={dismissAnnouncement}
              />

              {/* User Profile Popover (Matches Reference Image 3 & 4) */}
              {user && (
                <UserMenu
                  user={user}
                  onSignOut={handleSignOut}
                  onOpenPassword={() => setPasswordDialogOpen(true)}
                />
              )}
            </div>
          </header>

          {/* Content Area - Scrollable Full width responsive container */}
          <main ref={mainRef} className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 w-full min-w-0">
            {reconnectSoon.map((r) => (
              <div key={r.name} role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                <span className="flex-1 min-w-[200px]">
                  {r.days <= 0
                    ? <>Your <b>{r.name}</b> connection has expired. Reconnect it so campaigns and chat keep working.</>
                    : <>Your <b>{r.name}</b> connection expires on <b>{r.when.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</b> ({r.days} day{r.days === 1 ? "" : "s"}). Reconnect it before then so campaigns and chat keep working.</>}
                </span>
                <Link href="/connections" className="rounded-md bg-amber-500 px-3 py-1.5 font-semibold text-zinc-950 hover:bg-amber-400">Reconnect</Link>
              </div>
            ))}
            <PageGuideCard />
            {children}
          </main>
        </div>

        {/* ========================================================= */}
        {/* GLOBAL MODALS                                             */}
        {/* ========================================================= */}
        <CommandPalette
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          isAdmin={isAdmin}
          onlyPages={isMember ? new Set(Object.keys(PAGE_PERM).filter(memberSees)) : undefined}
        />

        <PasswordDialog
          open={passwordDialogOpen}
          onOpenChange={setPasswordDialogOpen}
        />
      </div>
    </TooltipProvider>
  );
}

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
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useTheme } from "@/hooks/use-theme";
import { PasswordDialog } from "@/components/password-dialog";
import { CommandPalette } from "@/components/command-palette";
import { NotificationsPopover } from "@/components/notifications-popover";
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
    name: "Start here",
    icon: Sparkles,
    info: "Make and manage ads: chat with the assistant, then check in the Factory and switch on in Google Ads / Meta",
    items: [
      { name: "Ads Assistant (chat)", href: "/chat", info: "Create, change and optimize campaigns by chatting; attach images, PDFs, Excel" },
      { name: "Campaign Factory", href: "/factory", info: "Review queue, progress and approvals for every campaign" },
    ],
  },
  {
    id: "analytics",
    name: "Analytics & Overview",
    icon: LayoutDashboard,
    info: "Real-time cross-platform metrics, tool usage, and Looker Studio dashboards",
    items: [
      { name: "Executive Dashboard", href: "/dashboard", info: "Real-time tool quota, platform connectivity, and ad metrics" },
      { name: "Looker Studio Hub", href: "/admin?tab=looker-templates", info: "One-click pre-wired Looker Studio executive reporting" },
    ],
  },
  {
    id: "ad-networks",
    name: "Ad Networks",
    icon: Globe,
    info: "7 live advertising networks with 253 operational MCP tools",
    items: [
      { name: "Onboarding Wizard", href: "/onboarding", info: "Connect Google, Meta, LinkedIn, TikTok, Amazon, ChatGPT, and Microsoft" },
      { name: "Connected Accounts", href: "/connections", info: "Manage OAuth tokens, switch ad accounts, and check API health" },
      { name: "MCP Tools Directory", href: "/admin?tab=mcp-tools", info: "Explore all 253 live ad operations tools" },
    ],
  },
  {
    id: "intelligence",
    name: "Agent Intelligence",
    icon: Brain,
    info: "Define custom brand rules, prompt suites, and AI client connectors",
    items: [
      { name: "Agent Skills & Rules", href: "/skills", info: "Custom business rules and system prompt memory" },
      { name: "Production Prompts", href: "/prompts", info: "Ready-to-use prompt templates for search, budget, and creatives" },
      { name: "AI Client Setup", href: "/setup", info: "Connect Claude, Cursor, ChatGPT, Windsurf, or Gemini CLI" },
    ],
  },
  {
    id: "workspace",
    name: "Workspace Settings",
    icon: Settings,
    info: "Manage account quotas, user security, and documentation",
    items: [
      { name: "Subscription & Billing", href: "/billing", info: "Monthly tool quota, plans, and Stripe self-service portal" },
      { name: "Team", href: "/team", info: "Add employees who use the panel on your connected ad accounts" },
      { name: "Account Settings", href: "/settings", info: "Profile identity, password change, and security" },
      { name: "Documentation", href: "/docs", info: "Comprehensive setup guides and API references" },
    ],
  },
  {
    id: "admin-hub",
    name: "Administration",
    icon: Shield,
    info: "Super admin management console with 12 operational subsystems",
    adminOnly: true,
    badge: "12",
    href: "/admin",
  },
];

function getBreadcrumb(path: string, searchStr?: string): { section: string; title: string } {
  if (path.startsWith("/admin")) {
    const query = searchStr !== undefined ? searchStr : (typeof window !== "undefined" ? window.location.search : "");
    const tabMatch = new URLSearchParams(query).get("tab");
    const tabName = tabMatch
      ? tabMatch.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      : "Overview";
    return { section: "Administration", title: tabName };
  }
  if (path.startsWith("/dashboard")) return { section: "Analytics", title: "Executive Dashboard" };
  if (path.startsWith("/onboarding")) return { section: "Ad Networks", title: "Onboarding Wizard" };
  if (path.startsWith("/connections")) return { section: "Ad Networks", title: "Connected Accounts" };
  if (path.startsWith("/factory")) return { section: "Start here", title: "Campaign Factory" };
  if (path.startsWith("/chat")) return { section: "Start here", title: "Ads Assistant" };
  if (path.startsWith("/team")) return { section: "Workspace", title: "Team" };
  if (path.startsWith("/skills")) return { section: "Agent Intelligence", title: "Agent Skills & Rules" };
  if (path.startsWith("/prompts")) return { section: "Agent Intelligence", title: "Production Prompts" };
  if (path.startsWith("/setup")) return { section: "Agent Intelligence", title: "AI Client Setup" };
  if (path.startsWith("/billing")) return { section: "Workspace", title: "Subscription & Billing" };
  if (path.startsWith("/settings")) return { section: "Workspace", title: "Account Settings" };
  if (path.startsWith("/docs")) return { section: "Workspace", title: "Documentation" };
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
        "w-9 h-9 rounded-xl border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors shadow-2xs shrink-0",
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
    if (path.startsWith("/onboarding") || path.startsWith("/connections")) return "ad-networks";
    if (path.startsWith("/factory") || path.startsWith("/chat")) return "start";
    if (path.startsWith("/skills") || path.startsWith("/prompts") || path.startsWith("/setup")) return "intelligence";
    if (path.startsWith("/billing") || path.startsWith("/team") || path.startsWith("/settings") || path.startsWith("/docs")) return "workspace";
    return "analytics";
  };

  // All accordion groups OPEN by default (matches Leads Rubix standard)
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    start: true,
    analytics: true,
    "ad-networks": true,
    intelligence: true,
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

  const { data: annData } = useQuery({
    queryKey: ["user", "announcements"],
    queryFn: () => fetch("/api/user/announcements", { credentials: "include" }).then((r) => r.json()),
    enabled: !!user,
    staleTime: 60_000,
  });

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

  const announcements = ((annData?.announcements ?? []) as Array<{ id: string; title: string; message: string; type: string }>).filter(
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
  // Team members get a short menu: the Assistant, the Factory and their own settings.
  const isMember = !!user?.teamRole && user.teamRole !== "owner";
  const MEMBER_PAGES = new Set(["/chat", "/factory", "/prompts", "/settings", "/docs"]);
  const navGroups = NAV_GROUPS
    .filter((g) => !g.adminOnly || isAdmin)
    .map((g) => (isMember ? { ...g, items: g.items?.filter((i) => MEMBER_PAGES.has(i.href)) } : g))
    .filter((g) => !isMember || (g.items && g.items.length > 0));
  const breadcrumb = getBreadcrumb(location, currentSearch);

  return (
    <TooltipProvider delayDuration={200}>
      <div className="h-screen w-full bg-zinc-50/70 dark:bg-zinc-950 flex antialiased selection:bg-blue-500/20 text-foreground transition-colors overflow-hidden">
        {/* ========================================================= */}
        {/* DESKTOP & MOBILE SIDEBAR                                  */}
        {/* ========================================================= */}
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-50 h-screen bg-white dark:bg-zinc-900 border-r border-zinc-200/80 dark:border-zinc-800 flex flex-col transition-all duration-200 ease-in-out shadow-xs",
            // Width variations based on collapsed state on desktop (272px gives ample room for labels + badges)
            isCollapsed ? "lg:w-[72px]" : "lg:w-[272px]",
            // Mobile drawer variations
            mobileDrawerOpen ? "translate-x-0 w-[272px]" : "-translate-x-full lg:translate-x-0"
          )}
        >
          {/* Sidebar Top Header */}
          <div className="flex items-center justify-between h-16 px-4 border-b border-zinc-200/80 dark:border-zinc-800 shrink-0">
            {!isCollapsed || mobileDrawerOpen ? (
              <div className="flex items-center justify-between w-full">
                <Link href="/dashboard" className="flex items-center gap-2.5 group">
                  <DigitalRubixLogo size="md" />
                </Link>

                <div className="flex items-center gap-1">
                  <SidebarToggleButton
                    collapsed={isCollapsed}
                    onToggle={toggleSidebar}
                    className="hidden lg:flex"
                  />
                  <button
                    className="lg:hidden text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 p-1 rounded-md"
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
                              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/60"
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
                          : "text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                      )}
                    >
                      <Link
                        href={group.href}
                        onClick={() => setMobileDrawerOpen(false)}
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                      >
                        <group.icon
                          className={cn(
                            "w-[18px] h-[18px] shrink-0 transition-colors",
                            isDirectLinkActive ? "text-blue-600 dark:text-blue-400" : "text-zinc-500 dark:text-zinc-400"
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
                                  : "text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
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
                        : "text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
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
                          hasActiveChild ? "text-blue-600 dark:text-blue-400" : "text-zinc-500 dark:text-zinc-400"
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
                                : "text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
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
                              : "text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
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
                    <div className="mt-1 space-y-0.5 pl-3.5 border-l border-zinc-200/90 dark:border-zinc-800/90 ml-4.5">
                      {group.items?.map((item) => {
                        const tabMatch = new URLSearchParams(currentSearch).get("tab");
                        const isTabActive = item.href.includes("?tab=")
                          ? location.startsWith("/admin") && tabMatch === item.href.split("?tab=")[1]
                          : item.href === "/admin"
                          ? location === "/admin" && !tabMatch
                          : location === item.href || (item.href !== "/dashboard" && location.startsWith(item.href));

                        return (
                          <div
                            key={item.name}
                            className="flex items-center justify-between group/item rounded-lg pr-1"
                          >
                            <Link
                              href={item.href}
                              onClick={() => {
                                setMobileDrawerOpen(false);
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
                                  : "text-zinc-500 dark:text-zinc-400 font-normal hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/60 dark:hover:bg-zinc-800/40"
                              )}
                            >
                              <span className="truncate">{item.name}</span>
                            </Link>

                            {/* Sub-item Info Tooltip (i) */}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span
                                  className="p-1 text-zinc-300 hover:text-zinc-500 dark:text-zinc-600 dark:hover:text-zinc-300 opacity-0 group-hover/item:opacity-100 transition-opacity cursor-help"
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
          <div className="p-3 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/60 shrink-0">
            {!isCollapsed || mobileDrawerOpen ? (
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span className="font-mono text-[11px] text-zinc-600 dark:text-zinc-400 font-medium">
                    v1.0.1 <span className="text-zinc-400 dark:text-zinc-500">#prod</span>
                  </span>
                </div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/70 px-2 py-0.5 rounded-full border border-emerald-200/60 dark:border-emerald-800">
                  Production
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-center">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" title="Production v1.0.1 (Live)" />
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
          <header className="h-16 shrink-0 border-b border-zinc-200/80 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md z-30 flex items-center justify-between px-4 sm:px-6 lg:px-8 transition-colors">
            {/* Left Header Controls: Mobile Menu Button + Breadcrumb */}
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <button
                className="lg:hidden p-2 rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                aria-label="Open mobile menu"
                onClick={() => setMobileDrawerOpen(true)}
              >
                <Menu className="w-5 h-5" />
              </button>

              {/* 3-Tier Breadcrumb (Matches Reference Image 3: Home > Section > Title) */}
              <nav className="flex items-center gap-2 text-[13px] text-zinc-400 dark:text-zinc-500 font-medium truncate">
                <Link href="/dashboard" className="hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors">
                  Home
                </Link>
                <ChevronRight className="w-3 h-3 text-zinc-300 dark:text-zinc-600 shrink-0" />
                <span className="hidden sm:inline text-zinc-500 dark:text-zinc-400">
                  {breadcrumb.section}
                </span>
                <ChevronRight className="w-3 h-3 text-zinc-300 dark:text-zinc-600 shrink-0 hidden sm:inline" />
                <span className="font-semibold text-zinc-900 dark:text-zinc-100 text-[13.5px] truncate">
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
                className="hidden lg:flex items-center gap-2.5 h-9 w-52 xl:w-72 2xl:w-80 px-3 rounded-xl bg-zinc-50 dark:bg-zinc-800/80 border border-zinc-200/80 dark:border-zinc-800 text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700 hover:text-zinc-600 dark:hover:text-zinc-300 transition-all text-xs"
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span className="flex-1 text-left truncate">Search...</span>
                <kbd className="hidden lg:inline-flex items-center gap-0.5 text-[10px] font-mono font-medium text-zinc-500 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded px-1.5 py-0.5">
                  ⌘K
                </kbd>
              </button>

              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                className="lg:hidden w-9 h-9 rounded-xl border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 shrink-0"
                aria-label="Search"
              >
                <Search className="w-4 h-4" />
              </button>

              {/* Theme Toggle (🌙 / ☀️ Button, Matches Reference Image 3) */}
              <button
                type="button"
                onClick={toggleTheme}
                className="w-9 h-9 rounded-xl border border-zinc-200/80 dark:border-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors shadow-2xs"
                title={isDark ? "Switch to light mode" : "Switch to dark mode"}
                aria-label="Toggle theme"
              >
                {isDark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* Notification Center Popover */}
              <NotificationsPopover
                announcements={announcements}
                onDismiss={dismissAnnouncement}
                usedCalls={meData?.usage?.used}
                limitCalls={meData?.usage?.limit}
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
        />

        <PasswordDialog
          open={passwordDialogOpen}
          onOpenChange={setPasswordDialogOpen}
        />
      </div>
    </TooltipProvider>
  );
}

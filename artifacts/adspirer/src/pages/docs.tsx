import { useState, useEffect } from "react";
import { useParams } from "wouter";
import { Button } from "@/components/ui/button";
import { ArrowRight, BookOpen, Search, Shield } from "lucide-react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";
import { PublicNav, PublicFooter } from "@/components/public-layout";
import { GoogleAdsIcon, MetaAdsIcon, LinkedInAdsIcon, TikTokAdsIcon, ClaudeIcon, ChatGPTIcon, CursorIcon, GeminiIcon, AmazonAdsIcon, MicrosoftAdsIcon } from "@/components/platform-icons";
import { useAuth } from "@/context/auth";

const PLATFORM_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "google-ads": GoogleAdsIcon,
  "meta-ads": MetaAdsIcon,
  "linkedin-ads": LinkedInAdsIcon,
  "tiktok-ads": TikTokAdsIcon,
  "amazon-ads": AmazonAdsIcon,
  "chatgpt-ads": ChatGPTIcon,
  "microsoft-ads": MicrosoftAdsIcon,
};

const AI_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "claude": ClaudeIcon,
  "claude-code": CursorIcon,
  "chatgpt": ChatGPTIcon,
  "cursor": CursorIcon,
  "gemini": GeminiIcon,
};

const SLUG_MAP: Record<string, { section: string; platform?: string; ai?: string }> = {
  "google-ads":   { section: "ad-platforms", platform: "google-ads" },
  "meta-ads":     { section: "ad-platforms", platform: "meta-ads" },
  "linkedin-ads": { section: "ad-platforms", platform: "linkedin-ads" },
  "tiktok-ads":   { section: "ad-platforms", platform: "tiktok-ads" },
  "amazon-ads":   { section: "ad-platforms", platform: "amazon-ads" },
  "chatgpt-ads":  { section: "ad-platforms", platform: "chatgpt-ads" },
  "microsoft-ads": { section: "ad-platforms", platform: "microsoft-ads" },
  "claude":       { section: "ai-clients",   ai: "claude" },
  "claude-code":  { section: "ai-clients",   ai: "claude-code" },
  "chatgpt":      { section: "ai-clients",   ai: "chatgpt" },
  "cursor":       { section: "ai-clients",   ai: "cursor" },
  "gemini":       { section: "ai-clients",   ai: "gemini" },
  "api":          { section: "api-reference" },
  "faq":          { section: "faq" },
};

const SECTIONS = [
  { id: "introduction",  label: "Introduction" },
  { id: "ad-platforms",  label: "Ad Platforms" },
  { id: "ai-clients",    label: "AI Clients" },
  { id: "api-reference", label: "API Reference" },
  { id: "faq",           label: "FAQ" },
];

const PLATFORM_DOCS = [
  {
    id: "google-ads",
    name: "Google Ads",
    icon: "🟡",
    color: "border-yellow-200 bg-yellow-50",
    steps: [
      { adminOnly: true, title: "Create a Google Ads Manager Account (MCC)", desc: "You need a Google Ads Manager Account to access the API. If you manage client accounts, you likely already have one. Go to ads.google.com to create one.", note: "A standard Google Ads account works if you only need access to your own campaigns." },
      { adminOnly: true, title: "Apply for a Developer Token", desc: "Go to Google Ads → Tools & Settings → API Center. Click 'Apply for basic access'. Fill in your application — describe that you're building tools to manage your own campaigns.", note: "Developer token approval can take 1–3 business days for test access. Production access requires a more detailed application." },
      { adminOnly: true, title: "Create OAuth 2.0 Credentials in Google Cloud", desc: "Go to console.cloud.google.com → APIs & Services → Credentials → Create Credentials → OAuth 2.0 Client ID. Choose 'Web application'. Add the Digital Rubix callback URL as an authorized redirect URI.", note: "Authorized redirect URI: https://yourdomain.com/api/oauth/google/callback" },
      { adminOnly: true, title: "Enable the Google Ads API", desc: "In the Google Cloud Console, go to APIs & Services → Library, search for 'Google Ads API', and enable it for your project." },
      { adminOnly: true, title: "Add secrets to your environment", desc: "In your Replit Secrets panel, add: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_ADS_DEVELOPER_TOKEN. These come from the OAuth credentials and the API Center page." },
      { title: "Connect in Dashboard", desc: "Go to your Digital Rubix dashboard → Ad Networks → Onboarding Wizard or Connected Accounts → Google Ads → Connect. Authorize access. You can connect multiple accounts." },
      { title: "Test with your AI", desc: 'Ask your AI: "List my Google Ads campaigns" — you should see real campaign data returned.' },
    ],
    tools: [
      { name: "list_google_campaigns",   desc: "List all campaigns with status, budget, performance" },
      { name: "get_google_campaign",     desc: "Get detailed info about a specific campaign" },
      { name: "pause_google_campaign",   desc: "Pause a running campaign" },
      { name: "enable_google_campaign",  desc: "Enable a paused campaign" },
      { name: "update_google_budget",    desc: "Update the daily budget for a campaign" },
      { name: "get_google_performance",  desc: "Get performance report (clicks, impressions, cost, conversions)" },
      { name: "list_google_keywords",    desc: "List keywords for a campaign or ad group" },
      { name: "get_google_accounts",     desc: "List all connected Google Ads accounts" },
    ],
    scopes: ["https://www.googleapis.com/auth/adwords", "openid", "email", "profile"],
  },
  {
    id: "meta-ads",
    name: "Meta Ads",
    icon: "🔵",
    color: "border-blue-200 bg-blue-50",
    steps: [
      { adminOnly: true, title: "Create a Meta Developer Account", desc: "Go to developers.facebook.com and log in with your Facebook account. Accept the developer terms." },
      { adminOnly: true, title: "Create a Meta App", desc: "Click My Apps → Create App. Choose 'Business' as the app type. Give it a name like 'Digital Rubix Ads Manager'." },
      { adminOnly: true, title: "Add the Marketing API product", desc: "In your app dashboard, click 'Add Product' and select Marketing API. This gives your app access to create and manage ads.", note: "You need a verified Meta Business account to add the Marketing API." },
      { adminOnly: true, title: "Configure Facebook Login redirect", desc: "Go to Facebook Login → Settings. Add your callback URL to 'Valid OAuth Redirect URIs'.", note: "Callback URL: https://yourdomain.com/api/oauth/meta/callback" },
      { adminOnly: true, title: "Add App ID and App Secret to secrets", desc: "From the app dashboard, copy App ID and App Secret. Add them to Replit Secrets as META_APP_ID and META_APP_SECRET." },
      { title: "Connect in Dashboard", desc: "Go to Dashboard → Ad Networks → Meta Ads → Connect. Authorize access to your Facebook Pages and ad accounts." },
      { title: "Test with your AI", desc: 'Ask: "List my Meta ad campaigns" to verify the connection.' },
    ],
    tools: [
      { name: "list_meta_campaigns",   desc: "List all Meta ad campaigns across accounts" },
      { name: "get_meta_campaign",     desc: "Get campaign details including objective and budget" },
      { name: "pause_meta_campaign",   desc: "Pause an active campaign" },
      { name: "enable_meta_campaign",  desc: "Reactivate a paused campaign" },
      { name: "list_meta_adsets",      desc: "List ad sets within a campaign" },
      { name: "get_meta_insights",     desc: "Fetch performance insights (reach, impressions, spend, ROAS)" },
      { name: "create_meta_campaign",  desc: "Create a new ad campaign with specified objective" },
      { name: "update_meta_budget",    desc: "Update campaign or ad set budget" },
    ],
    scopes: ["ads_management", "ads_read", "business_management", "read_insights"],
  },
  {
    id: "linkedin-ads",
    name: "LinkedIn Ads",
    icon: "🔷",
    color: "border-sky-200 bg-sky-50",
    steps: [
      { adminOnly: true, title: "Create a LinkedIn App", desc: "Go to developer.linkedin.com → My Apps → Create App. Associate it with a LinkedIn Company Page (required for ad access)." },
      { adminOnly: true, title: "Request Marketing Developer Platform access", desc: "Under Products in your app, request 'Marketing Developer Platform'. LinkedIn reviews these manually.", note: "This can take 1–5 business days. Describe your use case clearly: managing your own ad campaigns via an AI assistant." },
      { adminOnly: true, title: "Add OAuth redirect URL", desc: "In the Auth tab, add your callback URL.", note: "Callback URL: https://yourdomain.com/api/oauth/linkedin/callback" },
      { adminOnly: true, title: "Copy Client ID and Secret", desc: "From the Auth tab, copy Client ID and Client Secret. Add to Replit Secrets as LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET." },
      { title: "Connect in Dashboard", desc: "Go to Dashboard → Ad Networks → LinkedIn Ads → Connect. Authorize Digital Rubix to access your Campaign Manager." },
      { title: "Test with your AI", desc: 'Ask: "Show my LinkedIn Ads campaigns" to verify.' },
    ],
    tools: [
      { name: "list_linkedin_campaigns",  desc: "List LinkedIn ad campaigns" },
      { name: "get_linkedin_campaign",    desc: "Get campaign details" },
      { name: "pause_linkedin_campaign",  desc: "Pause a campaign" },
      { name: "enable_linkedin_campaign", desc: "Enable a paused campaign" },
      { name: "get_linkedin_analytics",   desc: "Get campaign analytics (impressions, clicks, spend)" },
      { name: "list_linkedin_accounts",   desc: "List all accessible ad accounts" },
      { name: "update_linkedin_budget",   desc: "Update campaign budget" },
    ],
    scopes: ["r_ads", "rw_ads", "r_ads_reporting"],
  },
  {
    id: "tiktok-ads",
    name: "TikTok Ads",
    icon: "⬛",
    color: "border-pink-200 bg-pink-50",
    steps: [
      { adminOnly: true, title: "Create a TikTok for Business Developer Account", desc: "Go to ads.tiktok.com → Tools → TikTok for Developers. Create a developer account and then create a new app." },
      { adminOnly: true, title: "Apply for Marketing API access", desc: "In your app settings, apply for the Marketing API. Fill in your business info and use case.", note: "TikTok reviews Marketing API applications — it can take 3–7 business days." },
      { adminOnly: true, title: "Configure the redirect URL", desc: "Add your callback URL in the app settings.", note: "Callback URL: https://yourdomain.com/api/oauth/tiktok/callback" },
      { adminOnly: true, title: "Get App ID and Secret", desc: "Copy App ID and App Secret from your developer app. Add to Replit Secrets as TIKTOK_APP_ID and TIKTOK_APP_SECRET." },
      { title: "Connect in Dashboard", desc: "Go to Dashboard → Ad Networks → TikTok Ads → Connect. Authorize Digital Rubix to access your TikTok Ads Manager." },
      { title: "Test with your AI", desc: 'Ask: "List my TikTok Ads campaigns" to verify.' },
    ],
    tools: [
      { name: "list_tiktok_campaigns",  desc: "List TikTok ad campaigns" },
      { name: "get_tiktok_campaign",    desc: "Get campaign details" },
      { name: "pause_tiktok_campaign",  desc: "Pause an active campaign" },
      { name: "enable_tiktok_campaign", desc: "Enable a paused campaign" },
      { name: "get_tiktok_reports",     desc: "Fetch performance reports" },
      { name: "list_tiktok_adgroups",   desc: "List ad groups within a campaign" },
      { name: "update_tiktok_budget",   desc: "Update campaign budget" },
    ],
    scopes: ["advertiser_read", "advertiser_write", "report_read"],
  },
  {
    id: "amazon-ads",
    name: "Amazon Ads",
    icon: "🛒",
    color: "border-amber-200 bg-amber-50",
    steps: [
      { adminOnly: true, title: "Create Amazon Advertising Developer Account", desc: "Go to advertising.amazon.com and register for the Amazon Ads API." },
      { adminOnly: true, title: "Create LwA (Login with Amazon) App", desc: "Set up OAuth client credentials in the Amazon Developer Console with your callback URL.", note: "Callback URL: https://yourdomain.com/api/oauth/amazon/callback" },
      { title: "Connect in Dashboard", desc: "Go to Dashboard → Ad Platforms → Amazon Ads → Connect. Authorize Digital Rubix to access your Sponsored Products & Brands." },
      { title: "Test with your AI", desc: 'Ask: "What is my Amazon Ads ACOS and top search terms this month?" to verify.' },
    ],
    tools: [
      { name: "amazon_get_performance", desc: "Fetch impressions, clicks, spend, sales, and ACOS" },
      { name: "amazon_list_campaigns", desc: "List Sponsored Products, Sponsored Brands, and Display campaigns" },
      { name: "amazon_analyze_acos", desc: "Identify keywords burning spend above target ACOS" },
      { name: "amazon_update_keyword_bids", desc: "Adjust keyword CPC bids based on conversion rate" },
      { name: "amazon_add_negative_keywords", desc: "Add non-converting search terms as negative keywords" },
      { name: "amazon_pause_campaign", desc: "Pause underperforming Amazon campaigns" },
      { name: "amazon_enable_campaign", desc: "Activate paused campaigns" },
    ],
    scopes: ["advertising::campaign_management"],
  },
  {
    id: "chatgpt-ads",
    name: "ChatGPT Ads",
    icon: "🟢",
    color: "border-emerald-200 bg-emerald-50",
    steps: [
      { title: "Connect via Digital Rubix Hub", desc: "Link your ChatGPT Ads placement connector directly from Onboarding or Connections." },
      { title: "Test with your AI", desc: 'Ask: "Check active conversational sponsor placements on ChatGPT" to verify.' },
    ],
    tools: [
      { name: "chatgpt_get_campaign_status", desc: "Check native search sponsor placements and impressions" },
      { name: "chatgpt_list_placements", desc: "List conversational keyword targets and click-through rates" },
      { name: "chatgpt_update_budget", desc: "Adjust daily allocation for conversational sponsor bids" },
    ],
    scopes: ["chatgpt_ads_read", "chatgpt_ads_manage"],
  },
  {
    id: "microsoft-ads",
    name: "Microsoft Ads",
    icon: "🪟",
    color: "border-cyan-200 bg-cyan-50",
    steps: [
      { adminOnly: true, title: "Create Microsoft Advertising Developer Token", desc: "Go to developer.microsoftadvertising.com and obtain a developer token for Bing Ads." },
      { title: "Connect in Dashboard", desc: "Go to Dashboard → Ad Platforms → Microsoft Ads → Connect. Authorize your Bing search account." },
      { title: "Test with your AI", desc: 'Ask: "List my Bing search campaigns and LinkedIn audience targeting" to verify.' },
    ],
    tools: [
      { name: "microsoft_get_performance", desc: "Fetch Bing search impressions, clicks, spend, and conversions" },
      { name: "microsoft_list_campaigns", desc: "List active search and shopping campaigns" },
      { name: "microsoft_update_budget", desc: "Update daily and shared budgets across Bing campaigns" },
      { name: "microsoft_set_targeting", desc: "Configure LinkedIn industry, job function, and company profile targeting on Bing search" },
    ],
    scopes: ["msads.manage"],
  },
];

const AI_CLIENT_DOCS = [
  {
    id: "claude",
    name: "Claude (claude.ai)",
    icon: "🟠",
    steps: [
      { title: "Sign in to Claude.ai", desc: "Go to claude.ai and sign in to your account." },
      { title: "Open Settings → Integrations", desc: "Click your profile picture → Settings → Integrations." },
      { title: "Add MCP Server", desc: "Click 'Add MCP server'. Enter a name like 'Digital Rubix Ads Suite'." },
      { title: "Enter your MCP Server URL", desc: "Paste your MCP server URL from Dashboard → MCP Setup." },
      { title: "Add the Authorization header", desc: "In the Authentication section, add a header: Key = Authorization, Value = Bearer YOUR_API_KEY" },
      { title: "Save and verify", desc: "Click Save. The integration will appear in your connected list." },
      { title: "Start using", desc: 'Ask Claude: "List my Google Ads campaigns" to test. You should see real data.' },
    ],
    note: "Claude supports SSE (Server-Sent Events) MCP transport, which is what Digital Rubix uses.",
    example: '"Show me all my Google Ads campaigns with current status and daily budget"',
    configSnippet: null,
  },
  {
    id: "claude-code",
    name: "Claude Code (Terminal)",
    icon: "🖥️",
    steps: [
      { title: "Install Claude Code CLI", desc: "Install the Claude CLI: npm install -g @anthropic-ai/claude-code" },
      { title: "Add Digital Rubix as MCP server", desc: "Run this command in your terminal:", codeSnippet: 'claude mcp add digitalrubix --transport sse https://yourdomain.com/mcp/sse --header "Authorization: Bearer YOUR_API_KEY"' },
      { title: "Verify installation", desc: "Run: claude mcp list — you should see 'digitalrubix' in the list." },
      { title: "Use in sessions", desc: 'In any Claude Code session, ask: "Show me my Meta Ads performance for last week"' },
    ],
    note: "Replace YOUR_API_KEY with the API key from your Dashboard → API Keys.",
    example: "claude -p 'Pause all Google Ads campaigns with ROAS below 1.5x and list them'",
    configSnippet: null,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    icon: "🟢",
    steps: [
      { title: "Open ChatGPT Settings", desc: "Go to chatgpt.com → click your profile icon → Settings." },
      { title: "Navigate to Connectors", desc: "Click the 'Connectors' section and then 'Add custom connector'." },
      { title: "Enter the MCP URL", desc: "Paste your Digital Rubix MCP Server URL. Name the connector 'Digital Rubix Ads Suite'." },
      { title: "Set Authentication", desc: "Select 'Bearer token' and paste your Digital Rubix API key." },
      { title: "Save the connector", desc: "Click Save. The connector is now active." },
      { title: "Start a conversation", desc: 'Open a new chat and ask: "List my TikTok ad campaigns"' },
    ],
    note: "ChatGPT custom connectors are available to Plus and Pro subscribers.",
    example: '"Compare my Google Ads and Meta Ads performance this month. Where should I shift budget?"',
    configSnippet: null,
  },
  {
    id: "cursor",
    name: "Cursor",
    icon: "⚡",
    steps: [
      { title: "Open MCP Settings", desc: "In Cursor, press Cmd+Shift+J (Mac) or Ctrl+Shift+J (Windows) → Select the 'MCP' tab." },
      { title: "Add New MCP Server", desc: "Click 'Add new MCP server'." },
      { title: "Configure the server", desc: "Enter: Name = Digital Rubix Ads, Type = SSE, URL = your MCP Server URL from the dashboard." },
      { title: "Add auth header", desc: "Click 'Add header': Key = Authorization, Value = Bearer YOUR_API_KEY" },
      { title: "Save", desc: "Click Save. The server will appear in your MCP list as active." },
      { title: "Use in Cursor chat", desc: "Open Cursor chat (Cmd+L) and ask about your ad campaigns." },
    ],
    note: "You can also add the JSON config directly to your ~/.cursor/mcp.json file (see config below).",
    example: '"What are my top 5 Meta ad sets by conversion rate this week?"',
    configSnippet: `{
  "mcpServers": {
    "digitalrubix": {
      "url": "https://yourdomain.com/mcp/sse",
      "transport": "sse",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}`,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    icon: "🔷",
    steps: [
      { title: "Install Gemini CLI", desc: "Run: npm install -g @google/gemini-cli (requires Node.js 18+)" },
      { title: "Add Digital Rubix MCP server", desc: "Run this command (URL is positional, transport is SSE):", codeSnippet: 'gemini mcp add digitalrubix https://yourdomain.com/mcp/sse --transport sse --header "Authorization: Bearer YOUR_API_KEY"' },
      { title: "Launch Gemini CLI", desc: "Run: gemini" },
      { title: "Start using", desc: 'Ask: "Give me a weekly performance summary across all my ad platforms"' },
    ],
    note: "Gemini CLI MCP support requires version 0.3.0 or later.",
    example: '"Show my top performing LinkedIn Ads campaigns from the last 30 days"',
    configSnippet: null,
  },
];

export default function DocsPage() {
  const params = useParams<{ slug?: string }>();
  const slug = params?.slug ?? "";
  const { user } = useAuth();
  const isAdmin = user?.isAdmin === true;

  const [activeSection, setActiveSection] = useState("introduction");
  const [activePlatform, setActivePlatform] = useState("google-ads");
  const [activeAI, setActiveAI] = useState("claude");

  useEffect(() => {
    if (slug && SLUG_MAP[slug]) {
      const map = SLUG_MAP[slug];
      setActiveSection(map.section);
      if (map.platform) setActivePlatform(map.platform);
      if (map.ai) setActiveAI(map.ai);
      setTimeout(() => {
        document.getElementById(map.section)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
    }
  }, [slug]);

  return (
    <div className="min-h-screen bg-zinc-50/70 dark:bg-zinc-950 text-foreground transition-colors selection:bg-blue-500/20">
      <PublicNav />

      <div className="flex max-w-7xl mx-auto min-w-0">
        {/* Sidebar */}
        <aside className="hidden lg:block w-64 border-r border-zinc-200/80 dark:border-zinc-800 sticky top-16 h-[calc(100vh-64px)] overflow-y-auto shrink-0 bg-white/70 dark:bg-zinc-900/70 backdrop-blur-xs">
          <div className="p-4 border-b border-zinc-200/80 dark:border-zinc-800">
            <div className="flex items-center gap-2 bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200/60 dark:border-zinc-700/60 rounded-xl px-3 py-2 text-xs text-muted-foreground">
              <Search className="w-3.5 h-3.5" />
              <span>Search docs…</span>
            </div>
          </div>
          <nav className="p-3 space-y-1">
            {SECTIONS.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setActiveSection(s.id);
                  document.getElementById(s.id)?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className={cn(
                  "w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-all",
                  activeSection === s.id
                    ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 shadow-2xs"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                )}
              >
                {s.label}
              </button>
            ))}
            <div className="pt-3 border-t border-zinc-200/80 dark:border-zinc-800 mt-3">
              <p className="px-3 text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-2">Ad Platforms</p>
              {PLATFORM_DOCS.map((p) => {
                const PIcon = PLATFORM_ICON_MAP[p.id];
                return (
                  <button
                    key={p.id}
                    onClick={() => { setActiveSection("ad-platforms"); setActivePlatform(p.id); document.getElementById("ad-platforms")?.scrollIntoView({ behavior: "smooth" }); }}
                    className={cn(
                      "w-full text-left px-3 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-2",
                      activeSection === "ad-platforms" && activePlatform === p.id
                        ? "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 font-semibold"
                        : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50"
                    )}
                  >
                    {PIcon ? <PIcon className="w-4 h-4 shrink-0" /> : <span>{p.icon}</span>}
                    <span className="truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
            <div className="pt-3 border-t border-zinc-200/80 dark:border-zinc-800 mt-3">
              <p className="px-3 text-[10px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider mb-2">AI Clients</p>
              {AI_CLIENT_DOCS.map((c) => {
                const AIcon = AI_ICON_MAP[c.id];
                return (
                  <button
                    key={c.id}
                    onClick={() => { setActiveSection("ai-clients"); setActiveAI(c.id); document.getElementById("ai-clients")?.scrollIntoView({ behavior: "smooth" }); }}
                    className="w-full text-left px-3 py-1.5 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors flex items-center gap-2"
                  >
                    {AIcon ? <AIcon className="w-4 h-4 shrink-0" /> : <span>{c.icon}</span>}
                    <span className="truncate">{c.name}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </aside>

        {/* Main */}
        <main className="flex-1 min-w-0 max-w-4xl px-4 sm:px-6 lg:px-10 py-8 sm:py-10">

          {/* INTRODUCTION */}
          <section id="introduction" className="mb-16 scroll-mt-20">
            <div className="flex items-center gap-3 mb-6">
              <div className="w-10 h-10 bg-blue-50 dark:bg-blue-950/60 rounded-xl flex items-center justify-center">
                <BookOpen className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">Documentation</h1>
                <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">Complete guide to Digital Rubix — Ads Automation Suite</p>
              </div>
            </div>

            <div className="bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/60 dark:border-blue-900/50 rounded-2xl p-4 sm:p-6 mb-8 shadow-2xs">
              <h2 className="text-lg sm:text-xl font-bold text-zinc-900 dark:text-zinc-100 mt-0 mb-3 break-words">What is Digital Rubix?</h2>
              <p className="text-zinc-700 dark:text-zinc-300 leading-relaxed text-sm">
                Digital Rubix is a hosted <strong>MCP (Model Context Protocol) server</strong> with <strong>253 production tools</strong> across 7 advertising networks: Google Ads, Meta Ads, LinkedIn Ads, TikTok Ads, Amazon Ads, ChatGPT Ads, and Microsoft Ads — plus a built-in <strong>Looker Studio link generator</strong> that opens pre-wired dashboards in one click. It connects your advertising accounts to modern AI assistants — Claude, Cursor, ChatGPT, Claude Code, Windsurf, Gemini CLI, and VS Code. Once connected, you can manage campaigns, audit wasted budget, and launch creatives through natural language.
              </p>
            </div>

            <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-4">How MCP works</h2>
            <div className="grid md:grid-cols-3 gap-4 mb-8">
              {[
                { step: "1", title: "Connect ad accounts", desc: "You authorize Digital Rubix via OAuth to read and manage your ad accounts. We store only encrypted tokens, never your credentials." },
                { step: "2", title: "AI calls MCP tools", desc: "When you ask Claude or ChatGPT a question, it calls Digital Rubix's MCP tools to fetch or update data on your behalf." },
                { step: "3", title: "Results returned", desc: "Digital Rubix fetches real-time data from the ad platforms and returns it to your AI, which presents the answer in natural language." },
              ].map(({ step, title, desc }) => (
                <div key={step} className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
                  <div className="w-7 h-7 bg-blue-600 text-white rounded-full flex items-center justify-center text-xs font-bold mb-3">{step}</div>
                  <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-2">{title}</h3>
                  <p className="text-xs sm:text-sm text-muted-foreground">{desc}</p>
                </div>
              ))}
            </div>

            <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-4">Quick start (5 minutes)</h2>
            <div className="space-y-3 mb-8">
              {[
                "Sign up at digitalrubix.com and create your account",
                "Go to Dashboard → Ad Networks and connect at least one ad account via OAuth",
                "Go to Dashboard → API Keys and create an API key",
                "Go to Dashboard → AI Client Setup, pick your AI client (Claude, Claude Code, ChatGPT, Cursor, Gemini CLI, Windsurf, VS Code, Cline, or Zed), and follow the steps",
                'Ask your AI: "List my Google Ads campaigns" to confirm it works',
              ].map((text, i) => (
                <div key={i} className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400 flex items-center justify-center text-xs font-bold flex-shrink-0 mt-0.5">{i + 1}</div>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300">{text}</p>
                </div>
              ))}
            </div>

            <div className="bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
              <h3 className="font-semibold text-zinc-800 dark:text-zinc-200 mb-3">Example prompts to try:</h3>
              <div className="grid md:grid-cols-2 gap-2">
                {[
                  '"List my Google Ads campaigns sorted by spend"',
                  '"Pause all Meta campaigns with CTR below 0.5%"',
                  '"Show me TikTok performance for the last 30 days"',
                  '"What is my LinkedIn Ads total spend this month?"',
                  '"Create a Google Ads campaign named \'Summer Sale\'"',
                  '"Increase the budget on my top Meta campaigns by 20%"',
                ].map((p, i) => (
                  <div key={i} className="flex items-start gap-2 bg-white dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800 rounded-xl p-3 shadow-2xs">
                    <span className="text-blue-500 text-sm flex-shrink-0">→</span>
                    <p className="text-sm text-muted-foreground italic">{p}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* AD PLATFORMS */}
          <section id="ad-platforms" className="mb-16 scroll-mt-20">
            <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">Ad Platform Setup</h2>
            <p className="text-muted-foreground mb-6 text-sm">
              {isAdmin
                ? "Step-by-step setup for each ad platform. Operator steps (creating developer apps and adding secrets) are marked Admin only — clients see only the connect step."
                : "Connect your ad accounts in just two steps — Digital Rubix handles all the platform setup for you."}
            </p>
            {isAdmin && (
              <div className="flex items-start gap-3 p-3 mb-6 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-900 text-sm text-purple-800 dark:text-purple-300">
                <Shield className="w-4 h-4 mt-0.5 flex-shrink-0 text-purple-600 dark:text-purple-400" />
                <span>You're viewing operator/super-admin steps because you're signed in as admin. Clients won't see steps marked <strong>Admin only</strong>.</span>
              </div>
            )}

            <div className="flex flex-wrap gap-2 mb-8">
              {PLATFORM_DOCS.map((p) => {
                const PIcon = PLATFORM_ICON_MAP[p.id];
                return (
                  <button
                    key={p.id}
                    onClick={() => setActivePlatform(p.id)}
                    className={cn(
                      "flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-medium transition-all shadow-2xs",
                      activePlatform === p.id
                        ? "bg-blue-600 border-blue-600 text-white font-semibold shadow-xs"
                        : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-blue-400 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                    )}
                  >
                    {PIcon ? <PIcon className="w-4 h-4 shrink-0" /> : <span>{p.icon}</span>}{p.name}
                  </button>
                );
              })}
            </div>

            {PLATFORM_DOCS.filter((p) => p.id === activePlatform).map((platform) => (
              <div key={platform.id}>
                <div className={cn("border rounded-2xl p-6 mb-6 shadow-2xs", platform.color)}>
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-6 flex items-center gap-3">
                    {PLATFORM_ICON_MAP[platform.id] ? (() => { const I = PLATFORM_ICON_MAP[platform.id]; return <I className="w-8 h-8" />; })() : <span>{platform.icon}</span>}
                    {platform.name} — Full Setup Guide
                  </h3>
                  <div className="space-y-6">
                    {platform.steps
                      .filter((step) => isAdmin || !("adminOnly" in step && step.adminOnly))
                      .map((step, i) => (
                      <div key={i} className="flex gap-4">
                        <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold flex-shrink-0">{i + 1}</div>
                        <div className="flex-1 min-w-0">
                          <h4 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1 flex items-center gap-2 flex-wrap">
                            <span className="break-words">{step.title}</span>
                            {"adminOnly" in step && step.adminOnly && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                <Shield className="w-3 h-3" />
                                Admin only
                              </span>
                            )}
                          </h4>
                          <p className="text-sm text-zinc-700 dark:text-zinc-300 mb-2">{step.desc}</p>
                          {step.note && (
                            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                              ⚠️ {step.note}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid md:grid-cols-2 gap-6">
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
                    <h4 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-3">Required OAuth Scopes</h4>
                    <ul className="space-y-2">
                      {platform.scopes.map((s) => (
                        <li key={s} className="flex items-center gap-2 text-sm">
                          <span className="text-blue-500">●</span>
                          <code className="bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 px-1.5 py-0.5 rounded text-xs">{s}</code>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
                    <h4 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-3">Available MCP Tools</h4>
                    <ul className="space-y-2">
                      {platform.tools.map((t) => (
                        <li key={t.name}>
                          <code className="text-xs bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 px-1.5 py-0.5 rounded font-mono">{t.name}</code>
                          <span className="text-xs text-muted-foreground ml-2">{t.desc}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            ))}
          </section>

          {/* AI CLIENTS */}
          <section id="ai-clients" className="mb-16 scroll-mt-20">
            <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">AI Client Integration</h2>
            <p className="text-muted-foreground mb-6 text-sm">Connect Digital Rubix to your preferred AI assistant. You'll need your MCP Server URL and API key from the dashboard.</p>

            <div className="flex flex-wrap gap-2 mb-8">
              {AI_CLIENT_DOCS.map((c) => {
                const AIcon = AI_ICON_MAP[c.id];
                return (
                  <button
                    key={c.id}
                    onClick={() => setActiveAI(c.id)}
                    className={cn(
                      "flex items-center gap-2 px-4 py-2 rounded-xl border text-sm font-medium transition-all shadow-2xs",
                      activeAI === c.id
                        ? "bg-blue-600 border-blue-600 text-white font-semibold shadow-xs"
                        : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:border-blue-400 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                    )}
                  >
                    {AIcon ? <AIcon className="w-4 h-4 shrink-0" /> : <span>{c.icon}</span>}{c.name}
                  </button>
                );
              })}
            </div>

            {AI_CLIENT_DOCS.filter((c) => c.id === activeAI).map((client) => (
              <div key={client.id}>
                <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 mb-6 shadow-2xs">
                  <h3 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-6 flex items-center gap-3">
                    {(() => { const I = AI_ICON_MAP[client.id]; return I ? <I className="w-8 h-8" /> : <span>{client.icon}</span>; })()}
                    {client.name} — Setup Guide
                  </h3>
                  <div className="space-y-5">
                    {client.steps.map((step, i) => (
                      <div key={i} className="flex gap-4">
                        <div className="w-7 h-7 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold flex-shrink-0">{i + 1}</div>
                        <div className="flex-1">
                          <h4 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1">{step.title}</h4>
                          <p className="text-sm text-zinc-700 dark:text-zinc-300 mb-2">{step.desc}</p>
                          {(step as any).codeSnippet && (
                            <div className="bg-zinc-950 text-emerald-400 rounded-xl px-4 py-3 font-mono text-xs overflow-x-auto border border-zinc-800">
                              {(step as any).codeSnippet}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {client.configSnippet && (
                    <div className="mt-6">
                      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-2">mcp.json config file:</p>
                      <div className="bg-zinc-950 text-emerald-400 rounded-xl px-4 py-3 font-mono text-xs overflow-x-auto border border-zinc-800">
                        <pre>{client.configSnippet}</pre>
                      </div>
                    </div>
                  )}

                  {client.note && (
                    <div className="mt-4 bg-blue-50/80 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 rounded-xl px-4 py-3 text-sm text-blue-800 dark:text-blue-300">
                      ℹ️ {client.note}
                    </div>
                  )}
                </div>

                <div className="bg-zinc-50 dark:bg-zinc-900/50 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-5 shadow-2xs">
                  <h4 className="font-semibold text-zinc-800 dark:text-zinc-200 mb-2">Example prompt to try:</h4>
                  <p className="text-sm text-muted-foreground italic">{client.example}</p>
                </div>
              </div>
            ))}
          </section>

          {/* API REFERENCE */}
          <section id="api-reference" className="mb-16 scroll-mt-20">
            <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">API Reference</h2>
            <p className="text-muted-foreground mb-6 text-sm">Technical details about authentication and plan limits.</p>

            <div className="space-y-6">
              <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 shadow-2xs">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-4">Authentication</h3>
                <p className="text-sm text-zinc-700 dark:text-zinc-300 mb-4">All MCP requests are authenticated using Bearer tokens. Create your API key from the Dashboard.</p>
                <div className="bg-zinc-950 text-emerald-400 rounded-xl px-4 py-3 font-mono text-xs mb-4 border border-zinc-800">
                  Authorization: Bearer dr_live_xxxxxxxxxxxxxxxxxxxx
                </div>
                <div className="grid md:grid-cols-2 gap-4 text-sm">
                  <div className="bg-zinc-50 dark:bg-zinc-800/50 rounded-xl p-4 border border-zinc-200/60 dark:border-zinc-800">
                    <p className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1 text-xs">MCP Server URL</p>
                    <code className="text-xs bg-zinc-200/80 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200 px-2 py-1 rounded font-mono">https://yourdomain.com/mcp/sse</code>
                  </div>
                  <div className="bg-zinc-50 dark:bg-zinc-800/50 rounded-xl p-4 border border-zinc-200/60 dark:border-zinc-800">
                    <p className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1 text-xs">Transport Protocol</p>
                    <code className="text-xs bg-zinc-200/80 dark:bg-zinc-700 text-zinc-800 dark:text-zinc-200 px-2 py-1 rounded font-mono">SSE (Server-Sent Events)</code>
                  </div>
                </div>
              </div>

              <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 shadow-2xs">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-4">Tool Call Limits by Plan</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-200 dark:border-zinc-800">
                        <th className="text-left py-2.5 text-zinc-500 dark:text-zinc-400 font-semibold text-xs uppercase tracking-wider">Plan</th>
                        <th className="text-left py-2.5 text-zinc-500 dark:text-zinc-400 font-semibold text-xs uppercase tracking-wider">Tool Calls/Month</th>
                        <th className="text-left py-2.5 text-zinc-500 dark:text-zinc-400 font-semibold text-xs uppercase tracking-wider">Price</th>
                        <th className="text-left py-2.5 text-zinc-500 dark:text-zinc-400 font-semibold text-xs uppercase tracking-wider">Best for</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {[
                        { plan: "Free",  calls: "15",    price: "$0",    for: "Testing and evaluation" },
                        { plan: "Plus",  calls: "150",   price: "$49",   for: "Individual advertisers" },
                        { plan: "Pro",   calls: "600",   price: "$99",   for: "Active marketers" },
                        { plan: "Max",   calls: "3,000", price: "$199",  for: "Agencies & power users" },
                      ].map((row) => (
                        <tr key={row.plan}>
                          <td className="py-3 font-semibold text-zinc-900 dark:text-zinc-100">{row.plan}</td>
                          <td className="py-3 text-zinc-700 dark:text-zinc-300">{row.calls}</td>
                          <td className="py-3 text-zinc-700 dark:text-zinc-300 font-medium">{row.price}/mo</td>
                          <td className="py-3 text-muted-foreground text-xs">{row.for}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-muted-foreground mt-3">Tool calls reset on the 1st of each month. Unused calls do not roll over.</p>
              </div>

              <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 shadow-2xs">
                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-4">What counts as a tool call?</h3>
                <div className="grid md:grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="font-semibold text-emerald-700 dark:text-emerald-400 mb-2">✅ Counts as 1 tool call:</p>
                    <ul className="space-y-1.5 text-zinc-600 dark:text-zinc-400 text-xs sm:text-sm">
                      <li>• Fetching campaign performance data</li>
                      <li>• Pausing or enabling a campaign</li>
                      <li>• Creating a new ad campaign</li>
                      <li>• Updating a campaign budget</li>
                      <li>• Listing keywords or ad sets</li>
                      <li>• Fetching analytics reports</li>
                    </ul>
                  </div>
                  <div>
                    <p className="font-semibold text-rose-600 dark:text-rose-400 mb-2">❌ Does NOT count:</p>
                    <ul className="space-y-1.5 text-zinc-600 dark:text-zinc-400 text-xs sm:text-sm">
                      <li>• AI reasoning/thinking (tokens)</li>
                      <li>• Failed/errored requests</li>
                      <li>• Rate-limited requests</li>
                      <li>• Connecting/disconnecting accounts</li>
                      <li>• Viewing your dashboard</li>
                      <li>• Generating API keys</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* FAQ */}
          <section id="faq" className="mb-16 scroll-mt-20">
            <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">Frequently Asked Questions</h2>
            <p className="text-muted-foreground mb-6 text-sm">Common questions about Digital Rubix Ads Suite.</p>
            <div className="space-y-4">
              {[
                { q: "Is my ad account data secure?", a: "Yes. We use OAuth 2.0 exclusively — we never see your passwords. Access tokens are encrypted at rest using AES-256. You can revoke access at any time." },
                { q: "Can I connect multiple ad accounts per platform?", a: "Yes. You can connect multiple accounts per platform. For example, if you manage multiple Google Ads accounts, connect all of them and your AI can query any of them." },
                { q: "What happens when I hit my tool call limit?", a: "The MCP server returns a usage limit error. Your AI will inform you. Upgrade at any time from the Dashboard → Billing section." },
                { q: "Does the AI have write access to my ad accounts?", a: "Write access depends on which OAuth scopes you authorize during the connect flow. You can grant read-only access if you prefer not to allow writes." },
                { q: "Which AI assistants support MCP?", a: "Any MCP-compatible AI. Today we ship one-click setup for 9 clients: Claude (claude.ai), Claude Code, ChatGPT (Plus/Pro via Connectors), Cursor, Gemini CLI, Windsurf, VS Code (Copilot), Cline, and Zed." },
                { q: "Can I revoke access at any time?", a: "Yes. Go to Dashboard → Ad Platforms and click Disconnect. You can also revoke access directly from the ad platform's security settings." },
                { q: "Do tool calls reset monthly?", a: "Yes. Your count resets on the 1st of each calendar month. Unused calls do not roll over." },
                { q: "How do I get support?", a: "Use the support chat in your Dashboard. You can also check this documentation for step-by-step guides." },
              ].map((item, i) => (
                <div key={i} className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl p-6 shadow-2xs">
                  <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-2">{item.q}</h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">{item.a}</p>
                </div>
              ))}
            </div>
          </section>

          <div className="bg-blue-600 rounded-2xl p-8 text-center shadow-xs">
            <h3 className="text-xl font-bold text-white mb-2">Ready to get started?</h3>
            <p className="text-blue-100 mb-6 text-sm">Connect your first ad platform in minutes. Free plan — no credit card required.</p>
            <Link href="/sign-up">
              <Button className="bg-white text-blue-600 hover:bg-blue-50 font-semibold rounded-xl shadow-xs">
                Start for free <ArrowRight className="w-4 h-4 ml-2" />
              </Button>
            </Link>
          </div>
        </main>
      </div>

      <PublicFooter />
    </div>
  );
}

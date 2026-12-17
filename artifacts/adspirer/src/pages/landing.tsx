import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import {
  ArrowRight, Zap, MessageSquare, BarChart3, Shield, CheckCircle2, Sparkles, Terminal, Layers, RefreshCw
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PublicNav, PublicFooter } from "@/components/public-layout";
import {
  GoogleAdsIcon,
  MetaAdsIcon,
  LinkedInAdsIcon,
  TikTokAdsIcon,
  AmazonAdsIcon,
  ChatGPTIcon,
  MicrosoftAdsIcon,
} from "@/components/platform-icons";

const AI_CLIENTS = [
  { name: "Claude.ai",     color: "bg-orange-500",  letter: "C" },
  { name: "Cursor",        color: "bg-blue-500",    letter: "Cu" },
  { name: "ChatGPT",       color: "bg-emerald-500", letter: "G" },
  { name: "Claude Code",   color: "bg-amber-600",   letter: "CC" },
  { name: "Windsurf",      color: "bg-teal-500",    letter: "W" },
  { name: "Gemini CLI",    color: "bg-purple-500",  letter: "Ge" },
  { name: "VS Code",       color: "bg-sky-600",     letter: "VS" },
];

const AD_NETWORKS = [
  { name: "Google Ads", Icon: GoogleAdsIcon, desc: "Search, PMax, Display, YouTube" },
  { name: "Meta Ads", Icon: MetaAdsIcon, desc: "Feed, Reels, Stories, Lead-Gen" },
  { name: "LinkedIn Ads", Icon: LinkedInAdsIcon, desc: "B2B Sponsored Content & InMail" },
  { name: "TikTok Ads", Icon: TikTokAdsIcon, desc: "In-Feed, Spark Ads, Creator Marketplace" },
  { name: "Amazon Ads", Icon: AmazonAdsIcon, desc: "Sponsored Products, Brands & ACOS" },
  { name: "ChatGPT Ads", Icon: ChatGPTIcon, desc: "Conversational Placements & Native Search" },
  { name: "Microsoft Ads", Icon: MicrosoftAdsIcon, desc: "Bing Search & LinkedIn Profile Targeting" },
];

const FEATURES = [
  {
    icon: MessageSquare,
    title: "Conversational Control Plane",
    desc: 'Prompt your AI agent: "Audit all my Search campaigns and pause keywords with zero conversions" — watch it execute with live confirmation.',
  },
  {
    icon: BarChart3,
    title: "Cross-Platform Intelligence",
    desc: "Compare performance metrics, ROAS, and cost-per-lead across Google, Meta, and TikTok in a unified comparative matrix without logging into multiple dashboards.",
  },
  {
    icon: Zap,
    title: "One-Click MCP Setup",
    desc: "Connect in under 30 seconds. Plug the Digital Rubix SSE server into Claude, Cursor, or ChatGPT and gain immediate access to 253 live ad operations tools.",
  },
  {
    icon: Shield,
    title: "Human-in-the-Loop Safety",
    desc: "Built-in safeguard workflows ensure your AI never commits live budget changes or launches campaigns without your explicit parameter signoff.",
  },
];

const EXAMPLE_PROMPTS = [
  '"Audit Google Ads spend for the last 30 days and list keywords with zero conversions."',
  '"Check Meta ad sets for high frequency and creative fatigue; alert me if CTR dropped 20%."',
  '"Launch a Google Search campaign for our new SaaS feature with ₹2,000 daily budget."',
  '"Pull a cross-network ROAS scorecard comparing Google, Meta, and LinkedIn this quarter."',
  '"Optimize Amazon Sponsored Products keywords to maintain our 22% target ACOS."',
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-white dark:bg-zinc-950 text-foreground selection:bg-blue-500/20">
      <PublicNav />

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 sm:pt-24 pb-16 sm:pb-24 border-b border-zinc-200/80 dark:border-zinc-800">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-blue-50/70 via-transparent to-transparent dark:from-blue-950/20 pointer-events-none" />

        <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center relative z-10">
          <div className="inline-flex items-center gap-2 bg-blue-50 dark:bg-blue-950/50 border border-blue-200/80 dark:border-blue-900/60 rounded-full px-3.5 py-1.5 text-xs text-blue-700 dark:text-blue-300 mb-8 shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span className="font-semibold">Universal MCP Server for Advertising</span>
            <span className="text-blue-400">·</span>
            <span>253 Tools across 7 Networks</span>
          </div>

          <h1 className="text-4xl sm:text-6xl md:text-7xl font-extrabold tracking-tight text-zinc-950 dark:text-white leading-[1.08] mb-6">
            Command ad campaigns with <br className="hidden sm:inline" />
            <span className="bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 bg-clip-text text-transparent">
              autonomous AI agents.
            </span>
          </h1>

          <p className="text-base sm:text-lg md:text-xl text-muted-foreground max-w-2xl mx-auto mb-10 leading-relaxed">
            Connect Google Ads, Meta Ads, LinkedIn Ads, TikTok, Amazon, ChatGPT, and Microsoft Advertising directly to Claude, Cursor, ChatGPT, or your favorite AI client.
          </p>

          <div className="flex flex-col sm:flex-row gap-3.5 justify-center mb-16">
            <Link href="/sign-up">
              <Button size="lg" className="h-11 px-8 text-sm font-semibold bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-sm gap-2">
                Start Free Trial <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link href="/pricing">
              <Button size="lg" variant="outline" className="h-11 px-7 text-sm font-semibold rounded-xl">
                Compare All Plans
              </Button>
            </Link>
          </div>

          {/* 7 Network Badges Strip */}
          <div className="max-w-4xl mx-auto">
            <p className="text-[11px] font-bold uppercase tracking-widest text-muted-foreground mb-4">
              Integrated Ad Networks
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {AD_NETWORKS.map((net) => (
                <div
                  key={net.name}
                  className="flex flex-col items-center p-3 rounded-2xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-xs hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors"
                >
                  <net.Icon className="w-8 h-8 object-contain mb-2" />
                  <span className="text-xs font-semibold text-foreground text-center">{net.name}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* AI Assistants Grid */}
      <section className="py-16 bg-zinc-50/50 dark:bg-zinc-900/30 border-b border-zinc-200/80 dark:border-zinc-800">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground mb-8">
            Works out of the box with any Model Context Protocol (MCP) client
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            {AI_CLIENTS.map((client) => (
              <div
                key={client.name}
                className="flex items-center gap-3 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-xl px-4 py-2.5 shadow-xs"
              >
                <div
                  className={cn(
                    "w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-bold shadow-xs",
                    client.color
                  )}
                >
                  {client.letter}
                </div>
                <span className="text-xs font-semibold text-foreground">{client.name}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Features Bento-Grid */}
      <section className="py-20 max-w-6xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-2xl mx-auto mb-14">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Enterprise Ad Operations Without the Click-Fatigue
          </h2>
          <p className="text-sm text-muted-foreground mt-2">
            Eliminate repetitive dashboard toggling with intelligent natural language tools.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {FEATURES.map((feat, i) => (
            <div
              key={i}
              className="p-6 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-xs hover:border-zinc-300 dark:hover:border-zinc-700 transition-all flex flex-col justify-between"
            >
              <div>
                <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-4">
                  <feat.icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-semibold text-foreground mb-1.5">{feat.title}</h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">{feat.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Live Prompts Demonstration */}
      <section className="py-16 bg-zinc-950 text-white border-t border-zinc-800">
        <div className="max-w-4xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-10">
            <span className="text-[11px] font-bold tracking-widest text-blue-400 uppercase">
              Proven Production Workflows
            </span>
            <h2 className="text-2xl font-bold mt-2">What you can ask your AI to do right now</h2>
          </div>

          <div className="space-y-3 font-mono text-xs">
            {EXAMPLE_PROMPTS.map((prompt, i) => (
              <div
                key={i}
                className="p-3.5 rounded-xl bg-zinc-900/90 border border-zinc-800 flex items-center gap-3 text-zinc-300 hover:border-blue-500/50 hover:text-white transition-colors"
              >
                <Terminal className="w-4 h-4 text-blue-400 shrink-0" />
                <span className="flex-1">{prompt}</span>
              </div>
            ))}
          </div>

          <div className="text-center mt-10">
            <Link href="/sign-up">
              <Button size="lg" className="bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold h-10 px-6">
                Try with 15 Free Calls <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* How it Works 3 Steps */}
      <section id="how-it-works" className="py-20 max-w-6xl mx-auto px-4 sm:px-6 border-t border-zinc-200/80 dark:border-zinc-800">
        <div className="text-center max-w-xl mx-auto mb-14">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight">Set up in 3 simple steps</h2>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1.5">No code or complex cloud setups required.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              num: "01",
              title: "Connect Your Ad Networks",
              desc: "Authorize Google, Meta, LinkedIn, TikTok, Amazon, ChatGPT, or Microsoft Ads via official OAuth in one click.",
            },
            {
              num: "02",
              title: "Copy Your API Key & Endpoint",
              desc: "Grab your unique API key and MCP server SSE URL from your dashboard in seconds.",
            },
            {
              num: "03",
              title: "Chat with Your AI Agent",
              desc: "Paste the URL into Claude, Cursor, ChatGPT, or Windsurf. Start optimizing campaigns with conversational commands.",
            },
          ].map((item) => (
            <div
              key={item.num}
              className="p-6 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 shadow-xs relative"
            >
              <div className="text-4xl font-extrabold text-zinc-200 dark:text-zinc-800 mb-3 select-none">
                {item.num}
              </div>
              <h3 className="font-semibold text-sm mb-1 text-foreground">{item.title}</h3>
              <p className="text-xs text-muted-foreground leading-relaxed">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}

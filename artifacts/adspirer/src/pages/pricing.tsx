import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { CheckCircle2, Zap, Loader2, ArrowRight, Sparkles, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import { PublicNav, PublicFooter } from "@/components/public-layout";
import { useAuth } from "@/context/auth";
import { useToast } from "@/hooks/use-toast";

const FAQ_ITEMS = [
  {
    q: "What is an MCP server and how does Digital Rubix work?",
    a: "MCP (Model Context Protocol) is the open industry standard enabling AI assistants like Claude, Cursor, and ChatGPT to call external tools safely. Digital Rubix acts as a secure bridge: you link your ad accounts once via OAuth, and your AI can instantly analyze performance, find wasted budget, create campaigns, and update ad sets by executing our 253 live tools.",
  },
  {
    q: "Which AI clients are supported?",
    a: "Any AI supporting MCP works seamlessly: Claude.ai, Cursor, ChatGPT, Claude Code CLI, Windsurf, Gemini CLI, VS Code (Copilot), Cline, and Zed. We provide ready-to-copy configurations for each client on the setup page.",
  },
  {
    q: "Which ad platforms can I manage?",
    a: "Digital Rubix supports 7 major advertising platforms: Google Ads (Search, PMax, Display, YouTube), Meta Ads (Facebook & Instagram), LinkedIn Ads, TikTok Ads, Amazon Ads (Sponsored Products & Brands), ChatGPT Ads, and Microsoft Advertising (Bing Search & LinkedIn Targeting). Pinterest, X Ads, and Reddit are coming soon.",
  },
  {
    q: "What counts as a tool call?",
    a: "A tool call is a single API execution on an ad platform — for example, fetching 30-day performance data, auditing wasted search spend, or creating an ad set. The AI's internal reasoning, failed requests due to disconnected accounts, and rate-limited retries do NOT count against your quota.",
  },
  {
    q: "What happens when I hit my monthly quota limit?",
    a: "Your AI receives a polite limit notification so it can let you know. Your campaigns and ad accounts continue running uninterrupted. You can upgrade mid-month at any time to immediately unlock higher call volumes.",
  },
  {
    q: "Is my ad spend and credentials data secure?",
    a: "Digital Rubix uses official OAuth 2.0. We never store or see your platform passwords. All tokens are encrypted at rest using AES-256 and transmitted exclusively over HTTPS. You can revoke access anytime with one click.",
  },
  {
    q: "Can I manage multiple accounts per platform?",
    a: "Yes. Once connected, your AI can list and switch across multiple customer IDs and ad accounts seamlessly using tools like google_switch_account and meta_get_account_info.",
  },
];

const PLANS = [
  {
    key: "free",
    name: "Free Developer",
    monthlyPrice: 0,
    annualPrice: 0,
    calls: "15",
    desc: "Test the platform and verify MCP tools. No credit card required.",
    features: [
      "15 tool calls / month",
      "All 7 ad platforms",
      "All supported MCP clients",
      "Standard SSE transport",
      "Looker Studio templates",
      "Community support",
    ],
    cta: "Start Free",
    href: "/sign-up",
    highlight: false,
  },
  {
    key: "plus",
    name: "Plus",
    monthlyPrice: 49,
    annualPrice: 39,
    calls: "150",
    desc: "For small business owners and single-brand advertisers.",
    features: [
      "150 tool calls / month",
      "All 7 ad platforms",
      "Priority API rate limits",
      "Wasted spend analyzer",
      "Search term audit automation",
      "Priority email support",
    ],
    cta: "Start Plus",
    highlight: false,
  },
  {
    key: "pro",
    name: "Pro",
    monthlyPrice: 99,
    annualPrice: 79,
    calls: "600",
    desc: "For active performance marketers managing multi-channel spend.",
    features: [
      "600 tool calls / month",
      "All 7 ad platforms",
      "Creative fatigue auto-detection",
      "Cross-network budget reallocation",
      "Custom brand rules & skills",
      "Priority 24/7 Slack & email support",
    ],
    cta: "Start Pro",
    highlight: true,
  },
  {
    key: "max",
    name: "Max",
    monthlyPrice: 199,
    annualPrice: 159,
    calls: "3,000",
    desc: "For agencies and high-volume media buyers.",
    features: [
      "3,000 tool calls / month",
      "All 7 ad platforms",
      "Dedicated account engineer",
      "Looker Studio custom schema builder",
      "Unlimited scheduled tasks",
      "Custom SLA & invoice billing",
    ],
    cta: "Start Max",
    highlight: false,
  },
];

export default function PricingPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [loading, setLoading] = useState<string | null>(null);

  const handleUpgrade = async (planKey: string) => {
    if (!user) {
      navigate("/sign-up");
      return;
    }
    if (planKey === "free") {
      navigate("/dashboard");
      return;
    }
    if (user.plan === planKey) {
      toast({ title: "Current Plan", description: `You're currently active on the ${planKey} tier.` });
      return;
    }

    setLoading(planKey);
    try {
      const res = await fetch("/api/payments/checkout", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: planKey }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Checkout Error", description: data.error ?? "Failed to initiate checkout.", variant: "destructive" });
        return;
      }
      if (data.url) {
        window.location.href = data.url;
      }
    } catch {
      toast({ title: "Network Error", description: "Could not connect to payment processor.", variant: "destructive" });
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="min-h-screen bg-white dark:bg-zinc-950 text-foreground selection:bg-blue-500/20">
      <PublicNav />

      {/* Header */}
      <section className="pt-16 pb-12 text-center max-w-4xl mx-auto px-4 sm:px-6">
        <div className="inline-flex items-center gap-2 bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 rounded-full px-3 py-1 text-xs text-blue-700 dark:text-blue-300 mb-6">
          <Sparkles className="w-3.5 h-3.5 text-blue-600" />
          <span>Transparent, Quota-Based Pricing</span>
        </div>

        <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-zinc-950 dark:text-white mb-4">
          Simple pricing for <br className="hidden sm:inline" />
          <span className="bg-gradient-to-r from-blue-600 to-cyan-500 bg-clip-text text-transparent">
            autonomous ad operations.
          </span>
        </h1>
        <p className="text-sm sm:text-base text-muted-foreground max-w-xl mx-auto mb-8">
          Every plan includes every tool for Google, Meta, LinkedIn and TikTok (Microsoft, Amazon and ChatGPT Ads coming soon).
        </p>

        {/* Toggle */}
        <div className="inline-flex items-center gap-2 bg-zinc-100 dark:bg-zinc-900 p-1 rounded-xl text-xs">
          <button
            onClick={() => setBillingCycle("monthly")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg font-medium transition-all",
              billingCycle === "monthly"
                ? "bg-white dark:bg-zinc-800 text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Monthly Billing
          </button>
          <button
            onClick={() => setBillingCycle("annual")}
            className={cn(
              "flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-medium transition-all",
              billingCycle === "annual"
                ? "bg-white dark:bg-zinc-800 text-foreground shadow-xs font-semibold"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Annual Billing
            <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
              Save 20%
            </span>
          </button>
        </div>
      </section>

      {/* Plans Grid */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-20">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {PLANS.map((plan) => {
            const price = billingCycle === "annual" ? plan.annualPrice : plan.monthlyPrice;
            const isCurrent = user?.plan === plan.key;
            const isLoading = loading === plan.key;

            return (
              <div
                key={plan.key}
                className={cn(
                  "relative rounded-2xl border p-6 flex flex-col justify-between transition-all bg-white dark:bg-zinc-900",
                  plan.highlight
                    ? "border-blue-600 dark:border-blue-500 shadow-lg ring-1 ring-blue-600/20"
                    : "border-zinc-200/80 dark:border-zinc-800 shadow-xs"
                )}
              >
                {plan.highlight && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <span className="bg-blue-600 text-white text-[10px] font-bold uppercase tracking-wider px-3 py-0.5 rounded-full shadow-xs">
                      Recommended
                    </span>
                  </div>
                )}

                <div>
                  <h3 className="text-base font-bold text-foreground">{plan.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1 min-h-[32px]">{plan.desc}</p>

                  <div className="mt-4 mb-2 flex items-baseline gap-1">
                    <span className="text-3xl sm:text-4xl font-extrabold tracking-tight">
                      {price === 0 ? "Free" : `$${price}`}
                    </span>
                    {price > 0 && <span className="text-xs text-muted-foreground font-medium">/ mo</span>}
                  </div>
                  <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 mb-6">
                    {plan.calls} tool calls / month
                  </p>

                  <ul className="space-y-2.5 text-xs text-muted-foreground border-t pt-5">
                    {plan.features.map((feat, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span className="leading-tight">{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="mt-8 pt-4">
                  {isCurrent ? (
                    <Button variant="outline" size="sm" className="w-full text-xs font-semibold" disabled>
                      Active Plan
                    </Button>
                  ) : plan.key === "free" ? (
                    <Link href="/sign-up" className="w-full">
                      <Button variant="outline" size="sm" className="w-full text-xs font-semibold">
                        Get Started Free
                      </Button>
                    </Link>
                  ) : (
                    <Button
                      size="sm"
                      className={cn(
                        "w-full text-xs font-semibold shadow-xs",
                        plan.highlight
                          ? "bg-blue-600 hover:bg-blue-700 text-white"
                          : "bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900"
                      )}
                      disabled={isLoading}
                      onClick={() => handleUpgrade(plan.key)}
                    >
                      {isLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : plan.cta}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* FAQ Section */}
      <section className="py-16 bg-zinc-50/60 dark:bg-zinc-900/40 border-t border-zinc-200/80 dark:border-zinc-800">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <div className="text-center mb-10">
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Frequently Asked Questions
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Everything you need to know about the Digital Rubix MCP server and subscriptions.
            </p>
          </div>

          <Accordion type="single" collapsible className="w-full space-y-3">
            {FAQ_ITEMS.map((item, i) => (
              <AccordionItem
                key={i}
                value={`faq-${i}`}
                className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl px-5 shadow-xs"
              >
                <AccordionTrigger className="text-sm font-semibold text-foreground py-4 hover:no-underline">
                  {item.q}
                </AccordionTrigger>
                <AccordionContent className="text-xs text-muted-foreground leading-relaxed pb-4">
                  {item.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <PublicFooter />
    </div>
  );
}

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/auth";
import {
  CheckCircle2, Zap, CreditCard, ExternalLink, Loader2, CheckCircle, ShieldCheck, Sparkles, HelpCircle, ArrowUpRight
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

interface PlanDefinition {
  key: string;
  label: string;
  monthlyPrice: number;
  annualPrice: number;
  calls: number;
  popular?: boolean;
  features: string[];
}

const PLANS: PlanDefinition[] = [
  {
    key: "free",
    label: "Free",
    monthlyPrice: 0,
    annualPrice: 0,
    calls: 15,
    features: [
      "15 tool calls / month",
      "All 7 ad platforms (Google, Meta, LinkedIn, TikTok, Amazon, ChatGPT, Microsoft)",
      "Standard MCP SSE transport",
      "Community support",
      "Looker Studio templates",
    ],
  },
  {
    key: "plus",
    label: "Plus",
    monthlyPrice: 49,
    annualPrice: 39,
    calls: 150,
    popular: true,
    features: [
      "150 tool calls / month",
      "All 7 ad platforms",
      "Priority API rate limits",
      "Wasted spend analyzer",
      "Multi-account switching",
      "Priority email support",
    ],
  },
  {
    key: "pro",
    label: "Pro",
    monthlyPrice: 99,
    annualPrice: 79,
    calls: 600,
    features: [
      "600 tool calls / month",
      "All 7 ad platforms",
      "Creative fatigue auto-detection",
      "Cross-network budget reallocation",
      "Custom brand rules & skills",
      "Priority 24/7 Slack & email support",
    ],
  },
  {
    key: "max",
    label: "Max",
    monthlyPrice: 199,
    annualPrice: 159,
    calls: 3000,
    features: [
      "3,000 tool calls / month",
      "All 7 ad platforms",
      "Dedicated account engineer",
      "Looker Studio custom schema builder",
      "Unlimited scheduled brief automations",
      "Custom SLA & enterprise invoicing",
    ],
  },
];

const PLAN_BADGES: Record<string, string> = {
  free: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  plus: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300",
  pro: "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300",
  max: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
};

function apiFetch(path: string, opts?: RequestInit) {
  return fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(opts?.headers ?? {}) },
    ...opts,
  });
}

export default function BillingPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const [loadingPortal, setLoadingPortal] = useState(false);

  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const justUpgraded = params.get("upgraded") === "1";
  const upgradedPlan = params.get("plan");

  const currentPlan = user?.plan ?? "free";

  const { data } = useQuery({
    queryKey: ["me"],
    queryFn: () => apiFetch("/api/user/me").then((r) => r.json()),
  });

  const usage = data?.usage ?? { used: 0, limit: 15, plan: currentPlan };
  const usagePercent = Math.min(100, (usage.used / (usage.limit || 1)) * 100);
  const currentPlanInfo = PLANS.find((p) => p.key === currentPlan) ?? PLANS[0];

  const handleCheckout = async (planKey: string) => {
    setLoadingPlan(planKey);
    try {
      const res = await apiFetch("/api/payments/checkout", {
        method: "POST",
        body: JSON.stringify({ plan: planKey }),
      });
      const resData = await res.json();
      if (!res.ok) {
        toast({
          title: "Checkout Error",
          description: resData.error ?? "Could not initiate checkout.",
          variant: "destructive",
        });
        return;
      }
      if (resData.url) {
        window.location.href = resData.url;
      }
    } catch {
      toast({
        title: "Network Error",
        description: "Could not connect to payment processor. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoadingPlan(null);
    }
  };

  const handlePortal = async () => {
    setLoadingPortal(true);
    try {
      const res = await apiFetch("/api/payments/portal");
      const resData = await res.json();
      if (!res.ok) {
        toast({
          title: "Billing Portal Error",
          description: resData.error ?? "Could not open billing portal.",
          variant: "destructive",
        });
        return;
      }
      if (resData.url) {
        window.location.href = resData.url;
      }
    } catch {
      toast({
        title: "Network Error",
        description: "Could not connect to billing portal.",
        variant: "destructive",
      });
    } finally {
      setLoadingPortal(false);
    }
  };

  return (
    <div className="w-full space-y-8 pb-24 min-w-0">
      {/* Header */}
      <div className="border-b pb-5">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-blue-600/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <CreditCard className="w-4 h-4" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Subscription &amp; Billing
          </h1>
          <Badge variant="outline" className="text-xs font-medium border-emerald-200 text-emerald-700 bg-emerald-50/50">
            Active Tier: {currentPlanInfo.label}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground mt-1.5 max-w-2xl">
          Scale your advertising workflows across Google, Meta, LinkedIn and TikTok with predictable, transparent monthly quotas.
        </p>
      </div>

      {justUpgraded && (
        <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200/80 rounded-2xl text-emerald-900 shadow-xs">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
          <div className="text-xs sm:text-sm">
            <p className="font-semibold">Upgrade successful!</p>
            <p className="text-emerald-700 mt-0.5">
              Welcome to the {upgradedPlan ? PLANS.find((p) => p.key === upgradedPlan)?.label ?? upgradedPlan : "new"} tier. Your tool call limit has been increased.
            </p>
          </div>
        </div>
      )}

      {/* Current Plan Overview Card */}
      <Card className="shadow-xs border-zinc-200/80 dark:border-zinc-800 bg-gradient-to-br from-white via-white to-zinc-50/50 dark:from-zinc-900 dark:via-zinc-900 dark:to-zinc-950">
        <CardHeader className="pb-3 border-b">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle className="text-base font-semibold">Active Subscription</CardTitle>
                <Badge className={cn("text-xs font-semibold px-2.5 py-0.5 rounded-full border-0", PLAN_BADGES[currentPlan])}>
                  {currentPlanInfo.label} Plan
                </Badge>
              </div>
              <CardDescription className="text-xs mt-1">
                {currentPlanInfo.monthlyPrice === 0
                  ? "Free Developer Tier · 15 tool calls / month"
                  : `$${currentPlanInfo.monthlyPrice} / month · Billed monthly`}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {currentPlan !== "free" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handlePortal}
                  disabled={loadingPortal}
                  className="h-8 text-xs gap-1.5"
                >
                  {loadingPortal ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
                  Manage in Stripe Portal
                </Button>
              )}
              {currentPlan !== "max" && (
                <Button
                  size="sm"
                  className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white gap-1.5 shadow-xs"
                  onClick={() => {
                    const next = currentPlan === "free" ? "plus" : currentPlan === "plus" ? "pro" : "max";
                    handleCheckout(next);
                  }}
                  disabled={!!loadingPlan}
                >
                  {loadingPlan ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                  Upgrade Tier
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          {/* Progress bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-muted-foreground">Monthly Tool Quota Consumption</span>
              <span className="font-semibold text-foreground">
                {usage.used.toLocaleString()} / {usage.limit.toLocaleString()} calls used ({usagePercent.toFixed(0)}%)
              </span>
            </div>
            <div className="h-2.5 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden p-0.5">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500",
                  usagePercent > 85 ? "bg-amber-500" : "bg-blue-600"
                )}
                style={{ width: `${Math.max(2, usagePercent)}%` }}
              />
            </div>
            {usagePercent > 85 && (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Approaching monthly limit. Upgrade tier to prevent tool rate limits.
              </p>
            )}
          </div>

          {/* Included Features */}
          <div className="pt-2 border-t grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 text-xs text-muted-foreground">
            {currentPlanInfo.features.map((feat, i) => (
              <div key={i} className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{feat}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* All Plans Section */}
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-foreground">Compare All Plans</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              All plans include every tool for Google, Meta, LinkedIn and TikTok (Microsoft, Amazon and ChatGPT Ads coming soon).
            </p>
          </div>

          {/* Billing Cycle Toggle */}
          <div className="flex items-center gap-2 self-start sm:self-auto bg-zinc-100 dark:bg-zinc-800 p-1 rounded-xl text-xs">
            <button
              onClick={() => setBillingCycle("monthly")}
              className={cn(
                "px-3 py-1.5 rounded-lg font-medium transition-all",
                billingCycle === "monthly"
                  ? "bg-white dark:bg-zinc-900 text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Monthly
            </button>
            <button
              onClick={() => setBillingCycle("annual")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all",
                billingCycle === "annual"
                  ? "bg-white dark:bg-zinc-900 text-foreground shadow-xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Annual
              <span className="bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 text-[10px] px-1.5 py-0.2 rounded-full font-bold">
                Save 20%
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PLANS.map((plan) => {
            const isCurrent = currentPlan === plan.key;
            const price = billingCycle === "annual" ? plan.annualPrice : plan.monthlyPrice;
            const isLoading = loadingPlan === plan.key;
            const isDowngrade =
              PLANS.findIndex((p) => p.key === plan.key) < PLANS.findIndex((p) => p.key === currentPlan);

            return (
              <Card
                key={plan.key}
                className={cn(
                  "relative flex flex-col justify-between transition-all duration-200 border-zinc-200/80 dark:border-zinc-800",
                  plan.popular && "border-blue-500 dark:border-blue-500 shadow-md ring-1 ring-blue-500/20",
                  isCurrent && "bg-blue-50/20 dark:bg-blue-950/10 border-blue-300 dark:border-blue-800"
                )}
              >
                {plan.popular && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                    <span className="bg-blue-600 text-white text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full shadow-xs">
                      Most Popular
                    </span>
                  </div>
                )}

                <CardHeader className="pb-3 pt-5">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-base font-semibold">{plan.label}</CardTitle>
                    {isCurrent && (
                      <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 rounded-full px-2 py-0.5">
                        Current
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold tracking-tight">
                        {price === 0 ? "Free" : `$${price}`}
                      </span>
                      {price > 0 && (
                        <span className="text-xs text-muted-foreground font-medium">/ month</span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 mt-1">
                      {plan.calls.toLocaleString()} MCP tool calls / mo
                    </p>
                  </div>
                </CardHeader>

                <CardContent className="pt-0 flex-1 flex flex-col justify-between">
                  <ul className="space-y-2 mb-6 border-t pt-4 text-xs text-muted-foreground">
                    {plan.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        <span className="leading-tight">{feat}</span>
                      </li>
                    ))}
                  </ul>

                  <div>
                    {isCurrent ? (
                      <Button variant="outline" size="sm" className="w-full text-xs font-semibold" disabled>
                        Active Plan
                      </Button>
                    ) : plan.key === "free" ? (
                      <Button variant="outline" size="sm" className="w-full text-xs font-semibold" disabled={isDowngrade}>
                        {isDowngrade ? "Downgrade via Portal" : "Free Forever"}
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className={cn(
                          "w-full text-xs font-semibold shadow-xs",
                          plan.popular
                            ? "bg-blue-600 hover:bg-blue-700 text-white"
                            : "bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:hover:bg-white text-white dark:text-zinc-900"
                        )}
                        disabled={isLoading || isDowngrade}
                        onClick={() => handleCheckout(plan.key)}
                      >
                        {isLoading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isDowngrade ? (
                          "Downgrade in Portal"
                        ) : (
                          `Upgrade to ${plan.label}`
                        )}
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Security & Payment Provider Footer */}
      <Card className="border-dashed bg-zinc-50/50 dark:bg-zinc-900/30 text-xs text-muted-foreground">
        <CardContent className="py-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Enterprise grade billing powered by <strong>Stripe</strong> &amp; <strong>Razorpay</strong>. 256-bit SSL encryption. Cancel anytime.
            </span>
          </div>
          <button
            onClick={handlePortal}
            disabled={loadingPortal}
            className="text-blue-600 hover:underline font-medium inline-flex items-center gap-1 shrink-0"
          >
            Open Self-Service Portal <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </CardContent>
      </Card>
    </div>
  );
}

import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, Loader2, MessageSquare, MousePointerClick, RefreshCw, Users, Wallet, Link2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { money, PLATFORM_NAME } from "@/components/factory-plain";
import { askAssistant } from "@/lib/ask";

interface PerfAccount {
  platform: string; id: string; name: string | null; currency: string | null; liveCampaigns: number; campaigns: number;
  spend?: number; clicks?: number; impressions?: number; leads?: number; error?: string;
}
interface Perf { days: number; checkedAt: string; accounts: PerfAccount[] }

async function load(days: string, fresh: boolean): Promise<Perf> {
  const r = await fetch(`/api/agentic/performance?days=${days}${fresh ? "&fresh=1" : ""}`, { credentials: "include" });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "Could not load");
  return j;
}

const num = (n?: number) => Math.round(n ?? 0).toLocaleString("en-IN");

/** Performance: what the ad accounts managed here spent and got, in each account's own currency. Read only. */
export default function PerformancePage() {
  const [, navigate] = useLocation();
  const [days, setDays] = useState("7");
  const [fresh, setFresh] = useState(0);
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["performance", days, fresh], queryFn: () => load(days, fresh > 0), staleTime: 5 * 60_000,
  });
  const ok = (data?.accounts ?? []).filter((a) => !a.error);
  const failed = (data?.accounts ?? []).filter((a) => a.error);
  // Totals per currency: never add ₹ and $ together.
  const totals = new Map<string, { spend: number; clicks: number; leads: number; impressions: number }>();
  for (const a of ok) {
    const c = a.currency ?? "—"; const t = totals.get(c) ?? { spend: 0, clicks: 0, leads: 0, impressions: 0 };
    t.spend += a.spend ?? 0; t.clicks += a.clicks ?? 0; t.leads += a.leads ?? 0; t.impressions += a.impressions ?? 0; totals.set(c, t);
  }
  const ask = (q: string) => askAssistant(q, navigate);
  const range = days === "7" ? "last 7 days" : `last ${days} days`;

  return (
    <div className="w-full min-w-0 space-y-5 pb-16">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><BarChart3 className="h-6 w-6" /> Performance</h1>
          <p className="text-sm text-muted-foreground">What your ad accounts spent and got, in each account's own currency. Only read from Google / Meta, nothing is changed.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border p-0.5">
            {["7", "14", "30"].map((d) => (
              <button key={d} onClick={() => setDays(d)} className={`rounded-md px-3 py-1 text-sm ${days === d ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{d} days</button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => setFresh((f) => f + 1)} disabled={isFetching} title="Read the ad accounts again">
            <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {isLoading && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading your ad accounts… (first time can take up to a minute)</div>}
      {error && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">Could not load: {(error as Error).message}</div>}

      {data && data.accounts.length === 0 && (
        <Card><CardContent className="space-y-3 p-6 text-center">
          <Link2 className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="font-medium">No campaigns in the panel yet</p>
          <p className="text-sm text-muted-foreground">Connect an ad account, then ask the assistant to make a campaign. Campaigns made outside the panel are brought in automatically.</p>
          <div className="flex justify-center gap-2"><Link href="/connections"><Button variant="outline">Ad accounts</Button></Link><Link href="/chat"><Button>Open Ads Assistant</Button></Link></div>
        </CardContent></Card>
      )}

      {[...totals.entries()].map(([cur, t]) => (
        <div key={cur} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { icon: <Wallet className="h-4 w-4" />, label: "Spent", value: money(t.spend, cur === "—" ? null : cur), sub: range },
            { icon: <MousePointerClick className="h-4 w-4" />, label: "Clicks", value: num(t.clicks), sub: t.clicks ? `${money(t.spend / t.clicks, cur === "—" ? null : cur)} per click` : "no clicks yet" },
            { icon: <Users className="h-4 w-4" />, label: "Leads / conversions", value: num(t.leads), sub: t.leads ? `${money(t.spend / t.leads, cur === "—" ? null : cur)} per lead` : "none counted yet" },
            { icon: <BarChart3 className="h-4 w-4" />, label: "Times shown", value: num(t.impressions), sub: t.impressions ? `${((t.clicks / t.impressions) * 100).toFixed(1)}% clicked` : "—" },
          ].map((c) => (
            <Card key={c.label}><CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{c.icon}{c.label}{totals.size > 1 ? ` (${cur})` : ""}</div>
              <div className="mt-1 text-2xl font-semibold">{c.value}</div>
              <div className="text-xs text-muted-foreground">{c.sub}</div>
            </CardContent></Card>
          ))}
        </div>
      ))}

      {data && data.accounts.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">By ad account</CardTitle>
            <CardDescription>Only accounts that have campaigns in the panel. Checked {new Date(data.checkedAt).toLocaleString()}.</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            {[...ok].sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0)).map((a) => (
              <div key={a.platform + a.id} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{a.name ?? a.id}</div>
                  <div className="text-xs text-muted-foreground">{PLATFORM_NAME[a.platform] ?? a.platform} · {a.liveCampaigns} switched on · {a.campaigns} campaign{a.campaigns === 1 ? "" : "s"} in the panel</div>
                </div>
                <div className="grid grid-cols-4 gap-3 text-right text-sm sm:w-[26rem]">
                  <div><div className="text-[11px] text-muted-foreground">Spent</div><b>{money(a.spend ?? 0, a.currency)}</b></div>
                  <div><div className="text-[11px] text-muted-foreground">Clicks</div>{num(a.clicks)}</div>
                  <div><div className="text-[11px] text-muted-foreground">Leads</div>{num(a.leads)}</div>
                  <div><div className="text-[11px] text-muted-foreground">Per lead</div>{a.leads ? money((a.spend ?? 0) / a.leads, a.currency) : "—"}</div>
                </div>
                <Button size="sm" variant="ghost" className="self-start sm:self-center" onClick={() => ask(`How is the ad account "${a.name ?? a.id}" (${PLATFORM_NAME[a.platform]}) doing in the ${range}? Which campaigns are good or bad, and what should I change?`)}>
                  <MessageSquare className="mr-1 h-4 w-4" />Ask the AI
                </Button>
              </div>
            ))}
            {failed.map((a) => (
              <div key={a.platform + a.id} className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <div className="min-w-0"><b>{a.name ?? a.id}</b> ({PLATFORM_NAME[a.platform] ?? a.platform}): could not read the numbers right now.
                  <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Technical details</summary>{a.error}</details></div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">Ask the AI about results</CardTitle>
          <CardDescription>Opens a new chat with the question typed in. You press Send.</CardDescription></CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {[
            `Give me a simple report of all my campaigns for the ${range}: spend, leads, cost per lead, best and worst.`,
            "Which of my campaigns are wasting money? Show the search terms or ads to stop.",
            "Where can I get more leads for the same budget? Suggest changes I can approve.",
            "Compare Google and Meta for my accounts this month: which gives cheaper leads?",
          ].map((q) => <button key={q} onClick={() => ask(q)} className="rounded-lg border bg-background px-3 py-2 text-left text-sm hover:bg-muted/50">{q}</button>)}
        </CardContent>
      </Card>
    </div>
  );
}

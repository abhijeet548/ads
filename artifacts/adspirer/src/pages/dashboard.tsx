import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, X, BarChart3, ChevronRight, Loader2, MessageSquare, MousePointerClick, RefreshCw, Users, Wallet, Link2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { money, PLATFORM_NAME } from "@/components/factory-plain";
import { askAssistant } from "@/lib/ask";

interface PerfAccount {
  platform: string; id: string; name: string | null; currency: string | null; liveCampaigns: number; campaigns: number;
  spend?: number; clicks?: number; impressions?: number; leads?: number; error?: string; accountStatus?: string;
  prev?: { spend: number; clicks: number; leads: number }; trend?: number[];
  month?: { spend: number; projected: number; daysLeft: number; label: string };
  watch?: { kind: string; text: string }[];
  watched?: boolean;
}
interface CampRow { name: string; spend: number; clicks: number; impressions: number; leads: number }
interface Perf { days: number; checkedAt: string; accounts: PerfAccount[] }

async function load(days: string, fresh: boolean): Promise<Perf> {
  const r = await fetch(`/api/agentic/performance?days=${days}${fresh ? "&fresh=1" : ""}`, { credentials: "include" });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "Could not load");
  return j;
}

async function call(path: string, method: string, body?: unknown) {
  const r = await fetch(`/api/agentic${path}`, { method, credentials: "include", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? "Something went wrong");
  return j;
}
const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");

/** Pick an active account (no campaigns in the panel) to follow here. Search reads the panel's own list: no Google call. */
function AddAccount({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [show, setShow] = useState(50);
  const { data, isLoading, isFetching } = useQuery<{ accounts: { platform: string; id: string; name: string | null }[]; total: number; watched: number; limit: number }>({
    queryKey: ["watchable", q, show], queryFn: () => call(`/performance/watchable?q=${encodeURIComponent(q)}&show=${show}`, "GET"), enabled: open, staleTime: 60_000,
    placeholderData: (prev) => prev,
  });
  const add = useMutation({ mutationFn: (a: { platform: string; id: string }) => call("/performance/watch", "POST", { platform: a.platform, accountId: a.id }), onSuccess: () => { setOpen(false); setQ(""); onDone(); } });
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}><Plus className="mr-1 h-4 w-4" />Add account</Button>;
  const full = data ? data.watched >= data.limit : false;
  return (
    <div className="w-full space-y-2 rounded-lg border bg-muted/30 p-3 sm:w-96">
      <div className="flex items-center gap-2">
        <input autoFocus className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" placeholder="Search name or ID" value={q} onChange={(e) => { setQ(e.target.value); setShow(50); }} />
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)} aria-label="Close"><X className="h-4 w-4" /></Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {data ? <><b>{data.total.toLocaleString("en-IN")}</b> active Google Ads account{data.total === 1 ? "" : "s"}{q ? " match" : ""} (without campaigns in the panel). </> : null}
        Only read, never changed. {data ? `You can add up to ${data.limit}; ${data.watched} added so far.` : ""}
      </p>
      {full && <p className="text-xs text-amber-800 dark:text-amber-300">The list is full. Remove an added account first.</p>}
      {add.error && <p className="text-xs text-red-700 dark:text-red-400">{(add.error as Error).message}</p>}
      <div className="max-h-64 space-y-1 overflow-y-auto">
        {isLoading && <div className="flex items-center gap-2 p-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading…</div>}
        {data?.accounts.length === 0 && <p className="p-2 text-xs text-muted-foreground">No active account matches.</p>}
        {data?.accounts.map((a) => (
          <button key={a.id} disabled={full || add.isPending} onClick={() => add.mutate(a)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50">
            <span className="min-w-0 flex-1 truncate">{a.name ?? "No name"}</span>
            <span className="font-mono text-xs text-muted-foreground">{fmtId(a.id)}</span>
            <Plus className="h-3.5 w-3.5 text-primary" />
          </button>
        ))}
        {data && data.accounts.length < data.total && (
          <button className="w-full rounded-md p-1.5 text-xs text-primary hover:bg-muted" disabled={isFetching} onClick={() => setShow(show + 100)}>
            {isFetching ? "Loading…" : `Show more (${(data.total - data.accounts.length).toLocaleString("en-IN")} more)`}
          </button>
        )}
      </div>
    </div>
  );
}

const num = (n?: number) => Math.round(n ?? 0).toLocaleString("en-IN");
/** "+12% vs previous 7 days" (green when better: more leads, or less spend for the same). */
function Change({ now, before, goodUp = true }: { now: number; before?: number; goodUp?: boolean | null }) {
  if (before === undefined) return null;
  if (!before) return now ? <span className="text-[11px] text-muted-foreground">new</span> : null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return <span className="text-[11px] text-muted-foreground">same</span>;
  const good = goodUp ? pct > 0 : pct < 0;
  const tone = goodUp === null ? "text-muted-foreground" : good ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400";
  return <span className={`text-[11px] font-medium ${tone}`}>{pct > 0 ? "▲" : "▼"} {Math.abs(pct)}%</span>;
}
function Trend({ values }: { values?: number[] }) {
  if (!values?.length) return null;
  const max = Math.max(...values, 1);
  return (
    <div className="flex h-6 items-end gap-px" title="Spend per day">
      {values.map((v, i) => <div key={i} className="w-1.5 rounded-sm bg-primary/60" style={{ height: `${Math.max(2, (v / max) * 24)}px` }} />)}
    </div>
  );
}
const label = (a: PerfAccount) => (a.name && a.name.replace(/-/g, "") !== a.id.replace(/-/g, "") ? a.name : a.id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3"));

/** The account's campaigns for the same days (loaded when the row is opened). */
function Campaigns({ a, days }: { a: PerfAccount; days: string }) {
  const { data, isLoading, error } = useQuery<{ campaigns: CampRow[] }>({
    queryKey: ["performance-campaigns", a.platform, a.id, days],
    queryFn: async () => { const r = await fetch(`/api/agentic/performance/${a.platform}/${encodeURIComponent(a.id)}/campaigns?days=${days}`, { credentials: "include" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Could not load"); return j; },
    staleTime: 5 * 60_000,
  });
  if (isLoading) return <div className="flex items-center gap-2 px-1 py-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading campaigns…</div>;
  if (error) return <p className="px-1 py-2 text-xs text-muted-foreground">Could not read the campaigns right now.</p>;
  const list = data?.campaigns ?? [];
  if (!list.length) return <p className="px-1 py-2 text-xs text-muted-foreground">No campaign spent or was shown in this period.</p>;
  return (
    <div className="mt-2 overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[34rem] text-sm">
        <thead className="bg-muted/50 text-[11px] text-muted-foreground"><tr>
          <th className="px-3 py-1.5 text-left font-medium">Campaign</th><th className="px-2 text-right font-medium">Spent</th><th className="px-2 text-right font-medium">Clicks</th>
          <th className="px-2 text-right font-medium">Leads</th><th className="px-3 text-right font-medium">Per lead</th></tr></thead>
        <tbody>{list.map((c, i) => {
          const noLeads = c.spend > 0 && c.leads === 0;
          return (
            <tr key={i} className="border-t">
              <td className="max-w-[18rem] truncate px-3 py-1.5" title={c.name}>{c.name}</td>
              <td className="px-2 text-right tabular-nums">{money(c.spend, a.currency)}</td>
              <td className="px-2 text-right tabular-nums">{num(c.clicks)}</td>
              <td className={`px-2 text-right tabular-nums ${noLeads ? "font-semibold text-amber-700 dark:text-amber-300" : ""}`}>{num(c.leads)}</td>
              <td className="px-3 text-right tabular-nums">{c.leads ? money(c.spend / c.leads, a.currency) : "—"}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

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
  const totals = new Map<string, { spend: number; clicks: number; leads: number; impressions: number; prev?: { spend: number; clicks: number; leads: number }; month?: { spend: number; projected: number } }>();
  for (const a of ok) {
    const c = a.currency ?? "—"; const t = totals.get(c) ?? { spend: 0, clicks: 0, leads: 0, impressions: 0 };
    t.spend += a.spend ?? 0; t.clicks += a.clicks ?? 0; t.leads += a.leads ?? 0; t.impressions += a.impressions ?? 0;
    if (a.prev) { t.prev = t.prev ?? { spend: 0, clicks: 0, leads: 0 }; t.prev.spend += a.prev.spend; t.prev.clicks += a.prev.clicks; t.prev.leads += a.prev.leads; }
    else if ((a.spend ?? 0) > 0) (t as any).incomplete = true;
    if (a.month) { t.month = t.month ?? { spend: 0, projected: 0 }; t.month.spend += a.month.spend; t.month.projected += a.month.projected; }
    totals.set(c, t);
  }
  for (const t of totals.values()) if ((t as any).incomplete) t.prev = undefined;   // an account without a full previous period would skew the total
  const looks = ok.flatMap((a) => (a.watch ?? []).map((w) => ({ a, w })));
  const monthLabel = ok.find((a) => a.month)?.month?.label;
  const ask = (q: string) => askAssistant(q, navigate);
  const qc = useQueryClient();
  const reload = () => { void qc.invalidateQueries({ queryKey: ["performance"] }); };
  const remove = useMutation({ mutationFn: (a: PerfAccount) => call(`/performance/watch/${a.platform}/${a.id}`, "DELETE"), onSuccess: reload });
  const [open, setOpen] = useState<string | null>(null);
  const [showQuiet, setShowQuiet] = useState(false);
  const sorted = [...ok].sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0));
  const spending = sorted.filter((a) => (a.spend ?? 0) > 0 || (a.clicks ?? 0) > 0 || a.watched);
  const quiet = sorted.filter((a) => !spending.includes(a));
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
          <div className="flex flex-wrap justify-center gap-2"><Link href="/connections"><Button variant="outline">Ad accounts</Button></Link><Link href="/chat"><Button>Open Ads Assistant</Button></Link></div>
          <div className="flex justify-center"><AddAccount onDone={reload} /></div>
        </CardContent></Card>
      )}

      {[...totals.entries()].map(([cur, t]) => (
        <div key={cur} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { icon: <Wallet className="h-4 w-4" />, label: "Spent", value: money(t.spend, cur === "—" ? null : cur), sub: range, change: <Change now={t.spend} before={t.prev?.spend} goodUp={null} /> },
            { icon: <MousePointerClick className="h-4 w-4" />, label: "Clicks", value: num(t.clicks), sub: t.clicks ? `${money(t.spend / t.clicks, cur === "—" ? null : cur)} per click` : "no clicks yet", change: <Change now={t.clicks} before={t.prev?.clicks} /> },
            { icon: <Users className="h-4 w-4" />, label: "Leads / conversions", value: num(t.leads), sub: t.leads ? `${money(t.spend / t.leads, cur === "—" ? null : cur)} per lead` : "none counted yet", change: <Change now={t.leads} before={t.prev?.leads} /> },
            t.month
              ? { icon: <BarChart3 className="h-4 w-4" />, label: `${monthLabel ?? "This month"} so far`, value: money(t.month.spend, cur === "—" ? null : cur), sub: `≈ ${money(t.month.projected, cur === "—" ? null : cur)} by month end at this pace`, change: null }
              : { icon: <BarChart3 className="h-4 w-4" />, label: "Times shown", value: num(t.impressions), sub: t.impressions ? `${((t.clicks / t.impressions) * 100).toFixed(1)}% clicked` : "—", change: null },
          ].map((c) => (
            <Card key={c.label}><CardContent className="p-4">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{c.icon}{c.label}{totals.size > 1 ? ` (${cur})` : ""}</div>
              <div className="mt-1 flex items-baseline gap-2"><span className="text-2xl font-semibold">{c.value}</span>{c.change}</div>
              <div className="text-xs text-muted-foreground">{c.sub}{c.change && t.prev ? ` · vs the ${days} days before` : ""}</div>
            </CardContent></Card>
          ))}
        </div>
      ))}

      {looks.length > 0 && (
        <Card className="border-amber-300 dark:border-amber-900">
          <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-300" />Needs a look ({looks.length})</CardTitle>
            <CardDescription>From the day-by-day numbers of the last full days. Nothing was changed; ask the AI or open the account.</CardDescription></CardHeader>
          <CardContent className="space-y-2">
            {looks.map(({ a, w }, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-lg border p-3 text-sm sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1"><b>{label(a)}</b> <span className="text-muted-foreground">· {PLATFORM_NAME[a.platform] ?? a.platform}</span><div>{w.text}</div></div>
                <Button size="sm" variant="outline" className="self-start sm:self-center" onClick={() => ask(`In the Google Ads account "${label(a)}" (${a.id}): ${w.text} Find the reason (campaigns, search terms, tracking, budgets, approvals) and suggest what to change. Do not change anything yet.`)}>
                  <MessageSquare className="mr-1 h-4 w-4" />Ask the AI
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {data && data.accounts.length > 0 && (
        <Card>
          <CardHeader className="flex flex-col gap-2 pb-3 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
            <div className="space-y-1.5"><CardTitle className="text-base">By ad account</CardTitle>
              <CardDescription>Accounts with campaigns in the panel, plus any you added. Most spend first; click one to see its campaigns. Checked {new Date(data.checkedAt).toLocaleString()}.</CardDescription></div>
            <AddAccount onDone={reload} />
          </CardHeader>
          <CardContent className="space-y-2">
            {spending.length === 0 && <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No account spent anything in the {range}.</p>}
            {[...spending, ...(showQuiet ? quiet : [])].map((a) => {
              const k = a.platform + a.id;
              const noLeads = (a.spend ?? 0) > 0 && !a.leads;
              return (
                <div key={k} className={`rounded-lg border p-3 ${noLeads ? "border-amber-300 dark:border-amber-900" : ""}`}>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === k ? null : k)}>
                      <div className="flex flex-wrap items-center gap-2">
                        <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition ${open === k ? "rotate-90" : ""}`} />
                        <span className="truncate font-medium">{label(a)}</span>
                        {a.accountStatus === "SUSPENDED" && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950/60 dark:text-red-300">Suspended</span>}
                        {a.watched && a.campaigns === 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">Added</span>}
                        {noLeads && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">Spent, no leads</span>}
                      </div>
                      <div className="pl-6 text-xs text-muted-foreground">{PLATFORM_NAME[a.platform] ?? a.platform}{a.campaigns ? <> · {a.liveCampaigns} switched on · {a.campaigns} in the panel</> : null}{open === k ? "" : " · click for campaigns"}</div>
                      {a.month && <div className="pl-6 text-xs text-muted-foreground">{a.month.label}: {money(a.month.spend, a.currency)} so far · ≈ {money(a.month.projected, a.currency)} by month end</div>}
                    </button>
                    {a.watched && <button className="self-start text-xs text-muted-foreground hover:text-red-700 sm:self-center" disabled={remove.isPending} onClick={() => remove.mutate(a)} title="Stop showing this account here">Remove</button>}
                    <div className="hidden lg:block"><Trend values={a.trend} /></div>
                    <div className="grid grid-cols-4 gap-3 text-right text-sm sm:w-[26rem]">
                      <div><div className="text-[11px] text-muted-foreground">Spent</div><b>{money(a.spend ?? 0, a.currency)}</b><div><Change now={a.spend ?? 0} before={a.prev?.spend} goodUp={null} /></div></div>
                      <div><div className="text-[11px] text-muted-foreground">Clicks</div>{num(a.clicks)}<div><Change now={a.clicks ?? 0} before={a.prev?.clicks} /></div></div>
                      <div><div className="text-[11px] text-muted-foreground">Leads</div>{num(a.leads)}<div><Change now={a.leads ?? 0} before={a.prev?.leads} /></div></div>
                      <div><div className="text-[11px] text-muted-foreground">Per lead</div>{a.leads ? money((a.spend ?? 0) / a.leads, a.currency) : "—"}</div>
                    </div>
                    <Button size="sm" variant="ghost" className="self-start sm:self-center" onClick={() => ask(noLeads
                      ? `The ad account "${label(a)}" (${PLATFORM_NAME[a.platform]}) spent ${money(a.spend ?? 0, a.currency)} in the ${range} but counted no leads. Is conversion tracking set up correctly, and which campaigns or search terms are wasting money?`
                      : `How is the ad account "${label(a)}" (${PLATFORM_NAME[a.platform]}) doing in the ${range}? Which campaigns are good or bad, and what should I change?`)}>
                      <MessageSquare className="mr-1 h-4 w-4" />Ask the AI
                    </Button>
                  </div>
                  {open === k && <Campaigns a={a} days={days} />}
                </div>
              );
            })}
            {quiet.length > 0 && (
              <button className="w-full rounded-lg border border-dashed p-2 text-sm text-muted-foreground hover:bg-muted/40" onClick={() => setShowQuiet(!showQuiet)}>
                {showQuiet ? "Hide" : "Show"} {quiet.length} account{quiet.length === 1 ? "" : "s"} with no spend in the {range}
              </button>
            )}
            {failed.map((a) => (
              <div key={a.platform + a.id} className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" />
                <div className="min-w-0"><b>{label(a)}</b> ({PLATFORM_NAME[a.platform] ?? a.platform}): could not read the numbers right now.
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

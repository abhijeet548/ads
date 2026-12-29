import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AccountAppeals } from "@/components/account-appeals";
import { LandingTags } from "@/components/landing-tags";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Acc = { platform: string; accountId: string; name: string | null; status: string; statusWords: string; changedAt: string; inUse: boolean; sinceFirstCheck: boolean; managerId?: string | null; managerName?: string | null };
type Kind = "suspended" | "reactivated" | "cancelled" | "new" | "removed" | "other";
type LogItem = { platform: string; accountId: string; name: string | null; managerId: string | null; managerName: string | null; from: string; to: string; fromStatus: string; toStatus: string; kind: Kind; seenAt: string; prevCheckAt: string | null; inUse: boolean };
type LogData = { from: string; to: string; items: LogItem[]; counts: Record<Kind, number>; logStartsAt: string | null };
type Change = { platform: string; accountId: string; name: string | null; from: string; to: string; toStatus: string; seenAt: string; inUse: boolean };
type Health = { platform: string; accountId: string; name: string | null; checkedAt: string | null;
  tracking?: { enabledActions: number; primaryActions: number; conversions30d: number; spend30?: number | null } | null;
  policy?: { disapproved: number; limited: number; examples: { campaign: string; topics: string[]; status: string }[] } | null };
type Data = { checkedAt: string | null; total: number; active: number; suspended: number; inUseProblems: Acc[]; otherProblems: Acc[]; history: Change[]; health?: Health[]; accounts?: Acc[] };
/** Problems first: disapproved ads, then tracking problems with spend, then limited ads; idle accounts last. */
const rank = (h: Health) => (h.policy?.disapproved ?? 0) * 100 + (tracking(h.tracking).ok === false ? 50 : 0) + (h.policy?.limited ?? 0) + (tracking(h.tracking).ok ? 1 : 0);
const nice = (t: string) => t.toLowerCase().replace(/_/g, " ");
/** Conversion tracking in plain words: is anything being counted? */
function tracking(t: Health["tracking"]) {
  if (!t) return { ok: null as boolean | null, text: "Could not read" };
  if (!t.enabledActions) return { ok: false, text: "No conversion action: leads are not counted" };
  if (!t.primaryActions) return { ok: false, text: "No primary conversion action: bidding cannot use leads" };
  if (!t.conversions30d) return (t.spend30 ?? 1) < 100 ? { ok: null, text: "Not running (no spend in 30 days)" } : { ok: false, text: `No conversions in 30 days with ₹${Math.round(t.spend30 ?? 0).toLocaleString("en-IN")} spent: check the tag / form` };
  return { ok: true, text: `${Math.round(t.conversions30d)} conversions in 30 days` };
}

const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
const day = (d: string) => new Date(d).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const time = (d: string) => new Date(d).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const accName = (a: { name: string | null; accountId: string }) => (a.name && a.name.replace(/-/g, "") !== a.accountId ? a.name : "No name");
const mgr = (a: { managerName?: string | null; managerId?: string | null }) => a.managerName || (a.managerId ? fmtId(a.managerId) : "—");
const KINDS: [Kind, string, string][] = [
  ["suspended", "Suspended", "text-red-700 dark:text-red-300"], ["reactivated", "Active again", "text-emerald-700 dark:text-emerald-300"],
  ["cancelled", "Cancelled / closed", "text-muted-foreground"], ["new", "New in MCC", "text-blue-700 dark:text-blue-300"],
  ["removed", "No longer seen in MCC", "text-amber-700 dark:text-amber-300"], ["other", "Other changes", "text-muted-foreground"],
];
const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
type Period = "today" | "yesterday" | "7d" | "30d" | "month" | "custom";
function range(p: Period, cFrom: string, cTo: string): { from: Date; to: Date } {
  const t0 = startOfDay(new Date()), tomorrow = addDays(t0, 1);
  if (p === "today") return { from: t0, to: tomorrow };
  if (p === "yesterday") return { from: addDays(t0, -1), to: t0 };
  if (p === "7d") return { from: addDays(t0, -6), to: tomorrow };
  if (p === "30d") return { from: addDays(t0, -29), to: tomorrow };
  if (p === "month") return { from: new Date(t0.getFullYear(), t0.getMonth(), 1), to: tomorrow };
  const f = cFrom ? startOfDay(new Date(`${cFrom}T00:00`)) : addDays(t0, -6);
  const t = cTo ? addDays(startOfDay(new Date(`${cTo}T00:00`)), 1) : tomorrow;
  return { from: f, to: t };
}
function downloadCsv(name: string, head: string[], rows: (string | number)[][]) {
  const q = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const blob = new Blob(["\ufeff" + [head, ...rows].map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
const daysAgo = (d: string) => Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400_000));
const since = (a: Acc) => (a.sinceFirstCheck ? `before ${day(a.changedAt)}` : `${day(a.changedAt)}${a.status !== "ENABLED" ? ` (${daysAgo(a.changedAt)} d)` : ""}`);
/** MCC filter: "all" or a manager id. Remembered on this browser. */
const MCC_KEY = "account-status-mcc";
const inMcc = (mcc: string, a: { managerId?: string | null }) => mcc === "all" || a.managerId === mcc;
const badge = (status: string) =>
  status === "SUSPENDED" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"
  : status === "ENABLED" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
  : "bg-muted text-muted-foreground";

function Table({ rows }: { rows: Acc[] }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="hidden grid-cols-[1fr_9rem_10rem_11rem_8rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
        <span>Account</span><span>ID</span><span>MCC</span><span>Status</span><span>Since</span>
      </div>
      {rows.map((a) => (
        <div key={a.platform + a.accountId} className="grid grid-cols-2 gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0 sm:grid-cols-[1fr_9rem_10rem_11rem_8rem] sm:items-center">
          <span className="col-span-2 truncate font-medium sm:col-span-1">{accName(a)}{a.inUse && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">in use</span>}</span>
          <span className="font-mono text-xs text-muted-foreground">{fmtId(a.accountId)}</span>
          <span className="truncate text-xs text-muted-foreground">{mgr(a)}</span>
          <span><span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", badge(a.status))}>{a.statusWords}</span></span>
          <span className="text-xs text-muted-foreground">{since(a)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Account status: every Google Ads account the workspace reaches (active, suspended, cancelled / closed), checked every
 * hour, and a dated + timed log of every change (suspended, active again, cancelled, new in an MCC, removed from an MCC).
 * Read-only; each person sees the accounts they may use.
 */
export default function AccountStatusPage() {
  const { data: me } = useQuery<{ perms?: string[] }>({ queryKey: ["assistant-me"], queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(), staleTime: 300_000 });
  const isAdmin = (me?.perms ?? []).includes("landingTags.use");
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<Data>({
    queryKey: ["account-status"],
    queryFn: () => fetch("/api/agentic/account-status", { credentials: "include" }).then((r) => r.json()),
    refetchInterval: 10 * 60_000,
  });
  const today = range("today", "", "");
  const { data: todayLog } = useQuery<LogData>({
    queryKey: ["account-status-log", "today", ymd(today.from)],
    queryFn: () => fetch(`/api/agentic/account-status/log?from=${today.from.toISOString()}&to=${today.to.toISOString()}`, { credentials: "include" }).then((r) => r.json()),
    refetchInterval: 10 * 60_000,
  });
  const check = useMutation({
    mutationFn: async () => { const r = await fetch("/api/agentic/account-status/check", { method: "POST", credentials: "include" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Check failed"); return j; },
    onSuccess: (j: any) => { qc.setQueryData(["account-status"], j); qc.invalidateQueries({ queryKey: ["account-status-log"] }); qc.invalidateQueries({ queryKey: ["user", "notifications"] }); toast({ title: "Checked", description: `${j.checked} Google Ads accounts read.` }); },
    onError: (e: Error) => toast({ title: "Not checked", description: e.message }),
  });
  const [mcc, setMccRaw] = useState<string>(() => { try { return localStorage.getItem(MCC_KEY) || "all"; } catch { return "all"; } });
  const setMcc = (v: string) => { setMccRaw(v); try { localStorage.setItem(MCC_KEY, v); } catch { /* private mode */ } };
  const all = data?.accounts ?? [];
  // MCC list with counts (from the accounts' MCC), biggest first.
  const mccs = useMemo(() => {
    const m = new Map<string, { id: string; name: string; active: number; suspended: number; closed: number; removed: number; total: number }>();
    for (const a of all) {
      if (!a.managerId) continue;
      const x = m.get(a.managerId) ?? { id: a.managerId, name: mgr(a), active: 0, suspended: 0, closed: 0, removed: 0, total: 0 };
      if (a.status === "REMOVED") x.removed++; else { x.total++; if (a.status === "ENABLED") x.active++; else if (a.status === "SUSPENDED") x.suspended++; else x.closed++; }
      m.set(a.managerId, x);
    }
    return [...m.values()].sort((a, b) => b.total - a.total);
  }, [all]);
  const mccOk = mcc === "all" || mccs.some((m) => m.id === mcc);
  const sel = mccOk ? mcc : "all";
  const mine = all.filter((a) => a.status !== "REMOVED" && inMcc(sel, a));
  const nowActive = sel === "all" ? (data?.active ?? 0) : mine.filter((a) => a.status === "ENABLED").length;
  const nowSusp = sel === "all" ? (data?.suspended ?? 0) : mine.filter((a) => a.status === "SUSPENDED").length;
  const closed = sel === "all" ? (data ? data.total - data.active - data.suspended : 0) : mine.length - nowActive - nowSusp;
  const todayCount = (k: Kind) => (todayLog?.items ?? []).filter((i) => i.kind === k && inMcc(sel, i)).length;

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><ShieldAlert className="h-6 w-6" /> Account status</h1>
          <p className="text-sm text-muted-foreground">
            Every Google Ads account in your MCCs: active, suspended, cancelled or closed, and a log of every change with date and time. Checked every hour{data?.checkedAt ? <> (last: {new Date(data.checkedAt).toLocaleString()})</> : null}. Only read, nothing is changed.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {mccs.length > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">MCC</span>
              <select className="h-8 rounded-md border bg-background px-2 text-sm" value={sel} onChange={(e) => setMcc(e.target.value)}>
                <option value="all">All MCCs ({mccs.length})</option>
                {mccs.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.total})</option>)}
              </select>
            </label>
          )}
          <Button variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? "Checking…" : "Check now"}</Button>
        </div>
      </div>

      {isLoading || !data ? <p className="text-sm text-muted-foreground">Loading…</p> : !data.checkedAt ? (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Not checked yet. Connect Google Ads on the Ad accounts page; the first check runs by itself.</p>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-base font-semibold">Today ({day(new Date().toISOString())}){sel !== "all" && <span className="font-normal text-muted-foreground"> · {mccs.find((m) => m.id === sel)?.name} <button className="text-xs text-primary underline" onClick={() => setMcc("all")}>show all MCCs</button></span>}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {KINDS.filter(([k]) => k !== "other").map(([k, l, c]) => (
                <div key={k} className="rounded-xl border bg-card p-3">
                  <div className={cn("text-2xl font-semibold", c)}>{todayLog ? todayCount(k) : "…"}</div>
                  <div className="text-xs text-muted-foreground">{l} today</div>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-3">
              {[["Active now", nowActive, "text-emerald-700 dark:text-emerald-300"], ["Suspended now", nowSusp, "text-red-700 dark:text-red-300"], ["Cancelled / closed now", closed, "text-muted-foreground"]].map(([l, n, c]) => (
                <div key={l as string} className="rounded-xl border bg-card p-3">
                  <div className={cn("text-2xl font-semibold", c as string)}>{(n as number).toLocaleString()}</div>
                  <div className="text-xs text-muted-foreground">{l}</div>
                </div>
              ))}
            </div>
          </section>

          <Tabs defaultValue="log">
            <TabsList className="h-auto flex-wrap justify-start">
              <TabsTrigger value="log">Change log</TabsTrigger>
              <TabsTrigger value="all">All accounts</TabsTrigger>
              <TabsTrigger value="appeals">Appeals</TabsTrigger>
              <TabsTrigger value="use">In use &amp; health</TabsTrigger>
              {isAdmin && <TabsTrigger value="tags">Landing page tags</TabsTrigger>}
            </TabsList>
            <TabsContent value="log" className="pt-3"><ChangeLog mcc={sel} /></TabsContent>
            <TabsContent value="all" className="space-y-6 pt-3">
              {sel === "all" && mccs.length > 1 && (
                <section className="space-y-2">
                  <h2 className="text-base font-semibold">By MCC</h2>
                  <div className="overflow-hidden rounded-xl border">
                    <div className="grid grid-cols-[1fr_5rem_6rem_7rem_5rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground">
                      <span>MCC</span><span className="text-right">Active</span><span className="text-right">Suspended</span><span className="text-right">Cancelled</span><span className="text-right">Total</span>
                    </div>
                    {mccs.map((m) => (
                      <button key={m.id} onClick={() => setMcc(m.id)} className="grid w-full grid-cols-[1fr_5rem_6rem_7rem_5rem] gap-3 border-t px-3 py-2 text-left text-sm hover:bg-muted/40">
                        <span className="truncate font-medium">{m.name} <span className="font-mono text-xs text-muted-foreground">{fmtId(m.id)}</span></span>
                        <span className="text-right text-emerald-700 dark:text-emerald-300">{m.active}</span>
                        <span className="text-right text-red-700 dark:text-red-300">{m.suspended}</span>
                        <span className="text-right text-muted-foreground">{m.closed}</span>
                        <span className="text-right font-medium">{m.total}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">Click an MCC to see only its accounts (on every tab).</p>
                </section>
              )}
              <AllAccounts rows={all.filter((a) => inMcc(sel, a))} mccLabel={sel === "all" ? "all-mccs" : (mccs.find((m) => m.id === sel)?.name ?? sel)} />
            </TabsContent>
            <TabsContent value="appeals" className="pt-3"><AccountAppeals mcc={sel} /></TabsContent>
            {isAdmin && <TabsContent value="tags" className="pt-3"><LandingTags /></TabsContent>}
            <TabsContent value="use" className="space-y-6 pt-3">
          <section className="space-y-2">
            <h2 className="text-base font-semibold">Accounts with campaigns in the panel</h2>
            {data.inUseProblems.length === 0
              ? <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">All active.</p>
              : <>
                  <Table rows={data.inUseProblems} />
                  <p className="text-xs text-muted-foreground">Campaigns in a suspended account cannot run. Google Ads shows the reason inside the account (red banner).</p>
                </>}
          </section>

          {(data.health?.length ?? 0) > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-semibold">Account health</h2>
              <p className="text-xs text-muted-foreground">Active accounts with campaigns in the panel: is conversion tracking counting leads, and are ads in switched-on campaigns approved? Checked with the status, every 6 hours.</p>
              <div className="overflow-hidden rounded-xl border">
                {[...data.health!].sort((x, y) => rank(y) - rank(x)).map((h) => {
                  const t = tracking(h.tracking);
                  const dis = h.policy?.disapproved ?? 0, lim = h.policy?.limited ?? 0;
                  return (
                    <div key={h.platform + h.accountId} className="space-y-1 border-t px-3 py-2 text-sm first:border-t-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="w-full font-medium sm:w-auto sm:flex-1">{h.name && h.name.replace(/-/g, "") !== h.accountId ? h.name : fmtId(h.accountId)} {h.name && h.name.replace(/-/g, "") !== h.accountId && <span className="font-mono text-xs text-muted-foreground">{fmtId(h.accountId)}</span>}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", t.ok === false ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" : t.ok ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted text-muted-foreground")}>Tracking: {t.text}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", dis ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : lim ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300")}>
                          {!h.policy ? "Ads: could not read" : dis || lim ? `Ads: ${dis} disapproved, ${lim} limited` : "Ads: all approved"}
                        </span>
                      </div>
                      {(h.policy?.examples?.length ?? 0) > 0 && (
                        <ul className="pl-1 text-xs text-muted-foreground">
                          {h.policy!.examples.map((e, i) => <li key={i}>• {e.campaign}: {e.status === "DISAPPROVED" ? "disapproved" : "limited"}{e.topics.length ? ` (${e.topics.map(nice).join(", ")})` : ""}</li>)}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}

/** The dated, timed log: pick a period, see counts per kind, filter, download. */
function ChangeLog({ mcc }: { mcc: string }) {
  const [period, setPeriod] = useState<Period>("7d");
  const [cFrom, setCFrom] = useState(ymd(addDays(new Date(), -6)));
  const [cTo, setCTo] = useState(ymd(new Date()));
  const [kind, setKind] = useState<Kind | "all">("all");
  const [q, setQ] = useState("");
  const r = range(period, cFrom, cTo);
  const { data, isLoading } = useQuery<LogData>({
    queryKey: ["account-status-log", r.from.toISOString(), r.to.toISOString()],
    queryFn: () => fetch(`/api/agentic/account-status/log?from=${r.from.toISOString()}&to=${r.to.toISOString()}`, { credentials: "include" }).then((x) => x.json()),
    refetchInterval: 10 * 60_000,
  });
  const inScope = useMemo(() => (data?.items ?? []).filter((i) => inMcc(mcc, i)), [data, mcc]);
  const counts = useMemo(() => Object.fromEntries(KINDS.map(([k]) => [k, inScope.filter((i) => i.kind === k).length])) as Record<Kind, number>, [inScope]);
  const items = useMemo(() => inScope.filter((i) => (kind === "all" || i.kind === kind)
    && (!q.trim() || `${i.name ?? ""} ${i.accountId} ${fmtId(i.accountId)} ${i.managerName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))), [inScope, kind, q]);
  const label = `${day(r.from.toISOString())} – ${day(addDays(r.to, -1).toISOString())}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["custom", "Pick dates"]] as const).map(([k, l]) => (
          <Button key={k} size="sm" variant={period === k ? "default" : "outline"} onClick={() => setPeriod(k)}>{l}</Button>
        ))}
        {period === "custom" && <>
          <Input type="date" className="h-8 w-40" value={cFrom} max={cTo} onChange={(e) => setCFrom(e.target.value)} />
          <span className="text-xs">to</span>
          <Input type="date" className="h-8 w-40" value={cTo} min={cFrom} max={ymd(new Date())} onChange={(e) => setCTo(e.target.value)} />
        </>}
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-7">
        <button onClick={() => setKind("all")} className={cn("rounded-xl border p-2 text-left", kind === "all" && "ring-2 ring-primary")}>
          <div className="text-xl font-semibold">{data ? inScope.length : "…"}</div><div className="text-xs text-muted-foreground">All changes</div>
        </button>
        {KINDS.map(([k, l, c]) => (
          <button key={k} onClick={() => setKind(kind === k ? "all" : k)} className={cn("rounded-xl border p-2 text-left", kind === k && "ring-2 ring-primary")}>
            <div className={cn("text-xl font-semibold", c)}>{data ? counts[k] : "…"}</div><div className="text-xs text-muted-foreground">{l}</div>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-8 max-w-xs" placeholder="Search account, ID or MCC" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-xs text-muted-foreground">{items.length.toLocaleString()} change(s) · {label}</span>
        <Button size="sm" variant="outline" className="ml-auto" disabled={!items.length} onClick={() => downloadCsv(`account-changes_${ymd(r.from)}_${ymd(addDays(r.to, -1))}.csv`,
          ["Date", "Time", "Account", "Account ID", "MCC", "From", "To", "Change", "Previous check", "Campaigns in panel"],
          items.map((i) => [day(i.seenAt), time(i.seenAt), accName(i), fmtId(i.accountId), mgr(i), i.from, i.to, KINDS.find(([k]) => k === i.kind)?.[1] ?? i.kind, i.prevCheckAt ? new Date(i.prevCheckAt).toLocaleString() : "", i.inUse ? "yes" : "no"]))}>Download (Excel / CSV)</Button>
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !items.length ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">No changes in this period{kind !== "all" ? " for this filter" : ""}.</p>
      ) : (
        <div className="max-h-[60vh] overflow-y-auto rounded-xl border">
          <div className="sticky top-0 hidden grid-cols-[7rem_4.5rem_1fr_8rem_9rem_14rem] gap-3 bg-muted px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
            <span>Date</span><span>Time</span><span>Account</span><span>ID</span><span>MCC</span><span>Change</span>
          </div>
          {items.map((i, n) => (
            <div key={n} className="grid grid-cols-2 gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0 sm:grid-cols-[7rem_4.5rem_1fr_8rem_9rem_14rem] sm:items-center"
              title={i.prevCheckAt ? `Happened between ${new Date(i.prevCheckAt).toLocaleString()} and ${new Date(i.seenAt).toLocaleString()} (the two checks)` : undefined}>
              <span className="text-xs">{day(i.seenAt)}</span>
              <span className="text-xs text-muted-foreground">{time(i.seenAt)}</span>
              <span className="col-span-2 truncate font-medium sm:col-span-1">{accName(i)}{i.inUse && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">in use</span>}</span>
              <span className="font-mono text-xs text-muted-foreground">{fmtId(i.accountId)}</span>
              <span className="truncate text-xs text-muted-foreground">{mgr(i)}</span>
              <span className="text-xs">{i.fromStatus === "NEW" ? <span className={cn("rounded-full px-2 py-0.5 font-semibold", "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300")}>New · {i.to}</span>
                : <>{i.from} → <span className={cn("rounded-full px-2 py-0.5 font-semibold", i.toStatus === "REMOVED" ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" : badge(i.toStatus))}>{i.to}</span></>}</span>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Time = when the hourly check saw the change (it happened since the check before; hover a row for both times). {data?.logStartsAt ? <>Log kept from {day(data.logStartsAt)}.</> : null} "No longer seen in MCC" = the MCC answered but this account was not in its list (unlinked, moved to an MCC this login cannot see, or hidden); check in Google Ads.
      </p>
    </div>
  );
}

/** Every account with its status and MCC; filter, search, download. */
function AllAccounts({ rows, mccLabel }: { rows: Acc[]; mccLabel: string }) {
  const [f, setF] = useState<"ENABLED" | "SUSPENDED" | "CLOSED" | "REMOVED" | "ALL">("ALL");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(200);
  const isClosed = (s: string) => s === "CANCELED" || s === "CLOSED";
  const count = (k: typeof f) => rows.filter((a) => k === "ALL" ? a.status !== "REMOVED" : k === "CLOSED" ? isClosed(a.status) : a.status === k).length;
  const shown = rows.filter((a) => (f === "ALL" ? a.status !== "REMOVED" : f === "CLOSED" ? isClosed(a.status) : a.status === f)
    && (!q.trim() || `${a.name ?? ""} ${a.accountId} ${fmtId(a.accountId)} ${a.managerName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {([["ALL", "All"], ["ENABLED", "Active"], ["SUSPENDED", "Suspended"], ["CLOSED", "Cancelled / closed"], ["REMOVED", "No longer seen in MCC"]] as const).map(([k, l]) => (
          <Button key={k} size="sm" variant={f === k ? "default" : "outline"} onClick={() => { setF(k); setLimit(200); }}>{l} ({count(k).toLocaleString()})</Button>
        ))}
        <Input className="h-8 max-w-xs" placeholder="Search account, ID or MCC" value={q} onChange={(e) => { setQ(e.target.value); setLimit(200); }} />
        <Button size="sm" variant="outline" className="ml-auto" disabled={!shown.length} onClick={() => downloadCsv(`accounts_${mccLabel.replace(/[^a-z0-9]+/gi, "-")}_${ymd(new Date())}.csv`,
          ["Account", "Account ID", "MCC", "Status", "Since", "Campaigns in panel"],
          shown.map((a) => [accName(a), fmtId(a.accountId), mgr(a), a.statusWords, since(a), a.inUse ? "yes" : "no"]))}>Download (Excel / CSV)</Button>
      </div>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : <Table rows={shown.slice(0, limit)} />}
      {shown.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 500)}>Show more ({(shown.length - limit).toLocaleString()} left)</Button>}
      <p className="text-xs text-muted-foreground">"Since" = when the panel first saw this status ("before" a date = it was already so when checks began).</p>
    </div>
  );
}

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Acc = { platform: string; accountId: string; name: string | null; status: string; statusWords: string; changedAt: string; inUse: boolean; sinceFirstCheck: boolean };
type Change = { platform: string; accountId: string; name: string | null; from: string; to: string; toStatus: string; seenAt: string; inUse: boolean };
type Health = { platform: string; accountId: string; name: string | null; checkedAt: string | null;
  tracking?: { enabledActions: number; primaryActions: number; conversions30d: number; spend30?: number | null } | null;
  policy?: { disapproved: number; limited: number; examples: { campaign: string; topics: string[]; status: string }[] } | null };
type Data = { checkedAt: string | null; total: number; active: number; suspended: number; inUseProblems: Acc[]; otherProblems: Acc[]; history: Change[]; health?: Health[] };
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
const since = (a: Acc) => (a.sinceFirstCheck ? `before ${day(a.changedAt)}` : day(a.changedAt));
const badge = (status: string) =>
  status === "SUSPENDED" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"
  : status === "ENABLED" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
  : "bg-muted text-muted-foreground";

function Table({ rows }: { rows: Acc[] }) {
  return (
    <div className="overflow-hidden rounded-xl border">
      <div className="hidden grid-cols-[1fr_9rem_11rem_8rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground sm:grid">
        <span>Account</span><span>ID</span><span>Status</span><span>Since</span>
      </div>
      {rows.map((a) => (
        <div key={a.platform + a.accountId} className="grid grid-cols-2 gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0 sm:grid-cols-[1fr_9rem_11rem_8rem] sm:items-center">
          <span className="col-span-2 truncate font-medium sm:col-span-1">{a.name && a.name.replace(/-/g, "") !== a.accountId ? a.name : "No name"}</span>
          <span className="font-mono text-xs text-muted-foreground">{fmtId(a.accountId)}</span>
          <span><span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", badge(a.status))}>{a.statusWords}</span></span>
          <span className="text-xs text-muted-foreground">{since(a)}</span>
        </div>
      ))}
    </div>
  );
}

/** Ad account status: suspended / cancelled / closed Google Ads accounts. Read-only; each person sees the accounts they may use. */
export default function AccountStatusPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"SUSPENDED" | "CLOSED" | "ALL">("SUSPENDED");
  const [limit, setLimit] = useState(100);
  const { data, isLoading } = useQuery<Data>({
    queryKey: ["account-status"],
    queryFn: () => fetch("/api/agentic/account-status", { credentials: "include" }).then((r) => r.json()),
    refetchInterval: 10 * 60_000,
  });
  const check = useMutation({
    mutationFn: async () => { const r = await fetch("/api/agentic/account-status/check", { method: "POST", credentials: "include" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Check failed"); return j; },
    onSuccess: (j: any) => { qc.setQueryData(["account-status"], j); qc.invalidateQueries({ queryKey: ["user", "notifications"] }); toast({ title: "Checked", description: `${j.checked} Google Ads accounts read.` }); },
    onError: (e: Error) => toast({ title: "Not checked", description: e.message }),
  });

  const others = (data?.otherProblems ?? []).filter((a) =>
    (filter === "ALL" || (filter === "SUSPENDED" ? a.status === "SUSPENDED" : a.status !== "SUSPENDED"))
    && (!q.trim() || `${a.name ?? ""} ${a.accountId} ${fmtId(a.accountId)}`.toLowerCase().includes(q.trim().toLowerCase())));
  const closed = data ? data.total - data.active - data.suspended : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><ShieldAlert className="h-6 w-6" /> Account status</h1>
          <p className="text-sm text-muted-foreground">
            Google Ads accounts that are suspended, cancelled or closed. Checked every 6 hours{data?.checkedAt ? <> (last: {new Date(data.checkedAt).toLocaleString()})</> : null}. Only read, nothing is changed.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => check.mutate()} disabled={check.isPending}>{check.isPending ? "Checking…" : "Check now"}</Button>
      </div>

      {isLoading || !data ? <p className="text-sm text-muted-foreground">Loading…</p> : !data.checkedAt ? (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Not checked yet. Connect Google Ads on the Ad accounts page; the first check runs by itself.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            {[["Active", data.active, "text-emerald-700 dark:text-emerald-300"], ["Suspended", data.suspended, "text-red-700 dark:text-red-300"], ["Cancelled / closed", closed, "text-muted-foreground"]].map(([l, n, c]) => (
              <div key={l as string} className="rounded-xl border bg-card p-3">
                <div className={cn("text-2xl font-semibold", c as string)}>{(n as number).toLocaleString()}</div>
                <div className="text-xs text-muted-foreground">{l}</div>
              </div>
            ))}
          </div>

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

          {data.history.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-base font-semibold">Changes</h2>
              <div className="max-h-80 overflow-y-auto rounded-xl border">
                {data.history.map((h, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0">
                    <span className="w-24 text-xs text-muted-foreground">{day(h.seenAt)}</span>
                    <span className="min-w-0 flex-1 truncate"><b>{h.name && h.name.replace(/-/g, "") !== h.accountId ? h.name : "No name"}</b> <span className="font-mono text-xs text-muted-foreground">{fmtId(h.accountId)}</span></span>
                    <span className="text-xs">{h.from} → <span className={cn("rounded-full px-2 py-0.5 font-semibold", badge(h.toStatus))}>{h.to}</span></span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-base font-semibold">All other accounts with a problem</h2>
            <div className="flex flex-wrap items-center gap-2">
              {([["SUSPENDED", "Suspended"], ["CLOSED", "Cancelled / closed"], ["ALL", "All"]] as const).map(([k, l]) => (
                <Button key={k} size="sm" variant={filter === k ? "default" : "outline"} onClick={() => { setFilter(k); setLimit(100); }}>{l}</Button>
              ))}
              <Input className="h-8 max-w-xs" placeholder="Search name or ID" value={q} onChange={(e) => { setQ(e.target.value); setLimit(100); }} />
              <span className="text-xs text-muted-foreground">{others.length.toLocaleString()} accounts</span>
            </div>
            {others.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : <Table rows={others.slice(0, limit)} />}
            {others.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 200)}>Show more ({(others.length - limit).toLocaleString()} left)</Button>}
          </section>
        </>
      )}
    </div>
  );
}

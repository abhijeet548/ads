import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Copy, ExternalLink, Loader2 } from "lucide-react";

type Appeal = { id: number; status: string; reasonType: string; createdBy: string | null; createdAt: string; sentBy: string | null; sentAt: string | null; outcomeAt: string | null };
type Row = {
  accountId: string; name: string | null; managerId: string | null; managerName: string | null; suspendedAt: string | null; suspendedBefore: string | null;
  spend90: number | null; currency: string | null; factsRead: boolean; factsError: string | null; domains: string[]; sameSite: number; sameSiteIds: string[];
  root: string | null; rootUnknown: boolean; inUse: boolean; appeal: Appeal | null;
};
type ListData = { suspended: Row[]; history: { id: number; accountId: string; name: string | null; status: string; sentAt: string | null; outcomeAt: string | null; createdAt: string; managerId: string | null }[];
  counts: { prepared: number; sent: number; won: number; rejected: number; avgDaysToWin: number | null }; factsPending: number; rules: string[]; overview: string };
type Ev = { id: string; kind: string; source: string; url?: string; text: string };
type Detail = {
  id: number; accountId: string; name: string | null; status: string; reasonText: string; reasonLabel: string; help: string; overview: string; checklist: string[]; rules: string[];
  evidence: Ev[]; unreadable: string[]; error: string | null; notes: string | null; draft: string | null;
  report: null | { summary: string; likelyCause: { text: string; confidence: string; evidence: string[] }; findings: { text: string; severity: string; evidence: string[] }[];
    fixes: { text: string; evidence: string[] }[]; documents: string[]; draft: string; droppedFindings?: number; via?: string };
  createdBy: string | null; createdAt: string; preparedAt: string | null; sentBy: string | null; sentAt: string | null; outcomeAt: string | null;
};

const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
const when = (d: string | null) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
const dayOf = (d: string) => new Date(d).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const name = (r: { name: string | null; accountId: string }) => (r.name && r.name.replace(/-/g, "") !== r.accountId ? r.name : "No name");
const money = (n: number, cur: string | null) => (cur === "INR" ? `₹${Math.round(n).toLocaleString("en-IN")}` : `${Math.round(n).toLocaleString()} ${cur ?? ""}`.trim());
const STATUS: Record<string, [string, string]> = {
  preparing: ["Preparing report…", "bg-muted text-muted-foreground"], ready: ["Report ready", "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"],
  failed: ["Report failed", "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200"], sent: ["Appeal sent, waiting", "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300"],
  won: ["Won: active again", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"], rejected: ["Rejected", "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"],
  cancelled: ["Cancelled", "bg-muted text-muted-foreground"], active_again: ["Active again (no appeal sent)", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"],
};
const Pill = ({ s }: { s: string }) => <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATUS[s]?.[1] ?? "bg-muted")}>{STATUS[s]?.[0] ?? s}</span>;
async function call<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/agentic${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j as T;
}

/** Account status → Appeals: priority list of suspended accounts, prepare (study + report + draft), track. */
export function AccountAppeals({ mcc }: { mcc: string }) {
  const [days, setDays] = useState(30);
  const [f, setF] = useState<"todo" | "work" | "sent" | "all">("todo");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(100);
  const [prep, setPrep] = useState<Row | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const from = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (days - 1)); return d.toISOString(); }, [days]);
  const { data, isLoading } = useQuery<ListData>({ queryKey: ["appeals", from], queryFn: () => call(`/account-status/appeals?from=${from}`), refetchInterval: 60_000 });
  const rows = (data?.suspended ?? []).filter((r) => (mcc === "all" || r.managerId === mcc));
  const st = (r: Row) => r.appeal?.status;
  const cnt = { todo: rows.filter((r) => !st(r) || st(r) === "cancelled").length, work: rows.filter((r) => ["preparing", "ready", "failed"].includes(st(r) ?? "")).length,
    sent: rows.filter((r) => st(r) === "sent" || st(r) === "rejected").length, all: rows.length };
  const shown = rows.filter((r) => (f === "all" || (f === "todo" ? (!st(r) || st(r) === "cancelled") : f === "work" ? ["preparing", "ready", "failed"].includes(st(r) ?? "") : ["sent", "rejected"].includes(st(r) ?? "")))
    && (!q.trim() || `${r.name ?? ""} ${r.accountId} ${fmtId(r.accountId)} ${r.managerName ?? ""} ${r.domains.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())));

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-muted/30 p-3 text-sm">
        <b>How it works:</b> open the suspended account in Google Ads and copy the reason from the notice at the top → here click <b>Prepare appeal</b> and paste it →
        the panel reads the account and its pages (only reads) and writes a report and an appeal text from what it found → fix the points → send the appeal in Google Ads (the notice → <b>Contact Us</b>) → click <b>Appeal sent</b>. The hourly check marks it <b>won</b> when Google re-activates the account.
        <a className="ml-1 text-primary underline" href={data?.overview} target="_blank" rel="noreferrer">Google: account suspensions</a>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Period</span>
        {[7, 30, 90].map((d) => <Button key={d} size="sm" variant={days === d ? "default" : "outline"} onClick={() => setDays(d)}>Last {d} days</Button>)}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {([["Reports prepared", data?.counts.prepared], ["Appeals sent", data?.counts.sent], ["Won (active again)", data?.counts.won], ["Rejected", data?.counts.rejected], ["Avg days sent → active", data?.counts.avgDaysToWin ?? "—"]] as const).map(([l, n]) => (
          <div key={l} className="rounded-xl border bg-card p-3"><div className="text-2xl font-semibold">{n ?? "…"}</div><div className="text-xs text-muted-foreground">{l}</div></div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([["todo", "No appeal yet"], ["work", "Report ready / preparing"], ["sent", "Sent / rejected"], ["all", "All suspended"]] as const).map(([k, l]) => (
          <Button key={k} size="sm" variant={f === k ? "default" : "outline"} onClick={() => { setF(k); setLimit(100); }}>{l} ({cnt[k]})</Button>
        ))}
        <Input className="h-8 max-w-xs" placeholder="Search account, ID, MCC or website" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {(data?.factsPending ?? 0) > 0 && <p className="text-xs text-muted-foreground">Spend and websites are read for {data!.factsPending} more suspended account(s), a few each hour; their rows say "not read yet".</p>}

      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !shown.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">None.</p> : (
        <div className="overflow-hidden rounded-xl border">
          <div className="hidden grid-cols-[1fr_8.5rem_9rem_7rem_10rem_10rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground lg:grid">
            <span>Account</span><span>MCC</span><span>Suspended</span><span>Spend 90 d</span><span>Same website</span><span>Appeal</span>
          </div>
          {shown.slice(0, limit).map((r) => (
            <div key={r.accountId} className="grid grid-cols-2 gap-x-3 gap-y-1 border-t px-3 py-2 text-sm first:border-t-0 lg:grid-cols-[1fr_8.5rem_9rem_7rem_10rem_10rem] lg:items-center">
              <span className="col-span-2 min-w-0 lg:col-span-1">
                <span className="font-medium">{name(r)}</span> <span className="font-mono text-xs text-muted-foreground">{fmtId(r.accountId)}</span>
                {r.inUse && <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">in use</span>}
                {r.domains.length > 0 && <span className="block truncate text-xs text-muted-foreground">{r.domains.slice(0, 3).join(", ")}{r.domains.length > 3 ? ` +${r.domains.length - 3}` : ""}</span>}
              </span>
              <span className="truncate text-xs text-muted-foreground">{r.managerName || (r.managerId ? fmtId(r.managerId) : "—")}</span>
              <span className="text-xs">{r.suspendedAt ? dayOf(r.suspendedAt) : r.suspendedBefore ? `before ${dayOf(r.suspendedBefore)}` : "—"}</span>
              <span className="text-xs">{r.factsError ? <span className="text-amber-700 dark:text-amber-300" title={r.factsError}>Google: not readable</span> : r.spend90 !== null ? money(r.spend90, r.currency) : <span className="text-muted-foreground">not read yet</span>}</span>
              <span className="text-xs">
                {r.sameSite ? <>{r.sameSite} other suspended{r.root === r.accountId ? <b className="block text-emerald-700 dark:text-emerald-300">Appeal this one first</b> : r.root ? <span className="block text-muted-foreground">First: {fmtId(r.root)}</span> : <span className="block text-muted-foreground">First one unknown (suspended before checks began)</span>}</> : r.factsRead ? "None" : "—"}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                {r.appeal && r.appeal.status !== "cancelled" ? <><Pill s={r.appeal.status} /><Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(r.appeal!.id)}>Open</Button>
                    {["rejected", "failed"].includes(r.appeal.status) && <Button size="sm" variant="ghost" className="h-7" onClick={() => setPrep(r)}>Prepare again</Button>}</>
                  : <Button size="sm" className="h-7" onClick={() => setPrep(r)}>Prepare appeal</Button>}
              </span>
            </div>
          ))}
        </div>
      )}
      {shown.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 200)}>Show more ({shown.length - limit} left)</Button>}

      {(data?.history ?? []).filter((h) => mcc === "all" || h.managerId === mcc).length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Earlier appeals (account no longer suspended)</h3>
          <div className="overflow-hidden rounded-xl border">
            {data!.history.filter((h) => mcc === "all" || h.managerId === mcc).map((h) => (
              <div key={h.id} className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-sm first:border-t-0">
                <span className="min-w-0 flex-1 truncate"><b>{name(h)}</b> <span className="font-mono text-xs text-muted-foreground">{fmtId(h.accountId)}</span></span>
                <span className="text-xs text-muted-foreground">{h.sentAt ? `sent ${when(h.sentAt)}` : `prepared ${when(h.createdAt)}`}{h.outcomeAt ? ` · ${when(h.outcomeAt)}` : ""}</span>
                <Pill s={h.status} /><Button size="sm" variant="ghost" className="h-7" onClick={() => setOpen(h.id)}>Open</Button>
              </div>
            ))}
          </div>
        </section>
      )}

      {prep && <PrepareDialog row={prep} onClose={() => setPrep(null)} onStarted={(id) => { setPrep(null); setOpen(id); }} />}
      {open !== null && <AppealDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PrepareDialog({ row, onClose, onStarted }: { row: Row; onClose: () => void; onStarted: (id: number) => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const [text, setText] = useState("");
  const start = useMutation({
    mutationFn: () => call<{ id: number }>("/account-status/appeals", { method: "POST", body: JSON.stringify({ accountId: row.accountId, reasonText: text }) }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["appeals"] }); onStarted(r.id); },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Prepare appeal: {name(row)} ({fmtId(row.accountId)})</DialogTitle>
          <DialogDescription>
            1. Open this account in Google Ads. 2. Copy the text of the notice at the top (it names the policy, e.g. "Circumventing systems"), and Admin → Policy → Account if it shows more. 3. Paste it here.
            The panel then reads the account and its landing pages (only reads) and writes the report: about 1–2 minutes.
          </DialogDescription>
        </DialogHeader>
        <Textarea className="min-h-[140px]" placeholder="Paste Google's suspension notice here" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={text.trim().length < 10 || start.isPending} onClick={() => start.mutate()}>{start.isPending ? "Starting…" : "Prepare report"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AppealDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data: d } = useQuery<Detail>({ queryKey: ["appeal", id], queryFn: () => call(`/account-status/appeals/${id}`), refetchInterval: (q) => ((q.state.data as Detail | undefined)?.status === "preparing" ? 4000 : false) });
  const [note, setNote] = useState<string | null>(null);
  const mark = useMutation({
    mutationFn: (status: string) => call(`/account-status/appeals/${id}/mark`, { method: "POST", body: JSON.stringify({ status, note: note ?? d?.notes ?? "" }) }),
    onSuccess: (_r, status) => { qc.invalidateQueries({ queryKey: ["appeal", id] }); qc.invalidateQueries({ queryKey: ["appeals"] }); toast({ title: status === "note" ? "Note saved" : status === "sent" ? "Marked: appeal sent" : status === "rejected" ? "Marked: rejected" : "Cancelled" }); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const ev = new Map((d?.evidence ?? []).map((e) => [e.id, e]));
  const Proof = ({ ids }: { ids: string[] }) => !ids.length ? null : (
    <span className="ml-1 inline-flex flex-wrap gap-1">{ids.map((x) => { const e = ev.get(x); return e ? <a key={x} href={`#proof-${x}`} className="rounded bg-muted px-1 text-[10px] font-semibold text-muted-foreground hover:underline" title={`${e.source}: ${e.text}`}>{x}</a> : null; })}</span>
  );
  const copy = (t: string) => { void navigator.clipboard.writeText(t); toast({ title: "Copied" }); };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        {!d ? <p className="p-4 text-sm">Loading…</p> : <>
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">Appeal: {name(d)} <span className="font-mono text-sm text-muted-foreground">{fmtId(d.accountId)}</span> <Pill s={d.status} /></DialogTitle>
            <DialogDescription>Policy: <b>{d.reasonLabel}</b> · <a className="text-primary underline" href={d.help} target="_blank" rel="noreferrer">Google's page on it <ExternalLink className="inline h-3 w-3" /></a> · prepared by {d.createdBy} on {when(d.createdAt)}{d.sentAt ? ` · sent by ${d.sentBy} on ${when(d.sentAt)}` : ""}{d.outcomeAt ? ` · result on ${when(d.outcomeAt)}` : ""}</DialogDescription>
          </DialogHeader>

          {d.status === "preparing" && <p className="flex items-center gap-2 rounded-xl border p-3 text-sm"><Loader2 className="h-4 w-4 animate-spin" /> Reading the account and its pages, then writing the report (about 1–2 minutes)…</p>}
          {d.status === "failed" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">The report could not be made: {d.error}</p>}
          {d.unreadable.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Google did not let the panel read: {d.unreadable.join(" · ")}. The report uses only what could be read.</p>}

          {d.report && <div className="space-y-4 text-sm">
            <section><h4 className="font-semibold">Summary</h4><p>{d.report.summary}</p></section>
            <section><h4 className="font-semibold">Most likely cause <span className="font-normal text-muted-foreground">({d.report.likelyCause.confidence})</span></h4><p>{d.report.likelyCause.text}<Proof ids={d.report.likelyCause.evidence} /></p></section>
            {d.report.findings.length > 0 && <section><h4 className="font-semibold">What the panel found</h4>
              <ul className="space-y-1">{d.report.findings.map((x, i) => <li key={i} className="flex gap-2"><span className={cn("mt-0.5 h-fit rounded px-1.5 text-[10px] font-semibold uppercase", x.severity === "high" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : x.severity === "medium" ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" : "bg-muted")}>{x.severity}</span><span>{x.text}<Proof ids={x.evidence} /></span></li>)}</ul>
              {(d.report.droppedFindings ?? 0) > 0 && <p className="mt-1 text-xs text-muted-foreground">{d.report.droppedFindings} point(s) left out: no proof for them.</p>}
            </section>}
            {d.report.fixes.length > 0 && <section><h4 className="font-semibold">Fix before appealing</h4><ol className="list-decimal space-y-1 pl-5">{d.report.fixes.map((x, i) => <li key={i}>{x.text}<Proof ids={x.evidence} /></li>)}</ol></section>}
            {d.report.documents.length > 0 && <section><h4 className="font-semibold">Keep these documents ready</h4><ul className="list-disc pl-5">{d.report.documents.map((x, i) => <li key={i}>{x}</li>)}</ul></section>}
            <section>
              <div className="flex items-center justify-between"><h4 className="font-semibold">Appeal text (send only after the fixes; fill the [brackets])</h4><Button size="sm" variant="outline" onClick={() => copy(d.draft ?? d.report!.draft)}><Copy className="mr-1 h-3 w-3" />Copy</Button></div>
              <pre className="mt-1 whitespace-pre-wrap rounded-xl border bg-muted/30 p-3 font-sans text-sm">{d.draft ?? d.report.draft}</pre>
            </section>
          </div>}

          <section className="space-y-1 text-sm">
            <h4 className="font-semibold">Google's rules for appeals</h4>
            <ul className="list-disc pl-5 text-xs text-muted-foreground">{d.rules.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </section>

          <section className="space-y-2">
            <Textarea placeholder="Notes (what was fixed, documents sent, Google's reply)" value={note ?? d.notes ?? ""} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => mark.mutate("note")} disabled={mark.isPending}>Save note</Button>
              {["ready", "failed", "rejected"].includes(d.status) && <Button size="sm" onClick={() => mark.mutate("sent")} disabled={mark.isPending}>I sent the appeal in Google Ads</Button>}
              {d.status === "sent" && <Button size="sm" variant="outline" onClick={() => mark.mutate("rejected")} disabled={mark.isPending}>Google rejected it</Button>}
              {["preparing", "ready", "failed", "sent"].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => mark.mutate("cancelled")} disabled={mark.isPending}>Cancel this appeal</Button>}
            </div>
            <p className="text-xs text-muted-foreground">"Won" is set by itself when the hourly check sees the account active again. Rejected? Fix what Google says and prepare again (one appeal at a time).</p>
          </section>

          {d.evidence.length > 0 && <details className="text-xs">
            <summary className="cursor-pointer font-semibold">Proof the panel read ({d.evidence.length})</summary>
            <ul className="mt-2 space-y-1">{d.evidence.map((e) => <li key={e.id} id={`proof-${e.id}`}><b>{e.id}</b> {e.source}{e.url && <> · <a className="text-primary underline" href={e.url} target="_blank" rel="noreferrer">open</a></>}: <span className="text-muted-foreground">{e.text}</span></li>)}</ul>
          </details>}
          <p className="text-xs text-muted-foreground">Reason you pasted: “{d.reasonText.slice(0, 300)}{d.reasonText.length > 300 ? "…" : ""}”{d.report?.via ? ` · written by ${d.report.via}` : ""}</p>
        </>}
      </DialogContent>
    </Dialog>
  );
}

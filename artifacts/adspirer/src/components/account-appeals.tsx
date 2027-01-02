import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Copy, Download, ExternalLink, Loader2 } from "lucide-react";

type Appeal = { id: number; status: string; reasonType: string; createdBy: string | null; createdAt: string; sentBy: string | null; sentAt: string | null; outcomeAt: string | null; fixState?: string | null; nextSendAt?: string | null };
type Fix = { state: "running" | "done" | "failed" | "undone"; at: string; by: string; auto: boolean; sites: { website: string; pages: number; fixed: number; fine: number; failed: number; live: number }[]; done: string[]; human: string[]; error?: string; refixedAt?: string; refixed?: number };
type FixPage = { objectName: string; url: string; state: string; done: string[]; human: string[]; live: string | null; times: number };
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
    fixes: { text: string; evidence: string[] }[]; documents: string[]; draft: string; droppedFindings?: number; via?: string;
    tally?: { claim: string; from: "google" | "team"; verdict: "matches" | "contradicts" | "not_shown"; evidence: string[]; note: string }[] };
  answers?: AnswersV; questions?: Ask[]; documentsOffered?: string[];
  claims: string | null; runsUnder: RunsUnder; owner: null | { runsUnder: "agency" | "client" | "unknown"; chosen: RunsUnder; detected: "agency" | "client" | "unknown"; payName: string | null; why: string; warning: string | null };
  createdBy: string | null; createdAt: string; preparedAt: string | null; sentBy: string | null; sentAt: string | null; outcomeAt: string | null;
  fix: Fix | null; nextSendAt: string | null; lastSentAt: string | null;
};

type RunsUnder = "auto" | "agency" | "client";
type Company = { legalName: string; otherNames: string; gst: string; address: string; website: string; phone: string; email: string; documents: string; canEdit?: boolean; updatedBy?: string | null; updatedAt?: string | null };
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

/** Whose name the account runs under + what the team wants to tell Google (checked against the account, not trusted). */
function OwnerAndClaims({ runsUnder, setRunsUnder, claims, setClaims }: { runsUnder: RunsUnder; setRunsUnder: (v: RunsUnder) => void; claims: string; setClaims: (v: string) => void }) {
  const opts: [RunsUnder, string, string][] = [
    ["auto", "Find out from the account", "The panel reads the payments profile name in the account and compares it with Our company details."],
    ["agency", "Our company", "Ads run in our company's name: appeal and documents in our name (builder's authorisation letter, our GST)."],
    ["client", "The client", "Ads run in the client's name: appeal in the client's name, documents of the client (ID / GST in exactly the payments profile name)."],
  ];
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <div className="text-sm font-medium">Whose name does this account run under?</div>
        <div className="grid gap-2 sm:grid-cols-3">
          {opts.map(([k, t, d]) => (
            <button key={k} type="button" onClick={() => setRunsUnder(k)}
              className={cn("rounded-lg border p-2 text-left text-xs transition", runsUnder === k ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50")}>
              <div className="text-sm font-medium">{runsUnder === k ? "● " : "○ "}{t}</div><p className="mt-0.5 text-muted-foreground">{d}</p>
            </button>
          ))}
        </div>
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium">What you want to tell Google (optional)</div>
        <Textarea className="min-h-[80px]" placeholder="e.g. We are the builder's authorised channel partner. The RERA number is on the page. We never made a second account." value={claims} onChange={(e) => setClaims(e.target.value)} />
        <p className="text-xs text-muted-foreground">Each point is checked against the account. A point the account contradicts never goes into the appeal; a point the account cannot show goes in only with a document.</p>
      </div>
    </div>
  );
}

/** Our company's details, used when an account runs in our name (admin edits, everyone reads). */
function CompanyDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data } = useQuery<Company>({ queryKey: ["appeal-company"], queryFn: () => call("/account-status/appeal-company") });
  const [v, setV] = useState<Company | null>(null);
  const cur = v ?? data ?? null;
  const save = useMutation({
    mutationFn: () => call("/account-status/appeal-company", { method: "PUT", body: JSON.stringify(cur) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["appeal-company"] }); toast({ title: "Saved" }); onClose(); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const field = (k: keyof Company, label: string, ph: string, long = false) => (
    <label className="block space-y-1 text-sm"><span className="font-medium">{label}</span>
      {long ? <Textarea disabled={!data?.canEdit} value={String(cur?.[k] ?? "")} placeholder={ph} onChange={(e) => setV({ ...(cur as Company), [k]: e.target.value })} />
        : <Input disabled={!data?.canEdit} value={String(cur?.[k] ?? "")} placeholder={ph} onChange={(e) => setV({ ...(cur as Company), [k]: e.target.value })} />}
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Our company details (for appeals)</DialogTitle>
          <DialogDescription>Used when an account runs in our company's name. The legal name must be exactly as on the payments profile and GST, so the panel can tell our accounts from clients' accounts.{data?.canEdit ? "" : " Only an admin can change them."}{data?.updatedBy ? ` Last changed by ${data.updatedBy}.` : ""}</DialogDescription>
        </DialogHeader>
        {!cur ? <p className="text-sm">Loading…</p> : <div className="space-y-3">
          {field("legalName", "Legal name (as on the payments profile)", "Company name exactly as registered")}
          {field("otherNames", "Other names used on payments profiles (comma-separated)", "Brand or older names, if any")}
          {field("gst", "GST number", "GSTIN")}
          {field("address", "Registered address", "Address as on the GST certificate", true)}
          <div className="grid gap-3 sm:grid-cols-3">{field("website", "Website", "https://…")}{field("phone", "Phone", "Business phone")}{field("email", "Email", "Business email")}</div>
          {field("documents", "Documents we have ready", "e.g. GST certificate, incorporation certificate, builder authorisation letters, RERA agent registration", true)}
          {data?.canEdit && <div className="flex justify-end gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={save.isPending || !cur.legalName.trim()} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save"}</Button></div>}
        </div>}
      </DialogContent>
    </Dialog>
  );
}

/** Account status → Appeals: priority list of suspended accounts, prepare (study + report + draft), track. */
export function AccountAppeals({ mcc, view = "todo" }: { mcc: string; view?: "todo" | "progress" }) {
  const [days, setDays] = useState(30);
  const [f, setF] = useState<"todo" | "work" | "sent" | "all">(view === "progress" ? "work" : "todo");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(100);
  const [prep, setPrep] = useState<Row | null>(null);
  const [company, setCompany] = useState(false);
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
      {view === "todo" && <div className="rounded-xl border bg-muted/30 p-3 text-sm">
        <b>How it works, in 5 steps:</b>
        <ol className="mt-1 list-decimal space-y-0.5 pl-5">
          <li>Open the suspended account in Google Ads and copy the reason from the red notice at the top.</li>
          <li>Here, click <b>Prepare appeal</b> next to the account and paste the reason.</li>
          <li>The panel reads the account and its website (only reads) and writes a report with the fixes and the appeal text.</li>
          <li>Do the fixes, then send the appeal in Google Ads (the red notice → <b>Contact us</b>).</li>
          <li>Click <b>Appeal sent</b>. It moves to <b>In progress</b>; when Google switches the account on again, it is marked <b>won</b> by itself.</li>
        </ol>
        <a className="mt-1 inline-block text-primary underline" href={data?.overview} target="_blank" rel="noreferrer">Google: account suspensions</a>
      </div>}

      <div className="flex flex-wrap items-center gap-2">
        {(view === "todo" ? [["todo", "No appeal yet"], ["all", "All suspended"]] as const : [["work", "Report ready / preparing"], ["sent", "Sent / rejected"]] as const).map(([k, l]) => (
          <Button key={k} size="sm" variant={f === k ? "default" : "outline"} onClick={() => { setF(k); setLimit(100); }}>{l} ({cnt[k]})</Button>
        ))}
        <Input className="h-8 max-w-xs" placeholder="Search account, ID, MCC or website" value={q} onChange={(e) => setQ(e.target.value)} />
        {view === "todo" && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setCompany(true)}>Our company details</Button>}
      </div>
      {(data?.factsPending ?? 0) > 0 && <p className="text-xs text-muted-foreground">Spend and websites are read for {data!.factsPending} more suspended account(s), a few each hour; their rows say "not read yet".</p>}

      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !shown.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{view === "todo" ? (q ? "Nothing matches." : "No suspended account is waiting for an appeal.") : f === "work" ? "No report is being prepared or waiting. Start one on To appeal." : "No appeal is sent and waiting."}</p> : (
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
                {r.appeal && r.appeal.status !== "cancelled" ? <><Pill s={r.appeal.status} />
                    {r.appeal.nextSendAt && <span className="text-[11px] text-amber-700 dark:text-amber-300" title="Google may not look at a second appeal within 7 days">Next appeal from {dayOf(r.appeal.nextSendAt)}</span>}
                    {r.appeal.fixState === "done" && <span className="text-[11px] text-emerald-700 dark:text-emerald-300">Pages fixed</span>}<Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(r.appeal!.id)}>Open</Button>
                    {["rejected", "failed"].includes(r.appeal.status) && <Button size="sm" variant="ghost" className="h-7" onClick={() => setPrep(r)}>Prepare again</Button>}</>
                  : <Button size="sm" className="h-7" onClick={() => setPrep(r)}>Prepare appeal</Button>}
              </span>
            </div>
          ))}
        </div>
      )}
      {shown.length > limit && <Button variant="ghost" size="sm" onClick={() => setLimit(limit + 200)}>Show more ({shown.length - limit} left)</Button>}

      {prep && <PrepareDialog row={prep} onClose={() => setPrep(null)} onStarted={(id) => { setPrep(null); setOpen(id); }} />}
      {open !== null && <AppealDialog id={open} onClose={() => setOpen(null)} />}
      {company && <CompanyDialog onClose={() => setCompany(false)} />}
    </div>
  );
}

type Ask = { id: string; q: string; type: "yesno" | "text"; hint?: string };
type Intake = { reasonType: string; reasonLabel: string; help: string; readError: string | null; companyFilled: boolean; companyName: string | null; questions: Ask[]; documents: string[];
  owner: { runsUnder: "agency" | "client" | "unknown"; detected: "agency" | "client" | "unknown"; payName: string | null; why: string; warning: string | null } };
type AnswersV = { values: Record<string, string>; docs: string[] };

/** The questions for this reason + the documents to tick. */
function Questions({ questions, documents, v, setV }: { questions: Ask[]; documents: string[]; v: AnswersV; setV: (x: AnswersV) => void }) {
  const set = (id: string, val: string) => setV({ ...v, values: { ...v.values, [id]: val } });
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="text-sm font-medium">Questions for this reason <span className="font-normal text-muted-foreground">(answer what you know; empty = left out of the appeal, never made up)</span></div>
        {questions.map((a) => (
          <div key={a.id} className="space-y-1 text-sm">
            <div>{a.q}</div>
            {a.type === "yesno" ? (
              <div className="flex gap-1">{["yes", "no", "not sure"].map((o) => (
                <Button key={o} type="button" size="sm" variant={v.values[a.id] === o ? "default" : "outline"} className="h-7" onClick={() => set(a.id, v.values[a.id] === o ? "" : o)}>{o}</Button>
              ))}</div>
            ) : <Input className="h-8" value={v.values[a.id] ?? ""} placeholder={a.hint ?? ""} onChange={(e) => set(a.id, e.target.value)} />}
          </div>
        ))}
      </div>
      {documents.length > 0 && <div className="space-y-1 text-sm">
        <div className="font-medium">Documents you have ready <span className="font-normal text-muted-foreground">(only ticked ones are named as attached)</span></div>
        {documents.map((d) => (
          <label key={d} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={v.docs.includes(d)} onChange={(e) => setV({ ...v, docs: e.target.checked ? [...v.docs, d] : v.docs.filter((x) => x !== d) })} /><span>{d}</span></label>
        ))}
      </div>}
    </div>
  );
}

function PrepareDialog({ row, onClose, onStarted }: { row: Row; onClose: () => void; onStarted: (id: number) => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const [text, setText] = useState("");
  const [intake, setIntake] = useState<Intake | null>(null);
  const [runsUnder, setRunsUnder] = useState<RunsUnder>("auto");
  const [claims, setClaims] = useState("");
  const [answers, setAnswers] = useState<AnswersV>({ values: {}, docs: [] });
  const next = useMutation({
    mutationFn: () => call<Intake>("/account-status/appeals/intake", { method: "POST", body: JSON.stringify({ accountId: row.accountId, reasonText: text }) }),
    onSuccess: (r) => { setIntake(r); setRunsUnder(r.owner.detected === "unknown" ? "auto" : r.owner.detected); },
    onError: (e: Error) => toast({ title: "Could not continue", description: e.message, variant: "destructive" }),
  });
  const start = useMutation({
    mutationFn: () => call<{ id: number }>("/account-status/appeals", { method: "POST", body: JSON.stringify({ accountId: row.accountId, reasonText: text, runsUnder, claims, answers }) }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["appeals"] }); onStarted(r.id); },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });
  const undecided = intake && runsUnder === "auto" && intake.owner.detected === "unknown";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Prepare appeal: {name(row)} ({fmtId(row.accountId)}) · step {intake ? 2 : 1} of 2</DialogTitle>
          <DialogDescription>
            {!intake ? <>1. Open this account in Google Ads. 2. Copy the text of the notice at the top (it names the policy, e.g. "Circumventing systems"), and Admin → Policy → Account if it shows more. 3. Paste it here.</>
              : <>Policy: <b>{intake.reasonLabel}</b> · <a className="text-primary underline" href={intake.help} target="_blank" rel="noreferrer">Google's page</a>. Answer what you know; then the panel reads the account and its pages (only reads) and writes the report (about 1–2 minutes). Every answer is checked against the account.</>}
          </DialogDescription>
        </DialogHeader>
        {!intake ? <>
          <Textarea className="min-h-[140px]" placeholder="Paste Google's suspension notice here" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button disabled={text.trim().length < 10 || next.isPending} onClick={() => next.mutate()}>{next.isPending ? "Reading the account…" : "Next: questions"}</Button>
          </div>
        </> : <>
          <div className={cn("rounded-xl border p-3 text-sm", intake.owner.detected === "unknown" ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-muted/30")}>
            <b>Who pays for this account (Google's payments profile): {intake.owner.payName ?? "not shown"}</b>
            <p className="text-xs">{intake.owner.detected === "agency" ? "This is our company: the appeal will be in our name." : intake.owner.detected === "client" ? "This is not our company: a client's account. The appeal and documents will be in this name." : intake.owner.why + "."}
              {!intake.companyFilled && " Fill in Our company details (button on the Appeals page) so the panel can tell our accounts from clients'."}{intake.readError ? ` (Google: ${intake.readError})` : ""}</p>
          </div>
          <OwnerAndClaims runsUnder={runsUnder} setRunsUnder={setRunsUnder} claims={claims} setClaims={setClaims} />
          <Questions questions={intake.questions} documents={intake.documents} v={answers} setV={setAnswers} />
          {undecided && <p className="text-xs font-medium text-amber-700 dark:text-amber-300">Choose whose name the account runs under: without it the appeal has [advertiser name] blanks.</p>}
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setIntake(null)}>Back</Button>
            <div className="flex gap-2"><Button variant="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={start.isPending} onClick={() => start.mutate()}>{start.isPending ? "Starting…" : "Prepare report"}</Button></div>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}

/** Step 1 of an appeal: the panel fixes the landing pages itself (one click); what it cannot do is listed for a person. */
function FixSection({ d }: { d: Detail }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const pages = useQuery<{ pages: FixPage[] }>({ queryKey: ["appeal-fix-pages", d.id], queryFn: () => call(`/account-status/appeals/${d.id}/fix/pages`), enabled: show });
  const f = d.fix;
  async function run(undo: boolean) {
    if (undo && !window.confirm("Put the pages back as they were before the panel fixed them?")) return;
    setBusy(true);
    try {
      await call(`/account-status/appeals/${d.id}/fix${undo ? "/undo" : ""}`, { method: "POST", body: "{}" });
      toast({ title: undo ? "Pages put back" : "Fixing the pages…", description: undo ? undefined : "About a minute. Then the appeal text is written again from the fixed pages." });
      void qc.invalidateQueries({ queryKey: ["appeal", d.id] }); void qc.invalidateQueries({ queryKey: ["appeal-fix-pages", d.id] });
    } catch (e) { toast({ title: "Not done", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  }
  const fixed = f?.sites.reduce((n, x) => n + x.fixed, 0) ?? 0, fine = f?.sites.reduce((n, x) => n + x.fine, 0) ?? 0, live = f?.sites.reduce((n, x) => n + x.live, 0) ?? 0;
  return (
    <section className="space-y-2 rounded-xl border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-semibold">Step 1 · Fix the landing pages</h4>
        {f?.state === "running" ? <span className="inline-flex items-center gap-1 text-xs"><Loader2 className="h-3 w-3 animate-spin" />Fixing now…</span>
          : <Button size="sm" className="h-7" disabled={busy} onClick={() => void run(false)}>{f?.state === "done" ? "Check and fix again" : "Fix landing pages (one click)"}</Button>}
        {f?.state === "done" && fixed > 0 && <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => void run(true)}>Undo</Button>}
      </div>
      {!f && <p className="text-xs text-muted-foreground">The panel opens the pages this account's ads use and fixes what Google checks: it removes "official website" claims, adds a disclaimer, the privacy policy link and the RERA number (only when the website itself shows it). Every page is backed up first; Undo puts it back. What it cannot do safely, it lists below for you.</p>}
      {f?.state === "failed" && <p className="text-xs text-red-700 dark:text-red-300">Could not finish: {f.error}</p>}
      {f?.state === "undone" && <p className="text-xs text-muted-foreground">The pages were put back as they were.</p>}
      {f?.state === "done" && <>
        <p className="text-xs">{f.sites.length ? f.sites.map((x) => `${x.website}: ${x.fixed} page(s) fixed${x.fine ? `, ${x.fine} already fine` : ""}${x.failed ? `, ${x.failed} could not be changed` : ""}`).join(" · ") : "No page of this account is in the panel's websites."}{fixed ? ` · ${live} of ${fixed} seen on the live site` : ""}{fine && !fixed ? " · nothing needed changing" : ""}. Checked again every 2 hours while the appeal is open{f.refixed ? ` (fixed again ${f.refixed} time(s) after new uploads)` : ""}.</p>
        {f.done.length > 0 && <div><p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Done by the panel</p><ul className="list-disc pl-5 text-xs">{f.done.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {f.human.length > 0 && <div><p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Needs a person (the panel does not guess these)</p><ul className="list-disc pl-5 text-xs">{f.human.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        <p className="text-xs text-muted-foreground">In the account itself (billing, verification, users, documents) only a person can act: Google lets no tool change a suspended account. Those steps are in the report below.</p>
        <button type="button" className="text-xs text-primary underline" onClick={() => setShow(!show)}>{show ? "Hide" : "Show"} every page</button>
        {show && <ul className="max-h-60 space-y-1 overflow-auto text-xs">{(pages.data?.pages ?? []).map((p) => (
          <li key={p.objectName} className="rounded bg-muted/30 p-1.5"><a href={p.url} target="_blank" rel="noreferrer" className="break-all text-primary underline">{p.url}</a> · {p.state === "fixed" ? "fixed" : p.state === "ok" ? "fine" : p.state}{p.live ? ` · live: ${p.live === "ok" ? "seen" : p.live === "old" ? "not visible yet" : "not reachable"}` : ""}
            {p.done.length > 0 && <span className="block text-muted-foreground">{p.done.join(" · ")}</span>}</li>))}</ul>}
      </>}
    </section>
  );
}

function RedoSection({ d }: { d: Detail }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [runsUnder, setRunsUnder] = useState<RunsUnder>(d.runsUnder ?? "auto");
  const [claims, setClaims] = useState(d.claims ?? "");
  const [answers, setAnswers] = useState<AnswersV>(d.answers ?? { values: {}, docs: [] });
  const redo = useMutation({
    mutationFn: () => call(`/account-status/appeals/${d.id}/redo`, { method: "POST", body: JSON.stringify({ runsUnder, claims, answers }) }),
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ["appeal", d.id] }); qc.invalidateQueries({ queryKey: ["appeals"] }); toast({ title: "Preparing again" }); },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Change answers / whose name, and prepare again</Button>;
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <OwnerAndClaims runsUnder={runsUnder} setRunsUnder={setRunsUnder} claims={claims} setClaims={setClaims} />
      <Questions questions={d.questions ?? []} documents={d.documentsOffered ?? []} v={answers} setV={setAnswers} />
      <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button size="sm" disabled={redo.isPending} onClick={() => redo.mutate()}>{redo.isPending ? "Starting…" : "Prepare again"}</Button></div>
    </div>
  );
}

function AppealDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data: d } = useQuery<Detail>({ queryKey: ["appeal", id], queryFn: () => call(`/account-status/appeals/${id}`), refetchInterval: (q) => { const x = q.state.data as Detail | undefined; return x?.status === "preparing" || x?.fix?.state === "running" ? 4000 : false; } });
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
          {["ready", "failed"].includes(d.status) && <RedoSection d={d} />}
          {d.status === "failed" && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">The report could not be made: {d.error}</p>}
          {d.nextSendAt && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            An appeal for this account was sent on <b>{dayOf(d.lastSentAt!)}</b>. Do not send another one before <b>{dayOf(d.nextSendAt)}</b>: Google may stop looking at appeals for 7 days if you send too many.</p>}
          {!["won", "cancelled", "active_again"].includes(d.status) && <FixSection d={d} />}
          {d.unreadable.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Google did not let the panel read: {d.unreadable.join(" · ")}. The report uses only what could be read.</p>}

          {d.owner && <div className={cn("rounded-xl border p-3 text-sm", d.owner.warning ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-muted/30")}>
            <b>Runs under: {d.owner.runsUnder === "agency" ? "our company" : d.owner.runsUnder === "client" ? `the client (${d.owner.payName})` : "not decided"}</b>
            {d.owner.chosen === "auto" ? " (found from the account)" : " (chosen by the team)"}. <span className="text-xs">{d.owner.why}.</span>
            {d.owner.warning && <p className="mt-1 text-xs font-medium">{d.owner.warning}</p>}
          </div>}
          {d.report && <div className="space-y-4 text-sm">
            <section><h4 className="font-semibold">Summary</h4><p>{d.report.summary}</p></section>
            {(d.report.tally?.length ?? 0) > 0 && <section><h4 className="font-semibold">Checked against the account</h4>
              <p className="text-xs text-muted-foreground">Google's reason and what the team said, point by point, compared with what the account really shows.</p>
              <ul className="mt-1 space-y-1">{d.report.tally!.map((t, i) => (
                <li key={i} className="flex gap-2">
                  <span className={cn("mt-0.5 h-fit shrink-0 rounded px-1.5 text-[10px] font-semibold uppercase", t.verdict === "matches" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : t.verdict === "contradicts" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : "bg-muted")}>
                    {t.verdict === "matches" ? "account shows it" : t.verdict === "contradicts" ? "account says no" : "not shown"}</span>
                  <span><span className="text-xs text-muted-foreground">{t.from === "google" ? "Google: " : "Team: "}</span>{t.claim}<Proof ids={t.evidence} />{t.note && <span className="block text-xs text-muted-foreground">{t.note}</span>}</span>
                </li>))}</ul>
              {d.report.tally!.some((t) => t.verdict === "contradicts") && <p className="mt-1 text-xs font-medium text-red-700 dark:text-red-300">Points marked "account says no" are left out of the appeal text. Fix them in the account first, or correct what was said.</p>}
            </section>}
            <section><h4 className="font-semibold">Most likely cause <span className="font-normal text-muted-foreground">({d.report.likelyCause.confidence})</span></h4><p>{d.report.likelyCause.text}<Proof ids={d.report.likelyCause.evidence} /></p></section>
            {d.report.findings.length > 0 && <section><h4 className="font-semibold">What the panel found</h4>
              <ul className="space-y-1">{d.report.findings.map((x, i) => <li key={i} className="flex gap-2"><span className={cn("mt-0.5 h-fit rounded px-1.5 text-[10px] font-semibold uppercase", x.severity === "high" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : x.severity === "medium" ? "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" : "bg-muted")}>{x.severity}</span><span>{x.text}<Proof ids={x.evidence} /></span></li>)}</ul>
              {(d.report.droppedFindings ?? 0) > 0 && <p className="mt-1 text-xs text-muted-foreground">{d.report.droppedFindings} point(s) left out: no proof for them.</p>}
            </section>}
            {d.report.fixes.length > 0 && <section><h4 className="font-semibold">Fix before appealing</h4><ol className="list-decimal space-y-1 pl-5">{d.report.fixes.map((x, i) => <li key={i}>{x.text}<Proof ids={x.evidence} /></li>)}</ol></section>}
            {d.report.documents.length > 0 && <section><h4 className="font-semibold">Keep these documents ready</h4><ul className="list-disc pl-5">{d.report.documents.map((x, i) => <li key={i}>{x}</li>)}</ul></section>}
            <section>
              <div className="flex items-center justify-between"><h4 className="font-semibold">Appeal text: copy it into Google's appeal form (fill any [brackets] first)</h4><Button size="sm" variant="outline" onClick={() => copy(d.draft ?? d.report!.draft)}><Copy className="mr-1 h-3 w-3" />Copy</Button></div>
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
              {["ready", "failed", "rejected"].includes(d.status) && <Button size="sm" onClick={() => mark.mutate("sent")} disabled={mark.isPending || !!d.nextSendAt} title={d.nextSendAt ? `Wait until ${dayOf(d.nextSendAt)}` : undefined}>I sent the appeal in Google Ads</Button>}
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

/** Appeals → Report: results in a period, per MCC, and every earlier appeal; CSV. */
export function AppealsReport({ mcc }: { mcc: string }) {
  const [days, setDays] = useState(30);
  const [open, setOpen] = useState<number | null>(null);
  const from = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (days - 1)); return d.toISOString(); }, [days]);
  const { data, isLoading } = useQuery<ListData>({ queryKey: ["appeals", from], queryFn: () => call(`/account-status/appeals?from=${from}`), refetchInterval: 60_000 });
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const rows = data.suspended.filter((r) => mcc === "all" || r.managerId === mcc);
  const hist = data.history.filter((h) => mcc === "all" || h.managerId === mcc);
  const by = new Map<string, { name: string; suspended: number; none: number; work: number; sent: number; rejected: number; spend: Record<string, number>; inUse: number }>();
  for (const r of rows) {
    const k = r.managerId ?? "-";
    const x = by.get(k) ?? { name: r.managerName || (r.managerId ? fmtId(r.managerId) : "No MCC"), suspended: 0, none: 0, work: 0, sent: 0, rejected: 0, spend: {}, inUse: 0 };
    const st = r.appeal?.status;
    x.suspended++; if (r.inUse) x.inUse++;
    if (!st || st === "cancelled") x.none++; else if (["preparing", "ready", "failed"].includes(st)) x.work++; else if (st === "sent") x.sent++; else if (st === "rejected") x.rejected++;
    if (r.spend90) { const c = r.currency ?? "?"; x.spend[c] = (x.spend[c] ?? 0) + r.spend90; }
    by.set(k, x);
  }
  const mccs = [...by.values()].sort((a, b) => b.suspended - a.suspended);
  const csv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Account", "Account name", "MCC", "Suspended since", "Spend 90 days", "Currency", "In use", "Websites", "Appeal", "Prepared", "Sent", "Result date"],
      ...rows.map((r) => [fmtId(r.accountId), name(r), r.managerName, r.suspendedAt?.slice(0, 10) ?? (r.suspendedBefore ? `before ${r.suspendedBefore.slice(0, 10)}` : ""), r.spend90 ?? "", r.currency, r.inUse ? "yes" : "no", r.domains.join(" "), r.appeal ? STATUS[r.appeal.status]?.[0] ?? r.appeal.status : "No appeal yet", r.appeal?.createdAt?.slice(0, 10), r.appeal?.sentAt?.slice(0, 10), r.appeal?.outcomeAt?.slice(0, 10)]),
      ...hist.map((h) => [fmtId(h.accountId), name(h), "", "", "", "", "", "", STATUS[h.status]?.[0] ?? h.status, h.createdAt?.slice(0, 10), h.sentAt?.slice(0, 10), h.outcomeAt?.slice(0, 10)])];
    const el = document.createElement("a"); el.href = URL.createObjectURL(new Blob([lines.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" })); el.download = `appeals-report.csv`; el.click();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Period</span>
        {[7, 30, 90, 365].map((d) => <Button key={d} size="sm" variant={days === d ? "default" : "outline"} onClick={() => setDays(d)}>Last {d} days</Button>)}
        <Button size="sm" variant="ghost" className="ml-auto" onClick={csv}><Download className="mr-1 h-3 w-3" />CSV (all accounts and appeals)</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {([["Reports prepared", data.counts.prepared], ["Appeals sent", data.counts.sent], ["Won (active again)", data.counts.won], ["Rejected", data.counts.rejected], ["Avg days sent → active", data.counts.avgDaysToWin ?? "—"]] as const).map(([l, n]) => (
          <div key={l} className="rounded-xl border bg-card p-3"><div className="text-2xl font-semibold">{typeof n === "number" ? n.toLocaleString() : n}</div><div className="text-xs text-muted-foreground">{l} · last {days} days</div></div>
        ))}
      </div>
      {mcc !== "all" && <p className="text-xs text-muted-foreground">The 5 numbers above are for all MCCs; the table and list below follow the MCC you picked.</p>}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Suspended now, by MCC</h3>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>{["MCC", "Suspended", "In use", "No appeal yet", "Preparing / ready", "Sent, waiting", "Rejected", "Spend 90 days"].map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}</tr></thead>
            <tbody>{mccs.map((m) => (
              <tr key={m.name} className="border-t"><td className="px-3 py-2 font-medium">{m.name}</td><td className="px-3 py-2">{m.suspended}</td><td className="px-3 py-2">{m.inUse}</td><td className="px-3 py-2">{m.none}</td><td className="px-3 py-2">{m.work}</td><td className="px-3 py-2">{m.sent}</td><td className="px-3 py-2">{m.rejected}</td><td className="px-3 py-2">{Object.keys(m.spend).length ? Object.entries(m.spend).sort((a, b) => b[1] - a[1]).map(([c, n]) => money(n, c)).join(" + ") : "—"}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Spend of the last 90 days, added up per currency (never mixed); accounts whose spend is not read yet are left out.</p>
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Earlier appeals (account no longer suspended)</h3>
        {!hist.length ? <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">None yet.</p> : (
          <div className="overflow-hidden rounded-xl border">
            {hist.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-sm first:border-t-0">
                <span className="min-w-0 flex-1 truncate"><b>{name(h)}</b> <span className="font-mono text-xs text-muted-foreground">{fmtId(h.accountId)}</span></span>
                <span className="text-xs text-muted-foreground">{h.sentAt ? `sent ${when(h.sentAt)}` : `prepared ${when(h.createdAt)}`}{h.outcomeAt ? ` · ${when(h.outcomeAt)}` : ""}</span>
                <Pill s={h.status} /><Button size="sm" variant="ghost" className="h-7" onClick={() => setOpen(h.id)}>Open</Button>
              </div>
            ))}
          </div>
        )}
      </section>
      {open !== null && <AppealDialog id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

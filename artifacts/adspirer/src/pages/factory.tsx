import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FriendlyError, type PlainError } from "@/components/friendly-error";
import { MappingEditor, SheetRows, type SheetField, type SheetRowView } from "@/components/sheet-mapping";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import { Bot, CheckCircle2, XCircle, RotateCcw, Upload, KeyRound, BookOpen, Rocket, ListChecks, Factory, MessageSquare, FileText, Library, Megaphone, AlertTriangle, Send, Download } from "lucide-react";

// ───────────── API ─────────────

async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/agentic${url}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = body.details ? `: ${JSON.stringify(body.details).slice(0, 300)}` : "";
    throw new Error((body.error ?? res.statusText) + details);
  }
  return body as T;
}

interface Run {
  id: string; batchId: string | null; kind: string; platform: string; campaignType: string;
  status: string; stage: string; error: string | null; brief: any; llmCostMicros: number;
  sourceCampaignId: string | null; createdAt: string; updatedAt: string; campaignName?: string | null;
  errorPlain?: PlainError | null;
}
interface Playbook {
  key: string; id: number; version: number; name: string; platform: string; campaignType: string;
  status: "stable" | "beta"; description: string; customized: boolean; requiredBriefFields: string[];
}

/** Money in the ad account's currency, e.g. ₹45,600 (falls back to "45,600 XYZ"). */
function money(amount: number, currency?: string | null): string {
  const n = Math.round(Number(amount) || 0);
  try { if (currency) return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(n); } catch { /* unknown code */ }
  return `${n.toLocaleString("en-IN")}${currency ? ` ${currency}` : ""}`;
}

const STATUS_COLOR: Record<string, string> = {
  queued: "bg-slate-100 text-slate-700 dark:bg-slate-950/60 dark:text-slate-300", running: "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300", needs_input: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300", awaiting_brain: "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300",
  awaiting_review: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300", approved: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  live: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300", applied: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  rejected: "bg-zinc-200 text-zinc-700 dark:bg-zinc-950/60 dark:text-zinc-300", failed: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300", cancelled: "bg-zinc-100 text-zinc-500 dark:bg-zinc-950/60 dark:text-zinc-300",
};

const STATUS_LABEL: Record<string, [string, string]> = {
  queued: ["Waiting", "In line to start"], running: ["Working", "Agents are planning, writing or building"],
  needs_input: ["Needs info", "Something is missing (e.g. images): open it to see what"],
  awaiting_brain: ["Waiting for Claude", "An AI step is waiting for the claude.ai connector (or an API key)"],
  awaiting_review: ["Built PAUSED", "Ready: check it here, then turn it on yourself in Google Ads / Meta (the panel marks it Live by itself). Edits/optimisations: check and apply"], approved: ["Applying", "Approved: changes being applied"],
  live: ["Live", "Turned on in the ad account (or managed campaign); the optimiser looks after it"], applied: ["Applied", "Changes are in the ad account"],
  rejected: ["Rejected", "Not used"], failed: ["Failed", "Open it to see the error and retry"], cancelled: ["Cancelled", "Stopped"],
};

function StatusBadge({ status }: { status: string }) {
  const [label, help] = STATUS_LABEL[status] ?? [status.replace(/_/g, " "), ""];
  return <span title={help} className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${STATUS_COLOR[status] ?? "bg-muted"}`}>{label}</span>;
}

// ───────────── CSV ─────────────

const NUMBER_FIELDS = new Set(["dailyBudget", "monthlyBudget"]); // the single-campaign form

// CSV / Excel rows are read and checked on the server (POST /api/agentic/sheet/check), same as the chat's bulk sheet.

const CSV_TEMPLATE = `operation,runId,instruction,campaignType,adAccountId,businessName,product,landingPageUrl,dailyBudget,currency,locations,vertical,reraNumber,reraWebsite,audience,usps,offers,phone,imageUrls,squareImageUrls,logoUrl,metaPageId,leadFormId,pixelId,notes
create,,,google_search,1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,2000,INR,Pune,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Families upgrading homes,Near metro|Clubhouse,Zero brokerage,+919800000000,,,,,,,
create,,,google_demandgen,1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,1500,INR,Pune,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Young families,Near metro,,,https://acme.example/wide.jpg,https://acme.example/square.jpg,https://acme.example/logo.png,,,,
create,,,meta_leads,act_1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,1500,INR,India,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Families 28-50,Near metro,Site visit offer,,https://acme.example/square.jpg,,,123456789,987654321,,
edit,PUT-RUN-ID-HERE,Raise daily budget by 20% and add 5 negative keywords for rentals,,,,,,,,,,,,,,,,,,,,,,
optimize,PUT-RUN-ID-HERE,,,,,,,,,,,,,,,,,,,,,,,`;

// ───────────── Page ─────────────

/** Live updates over Server-Sent Events: refresh queries when runs change (no tight polling). */
function useLiveUpdates() {
  const qc = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    const es = new EventSource("/api/agentic/stream", { withCredentials: true });
    es.onopen = () => setLive(true);
    es.onerror = () => setLive(false);
    es.addEventListener("runs", () => {
      for (const k of ["agentic-stats", "agentic-runs", "agentic-run", "agentic-campaigns", "knowledge"]) qc.invalidateQueries({ queryKey: [k] });
    });
    return () => es.close();
  }, [qc]);
  return live;
}

function useMe() {
  return useQuery({ queryKey: ["assistant-me"], queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(), staleTime: 300_000 });
}
const APPROVER_ONLY = "Only the account owner or a reviewer can apply changes.";
const CHANGE_KINDS = new Set(["edit", "optimize"]);

export default function FactoryPage() {
  const [openRun, setOpenRun] = useState<string | null>(null);
  const live = useLiveUpdates();
  const { data: stats } = useQuery({ queryKey: ["agentic-stats"], queryFn: () => api("/stats"), refetchInterval: 60000 });
  // Open on the review queue when something is waiting; otherwise on "Create & change".
  const [tab, setTab] = useState<string | null>(null);
  useEffect(() => { if (tab === null && stats) setTab(stats?.runs?.awaiting_review ? "review" : "new"); }, [stats, tab]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Factory className="h-6 w-6" /> Campaign Factory</h1>
          <p className="text-sm text-muted-foreground">
            Agents plan, write and build campaigns PAUSED, following your playbooks. You switch new campaigns on yourself in Google Ads / Meta.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs sm:gap-2 sm:text-sm">
          <div className="rounded border px-3 py-1">{live ? "● live" : "○ offline"}</div>
          {["running", "queued", "awaiting_brain", "needs_input", "awaiting_review", "live", "failed"].map((s) => (
            <div key={s} className="rounded border px-3 py-1"><StatusBadge status={s} /> <b>{stats?.runs?.[s] ?? 0}</b></div>
          ))}
          <div className="rounded border px-3 py-1">AI cost <b>${(stats?.llmCostUsd ?? 0).toFixed(2)}</b></div>
        </div>
      </div>

      {(stats?.runs?.awaiting_brain ?? 0) > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-violet-300 bg-violet-50 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span><b>{stats.runs.awaiting_brain} campaign(s)</b> are waiting for Claude to do the AI work (strategy, ad copy). Open Claude (with the Digital Rubix connector) and say: <i>"Process factory tasks"</i>.</span>
          <a href="https://claude.ai/new" target="_blank" rel="noreferrer"><Button size="sm">Open Claude</Button></a>
        </div>
      )}

      <div className="grid gap-2 rounded-lg border bg-muted/50 p-3 text-sm sm:grid-cols-4">
        {[
          ["1. Tell it", <>Chat in Claude (see <Link href="/chat" className="underline">Ads Assistant</Link>), fill the form, or upload a sheet.</>],
          ["2. Built PAUSED", "Agents follow the trainer playbooks and build in your ad account. Nothing spends."],
          ["3. Check", "Open it in the Review queue: ads, spend per month and the checklist. Request changes if needed."],
          ["4. You switch it on", "Turn it on yourself in Google Ads / Meta. The panel sees it within ~15 min, marks it Live and keeps optimising (changes only after your OK)."],
        ].map(([h, b], i) => <div key={i}><div className="font-medium">{h}</div><div className="text-xs text-muted-foreground">{b}</div></div>)}
      </div>

      <Tabs value={tab ?? "new"} onValueChange={setTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
          <TabsTrigger value="new"><Rocket className="mr-1 h-4 w-4" />Create & change</TabsTrigger>
          <TabsTrigger value="review"><ListChecks className="mr-1 h-4 w-4" />Review queue {stats?.runs?.awaiting_review ? `(${stats.runs.awaiting_review})` : ""}</TabsTrigger>
          <TabsTrigger value="campaigns"><Megaphone className="mr-1 h-4 w-4" />Campaigns</TabsTrigger>
          <TabsTrigger value="runs"><Bot className="mr-1 h-4 w-4" />Runs</TabsTrigger>
          <TabsTrigger value="knowledge"><Library className="mr-1 h-4 w-4" />Knowledge</TabsTrigger>
          <TabsTrigger value="playbooks"><BookOpen className="mr-1 h-4 w-4" />Playbooks</TabsTrigger>
          <TabsTrigger value="keys"><KeyRound className="mr-1 h-4 w-4" />AI keys</TabsTrigger>
        </TabsList>
        <TabsContent value="new"><CreateAndChange onOpen={setOpenRun} /></TabsContent>
        <TabsContent value="campaigns"><Campaigns onOpen={setOpenRun} /></TabsContent>
        <TabsContent value="knowledge"><Knowledge /></TabsContent>
        <TabsContent value="review"><RunsTable status="awaiting_review" selectable onOpen={setOpenRun} /></TabsContent>
        <TabsContent value="runs"><RunsTable onOpen={setOpenRun} /></TabsContent>
        <TabsContent value="playbooks"><Playbooks /></TabsContent>
        <TabsContent value="keys"><AiKeys /></TabsContent>
      </Tabs>

      <RunSheet runId={openRun} onClose={() => setOpenRun(null)} onOpen={setOpenRun} />
    </div>
  );
}

// ───────────── New batch ─────────────

interface SheetCheckResult { headers: string[]; mapping: string[]; fields: SheetField[]; rows: (SheetRowView & { op: any })[]; error?: string }

function NewBatch() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [raw, setRaw] = useState("");
  const [file, setFile] = useState<File | null>(null);       // uploaded CSV / Excel (checked on the server)
  const [mapping, setMapping] = useState<string[] | undefined>(undefined);
  const [check, setCheck] = useState<SheetCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<any>(null);
  const { data: pb } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });

  const isJson = /^\s*[[{]/.test(raw);
  // JSON stays as typed; CSV text and files go through the same server check as the chat's bulk sheet.
  const jsonOps = useMemo(() => {
    if (!isJson) return [];
    try {
      const j = JSON.parse(raw.trim());
      const arr = Array.isArray(j) ? j : [j];
      return arr.map((x: any) => (x && typeof x.type === "string" ? x : { type: "create", brief: x }));
    } catch { return []; }
  }, [raw, isJson]);

  useEffect(() => {
    const body: Blob | null = file ?? (!isJson && raw.trim() ? new Blob([raw], { type: "text/csv" }) : null);
    if (!body) { setCheck(null); return; }
    let stop = false;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await fetch("/api/agentic/sheet/check", {
          method: "POST", credentials: "include", body,
          headers: { "Content-Type": file?.type || "text/csv", "X-File-Name": encodeURIComponent(file?.name ?? "pasted.csv"), ...(mapping ? { "X-Mapping": encodeURIComponent(JSON.stringify(mapping)) } : {}) },
        });
        const j = await res.json().catch(() => ({}));
        if (!stop) setCheck(res.ok ? j : { headers: [], mapping: [], fields: [], rows: [], error: j.error ?? res.statusText });
      } catch (e) { if (!stop) setCheck({ headers: [], mapping: [], fields: [], rows: [], error: (e as Error).message }); }
      finally { if (!stop) setChecking(false); }
    }, file ? 0 : 700);
    return () => { stop = true; clearTimeout(t); };
  }, [raw, file, mapping, isJson]);

  const readyOps = isJson ? jsonOps : (check?.rows ?? []).filter((r) => r.ok).map((r) => r.op);
  const badRows = isJson ? 0 : (check?.rows ?? []).filter((r) => !r.ok).length;

  const submit = useMutation({
    mutationFn: () => api("/operations", { method: "POST", body: JSON.stringify({ name, operations: readyOps }) }),
    onSuccess: (r) => {
      const failed = r.results.filter((x: any) => !x.ok);
      setResult({ rejected: failed.map((x: any) => ({ index: x.index, errors: x.errors ?? [] })) });
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
      toast({ title: `${r.results.length - failed.length} operation(s) started`, description: failed.length ? `${failed.length} stopped at the last check — see below` : "Everything is built PAUSED for review." });
      setMapping((m) => (m ? [...m] : m)); // re-check: submitted rows now show as already in the Factory
    },
    onError: (e: Error) => toast({ title: "Batch rejected", description: e.message, variant: "destructive" }),
  });

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setResult(null); setMapping(undefined);
    if (/\.json$/i.test(f.name)) { setFile(null); setRaw(await f.text()); return; }
    if (/\.csv$/i.test(f.name) && f.size < 300_000) { setFile(null); setRaw(await f.text()); return; }
    setRaw(""); setFile(f);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Submit briefs</CardTitle>
          <CardDescription>CSV, Excel or JSON, one row per operation. <code>operation</code> = create (default), edit (runId + instruction), optimize (runId) or import (platform). Use <code>|</code> between list values. Up to 5,000 rows. Every row is checked (account, currency, required fields, duplicates in the account and the Factory) before anything starts.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input placeholder="Batch name (e.g. Pune projects — Jan)" value={name} onChange={(e) => setName(e.target.value)} />
          {file ? (
            <div className="flex items-center gap-2 rounded-md border p-3 text-sm">
              <FileText className="h-4 w-4" /> <b className="truncate">{file.name}</b> <span className="text-muted-foreground">({Math.max(1, Math.round(file.size / 1024))} KB)</span>
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { setFile(null); setMapping(undefined); setCheck(null); }}>Remove</Button>
            </div>
          ) : (
            <Textarea className="min-h-[200px] font-mono text-xs" value={raw} onChange={(e) => { setRaw(e.target.value); setResult(null); }} placeholder="Paste CSV or JSON here, or upload a CSV / Excel file…" />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded border px-3 py-1.5 text-sm">
              <Upload className="h-4 w-4" /> Upload CSV / Excel
              <input type="file" accept=".csv,.json,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <Button variant="outline" size="sm" onClick={() => { setFile(null); setMapping(undefined); setRaw(CSV_TEMPLATE); }}>Load example</Button>
            <Button variant="outline" size="sm" onClick={() => {
              const blob = new Blob([CSV_TEMPLATE], { type: "text/csv" });
              const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "campaign-factory-template.csv"; a.click();
            }}><Download className="mr-1 h-4 w-4" />Template</Button>
            <span className="text-sm text-muted-foreground">
              {checking ? "Checking…" : isJson ? `${jsonOps.length} operation(s) detected` : check ? `${readyOps.length} ready${badRows ? ` · ${badRows} need a fix` : ""}` : ""}
            </span>
            <Button className="ml-auto" disabled={!readyOps.length || submit.isPending || checking} onClick={() => submit.mutate()}>
              <Rocket className="mr-1 h-4 w-4" /> {submit.isPending ? "Submitting…" : `Run ${readyOps.length || ""} ${isJson ? "" : "ready "}operation(s)`}
            </Button>
          </div>
          {!isJson && check?.error && <div className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">{check.error}</div>}
          {!isJson && check && check.headers.length > 0 && (
            <MappingEditor headers={check.headers} mapping={check.mapping} fields={check.fields} busy={checking} onApply={(m) => setMapping(m)} />
          )}
          {!isJson && check && check.rows.length > 0 && (
            <div className="max-h-[40dvh] overflow-y-auto rounded-md border p-2"><SheetRows rows={check.rows} /></div>
          )}
          {result?.rejected?.length > 0 && (
            <div className="rounded border border-red-200 bg-red-50 p-3 text-sm dark:border-red-900 dark:bg-red-950/40">
              <b>Stopped at the last check</b>
              <ul className="mt-1 list-disc pl-5">
                {result.rejected.slice(0, 50).map((r: any) => <li key={r.index}>Operation {r.index + 1}: {r.errors.join("; ")}</li>)}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Campaign types</CardTitle><CardDescription>Use the key in the <code>campaignType</code> column.</CardDescription></CardHeader>
        <CardContent className="space-y-2 text-sm">
          {(pb?.playbooks ?? []).map((p) => (
            <div key={p.key} className="rounded border p-2">
              <div className="flex items-center justify-between">
                <code className="font-semibold">{p.key}</code>
                <Badge variant={p.status === "stable" ? "default" : "secondary"}>{p.status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">Needs: {p.requiredBriefFields.join(", ")}</div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

// ───────────── Runs table ─────────────

function RunsTable({ status, selectable, onOpen }: { status?: string; selectable?: boolean; onOpen: (id: string) => void }) {
  const { data: me } = useMe();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<string>(status ?? "all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const q = filter === "all" ? "" : `?status=${filter}`;
  const { data, isLoading } = useQuery<{ runs: Run[] }>({
    queryKey: ["agentic-runs", filter], queryFn: () => api(`/runs${q}`), refetchInterval: 60000,
  });
  const runs = data?.runs ?? [];
  const selectedChanges = runs.filter((r) => selected.has(r.id) && CHANGE_KINDS.has(r.kind)).map((r) => r.id);

  const bulk = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      api("/runs/bulk-review", { method: "POST", body: JSON.stringify({ runIds: decision === "approve" ? selectedChanges : [...selected], decision }) }),
    onSuccess: (r: any) => {
      const ok = r.results.filter((x: any) => x.ok).length;
      toast({ title: `${ok} run(s) updated`, description: ok < r.results.length ? `${r.results.length - ok} failed` : undefined });
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
    },
    onError: (e: Error) => toast({ title: "Bulk review failed", description: e.message, variant: "destructive" }),
  });

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">{status === "awaiting_review" ? "Built PAUSED — check, then switch on in Google Ads / Meta yourself" : "All runs"}</CardTitle>
        <div className="flex items-center gap-2">
          {selectable && selected.size > 0 && (
            <>
              {selectedChanges.length > 0 && <Button size="sm" onClick={() => bulk.mutate("approve")} disabled={bulk.isPending || me?.canApprove === false} title={me?.canApprove === false ? APPROVER_ONLY : "Applies the selected edits/optimisations. New campaigns are switched on by you in Google Ads / Meta."}><CheckCircle2 className="mr-1 h-4 w-4" />Apply {selectedChanges.length} change(s)</Button>}
              <Button size="sm" variant="outline" onClick={() => bulk.mutate("reject")} disabled={bulk.isPending}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
            </>
          )}
          {!status && (
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["all", "queued", "running", "awaiting_brain", "needs_input", "awaiting_review", "approved", "live", "applied", "failed", "rejected", "cancelled"].map((s) =>
                  <SelectItem key={s} value={s}>{s.replace("_", " ")}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing here yet.</p>
        ) : (
          <>
          {/* Phones: one card per campaign */}
          <ul className="space-y-2 md:hidden">
            {runs.map((r) => (
              <li key={r.id} className="flex items-start gap-3 rounded-lg border bg-card p-3 active:bg-muted/60" onClick={() => onOpen(r.id)}>
                {selectable && <span onClick={(e) => e.stopPropagation()} className="pt-0.5"><Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} aria-label="Select" /></span>}
                <div className="min-w-0 flex-1">
                  <div className="font-medium leading-snug break-words">{r.campaignName ?? `${r.brief?.businessName} — ${r.brief?.product}`}</div>
                  {r.campaignName && <div className="text-xs text-muted-foreground break-words">{r.brief?.businessName} — {r.brief?.product}</div>}
                  {r.error && <div className="mt-1 text-xs text-red-600 line-clamp-2"><FriendlyError text={r.error} plain={r.errorPlain} compact /></div>}
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <StatusBadge status={r.status} />
                    <code>{r.campaignType}</code>
                    <span>{r.kind}</span>
                    <span>{new Date(r.updatedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                {selectable && <TableHead className="w-8"><Checkbox checked={selected.size === runs.length} onCheckedChange={(c) => setSelected(c ? new Set(runs.map((r) => r.id)) : new Set())} /></TableHead>}
                <TableHead>Campaign</TableHead><TableHead>Type</TableHead><TableHead className="hidden xl:table-cell">Kind</TableHead>
                <TableHead>Status</TableHead><TableHead className="hidden xl:table-cell">Stage</TableHead><TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => onOpen(r.id)}>
                  {selectable && <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} /></TableCell>}
                  <TableCell>
                    <div className="font-medium">{r.campaignName ?? `${r.brief?.businessName} — ${r.brief?.product}`}</div>
                    {r.campaignName && <div className="max-w-md truncate text-xs text-muted-foreground">{r.brief?.businessName} — {r.brief?.product}</div>}
                    {r.error && <div className="max-w-md truncate text-xs text-red-600"><FriendlyError text={r.error} plain={r.errorPlain} compact /></div>}
                  </TableCell>
                  <TableCell><code className="text-xs">{r.campaignType}</code></TableCell>
                  <TableCell className="text-xs hidden xl:table-cell">{r.kind}</TableCell>
                  <TableCell><StatusBadge status={r.status} /></TableCell>
                  <TableCell className="text-xs hidden xl:table-cell">{r.stage}</TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{new Date(r.updatedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────── Run detail ─────────────

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-96 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(value, null, 2)}</pre>;
}

const PF_ICON: Record<string, string> = { pass: "✅", warn: "⚠️", fail: "❌", unknown: "❔" };

function Preflight({ run, onRecheck, onConfirmQr, pending }: { run: any; onRecheck: () => void; onConfirmQr: () => void; pending: boolean }) {
  const pf = run.validation?.preflight;
  const qr = pf?.items.find((i: any) => i.id === "rera_qr" && i.result !== "pass");
  return (
    <div className={`rounded border p-2 text-xs ${pf && !pf.ok ? "border-red-300 bg-red-50" : "border-slate-200"}`}>
      <div className="mb-1 flex items-center justify-between">
        <b>Launch checklist {pf ? (pf.ok ? "— clear" : "— fix the ❌ items before you turn it on") : "— not run yet"}</b>
        <Button size="sm" variant="ghost" onClick={onRecheck} disabled={pending}>Re-check</Button>
      </div>
      {pf && (
        <ul className="space-y-0.5">
          {pf.items.map((i: any) => <li key={i.id}>{PF_ICON[i.result] ?? "•"} <b>{i.label}:</b> {i.detail}</li>)}
        </ul>
      )}
      {qr && (
        <Button size="sm" variant="outline" className="mt-1" disabled={pending} onClick={() => { if (confirm("Confirm: the RERA QR code is printed on ALL images/videos of this campaign?")) onConfirmQr(); }}>
          I checked: RERA QR code is on all images
        </Button>
      )}
      {pf && <div className="mt-1 text-muted-foreground">Checked {new Date(pf.checkedAt).toLocaleString()}. Re-check reads the ad account again.</div>}
    </div>
  );
}

function RunSheet({ runId, onClose, onOpen }: { runId: string | null; onClose: () => void; onOpen: (id: string) => void }) {
  const { data: me } = useMe();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  const { data } = useQuery<any>({
    queryKey: ["agentic-run", runId], queryFn: () => api(`/runs/${runId}`), enabled: !!runId, refetchInterval: 60000,
  });
  const run = data?.run;

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) => api(`/runs/${runId}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) }),
    onSuccess: (r: any, v) => {
      toast({ title: "Done" });
      setNotes("");
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
      qc.invalidateQueries({ queryKey: ["agentic-run", runId] });
      if (r?.runId && r.runId !== runId && (v.path === "review" || v.path === "recreate")) onOpen(r.runId);
    },
    onError: (e: Error) => toast({ title: "Action failed", description: e.message, variant: "destructive" }),
  });

  return (
    <Sheet open={!!runId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>{run ? ((run.spec as { campaignName?: string } | null)?.campaignName ?? `${run.brief?.businessName} — ${run.brief?.product}`) : "Loading…"}</SheetTitle>
          <SheetDescription>{run && <><StatusBadge status={run.status} /> · {run.campaignType} · {run.kind} · stage {run.stage}</>}</SheetDescription>
        </SheetHeader>
        {run && (
          <div className="mt-4 space-y-4">
            {run.status === "awaiting_review" && (
              <Card className="border-amber-300">
                <CardHeader><CardTitle className="text-base">{run.kind === "optimize" ? "Apply these optimizations?" : run.kind === "edit" ? "Apply this edit?" : "Built PAUSED — ready for you"}</CardTitle>
                  <CardDescription>{CHANGE_KINDS.has(run.kind) ? "Changes are applied only after you click Apply. Nothing is switched on." : "Check it here. When you are happy, turn it on yourself in Google Ads / Meta. The panel never switches it on; it notices within ~15 minutes and marks it Live. Request changes to have the agents rebuild with your notes."}</CardDescription></CardHeader>
                <CardContent className="space-y-2">
                  {!["optimize", "edit"].includes(run.kind) && run.brief?.dailyBudget && (
                    <div className="rounded bg-muted/50 p-2 text-sm">
                      <b>Spend once you turn it on:</b> {money(run.brief.dailyBudget, run.brief.currency)}/day ≈ <b>{money(run.brief.dailyBudget * 30.4, run.brief.currency)}/month</b>
                      {run.brief.monthlyBudget ? <> (plan {money(Number(run.brief.monthlyBudget), run.brief.currency)}/month)</> : null}
                    </div>
                  )}
                  {!["optimize", "edit"].includes(run.kind) && <Preflight run={run} onRecheck={() => act.mutate({ path: "preflight" })} onConfirmQr={() => act.mutate({ path: "preflight", body: { confirmReraQr: true } })} pending={act.isPending} />}
                  {run.validation?.warnings?.length > 0 && (
                    <div className="rounded bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"><b>Flags for reviewer:</b><ul className="list-disc pl-4">{run.validation.warnings.map((w: string, i: number) => <li key={i}><FriendlyError text={w} plain={run.warningsPlain?.[i]} /></li>)}</ul></div>
                  )}
                  {me?.canApprove === false && CHANGE_KINDS.has(run.kind) && <div className="rounded bg-muted/50 p-2 text-xs">{APPROVER_ONLY} You can still reject.</div>}
                  {!CHANGE_KINDS.has(run.kind) && (
                    <div className="flex flex-wrap items-center gap-2 rounded border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
                      <span>Status in the ad account: <b>{String((run.createdEntities as any)?.__snapshot?.state?.campaign?.status ?? "PAUSED")}</b>{run.syncedAt ? <> · checked {new Date(run.syncedAt).toLocaleString()}</> : null}</span>
                      <Button size="sm" variant="outline" className="ml-auto" onClick={() => act.mutate({ path: "check-live" })} disabled={act.isPending}>I turned it on — check now</Button>
                    </div>
                  )}
                  <Textarea placeholder="Notes (required for 'Request changes')" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <div className="flex gap-2">
                    {CHANGE_KINDS.has(run.kind) && <Button onClick={() => act.mutate({ path: "review", body: { decision: "approve", notes } })} disabled={act.isPending || me?.canApprove === false} title={me?.canApprove === false ? APPROVER_ONLY : undefined}><CheckCircle2 className="mr-1 h-4 w-4" />Apply changes</Button>}
                    {!["optimize", "edit"].includes(run.kind) && <Button variant="outline" onClick={() => act.mutate({ path: "review", body: { decision: "revise", notes } })} disabled={act.isPending || !notes.trim()}><RotateCcw className="mr-1 h-4 w-4" />Request changes</Button>}
                    <Button variant="ghost" onClick={() => act.mutate({ path: "review", body: { decision: "reject", notes } })} disabled={act.isPending}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
                  </div>
                </CardContent>
              </Card>
            )}
            <div className="flex flex-wrap gap-2">
              {run.status === "failed" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "retry" })}>Retry from {run.stage}</Button>}
              {run.status === "live" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "optimize" })}>Run optimizer now</Button>}
              {run.status === "live" && notes.trim() && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "edit", body: { instruction: notes } })}>Propose edit from notes</Button>}
              {run.status === "needs_input" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "retry" })}>Retry after fixing</Button>}
              {run.status === "needs_input" && (run.validation as any)?.duplicateOf && (
                <Button size="sm" variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-400"
                  onClick={() => { if (confirm(`A campaign "${(run.validation as any).duplicateOf.name}" already exists in this account. Build a second one anyway (as a new name, PAUSED)?`)) act.mutate({ path: "retry", body: { allowDuplicate: true } }); }}>
                  Build as a new campaign anyway
                </Button>
              )}
              {["live", "rejected", "failed"].includes(run.status) && !["optimize", "edit"].includes(run.kind) && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "recreate", body: { notes } })}>Recreate (new paused build)</Button>}
              {["queued", "running", "awaiting_review", "failed"].includes(run.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: "cancel" })}>Cancel</Button>}
            </div>
            {run.error && <div className="rounded bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"><FriendlyError text={run.error} plain={run.errorPlain} /></div>}
            {run.drift && (
              <div className="rounded border border-amber-300 bg-amber-50 p-2 text-xs">
                <b>Changed directly in the ad platform</b> ({new Date(run.driftAt).toLocaleString()}):
                <ul className="list-disc pl-4">{(run.drift.changes ?? []).slice(0, 15).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul>
              </div>
            )}
            {run.validation?.verification?.checked && (
              <div className={`text-xs ${run.validation.verification.complete === false ? "text-red-700" : "text-muted-foreground"}`}>
                After building, we checked the ad account: {run.validation.verification.campaignFound ? <>the campaign is there{run.validation.verification.status ? <> ({String(run.validation.verification.status).toLowerCase()})</> : null}</> : <b>the campaign was not found</b>}.
                {run.validation.verification.found && <> It has {Object.entries(run.validation.verification.found).map(([k, n]) => `${n} ${String(k).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`).join(", ")}.</>}
                {run.validation.verification.gaps?.length > 0 && <> <b>Something is missing:</b> {run.validation.verification.gaps.map((g: string) => g.replace(/expected (\d+), found (\d+)/, "planned $1, found $2")).join("; ")}. Rebuild, or add them in the ad account.</>}
              </div>
            )}

            <Tabs defaultValue="spec">
              <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
                <TabsTrigger value="spec">{["optimize", "edit"].includes(run.kind) ? "Proposal" : "Campaign spec"}</TabsTrigger>
                <TabsTrigger value="entities">Created IDs</TabsTrigger>
                <TabsTrigger value="strategy">Strategy</TabsTrigger>
                <TabsTrigger value="research">Research</TabsTrigger>
                <TabsTrigger value="brief">Brief</TabsTrigger>
                <TabsTrigger value="log">Audit log ({data.events.length})</TabsTrigger>
              </TabsList>
              <TabsContent value="spec"><Json value={run.spec} /></TabsContent>
              <TabsContent value="entities"><Json value={run.createdEntities} /></TabsContent>
              <TabsContent value="strategy"><Json value={run.strategy} /></TabsContent>
              <TabsContent value="research"><Json value={run.research} /></TabsContent>
              <TabsContent value="brief"><Json value={run.brief} /></TabsContent>
              <TabsContent value="log">
                <div className="space-y-1">
                  {data.events.map((e: any) => (
                    <details key={e.id} className={`rounded border p-2 text-xs ${e.type === "error" ? "border-red-300 bg-red-50" : ""}`}>
                      <summary className="cursor-pointer"><span className="text-muted-foreground">{new Date(e.createdAt).toLocaleTimeString()} · {e.stage} · {e.type}</span> — {e.plain ? <FriendlyError text={e.message} plain={e.plain} compact /> : e.message}</summary>
                      {e.plain && <div className="my-1"><FriendlyError text={e.message} plain={e.plain} /></div>}
                      {e.data && <Json value={e.data} />}
                    </details>
                  ))}
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

// ───────────── Playbooks (trainer) ─────────────

function Playbooks() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [key, setKey] = useState<string | null>(null);
  const { data } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });
  const { data: detail } = useQuery<any>({ queryKey: ["playbook", key], queryFn: () => api(`/playbooks/${key}`), enabled: !!key });
  const [rules, setRules] = useState("");
  const [json, setJson] = useState("");
  const [loadedFor, setLoadedFor] = useState<number | null>(null);

  if (detail?.playbook && loadedFor !== detail.playbook.id) {
    setLoadedFor(detail.playbook.id);
    setRules((detail.playbook.definition.rules ?? []).join("\n"));
    setJson(JSON.stringify(detail.playbook.definition, null, 2));
  }

  const save = useMutation({
    mutationFn: () => {
      const def = JSON.parse(json);
      def.rules = rules.split("\n").map((r: string) => r.trim()).filter(Boolean);
      return api(`/playbooks/${key}`, { method: "PUT", body: JSON.stringify({ definition: def }) });
    },
    onSuccess: () => { toast({ title: "Playbook saved as a new version", description: "Applies to runs started from now on." }); qc.invalidateQueries({ queryKey: ["playbooks"] }); qc.invalidateQueries({ queryKey: ["playbook", key] }); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const reset = useMutation({
    mutationFn: () => api(`/playbooks/${key}`, { method: "DELETE" }),
    onSuccess: () => { toast({ title: "Reset to system default" }); setLoadedFor(null); qc.invalidateQueries({ queryKey: ["playbooks"] }); qc.invalidateQueries({ queryKey: ["playbook", key] }); },
  });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle className="text-base">Playbooks</CardTitle><CardDescription>Your process per campaign type. Agents must follow it.</CardDescription></CardHeader>
        <CardContent className="space-y-1">
          {(data?.playbooks ?? []).map((p) => (
            <button key={p.key} onClick={() => setKey(p.key)} className={`w-full rounded border p-2 text-left text-sm ${key === p.key ? "border-primary bg-muted" : ""}`}>
              <div className="flex items-center justify-between"><b>{p.name}</b><span className="text-xs">v{p.version}{p.customized ? " · custom" : ""}</span></div>
              <div className="text-xs text-muted-foreground">{p.description}</div>
            </button>
          ))}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        {!key ? <CardContent className="p-6 text-sm text-muted-foreground">Select a playbook to edit its rules and steps.</CardContent> : (
          <>
            <CardHeader>
              <CardTitle className="text-base">{detail?.playbook?.name}</CardTitle>
              <CardDescription>Saving creates a new version. Runs already started keep the version they started with.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <div className="mb-1 text-sm font-medium">Trainer rules (one per line) — injected into every agent</div>
                <Textarea className="min-h-[200px] text-sm" value={rules} onChange={(e) => setRules(e.target.value)} />
              </div>
              <details>
                <summary className="cursor-pointer text-sm font-medium">Advanced: full definition (validation limits, build steps, go-live steps)</summary>
                <Textarea className="mt-2 min-h-[400px] font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />
              </details>
              <div className="flex gap-2">
                <Button onClick={() => save.mutate()} disabled={save.isPending}>Save new version</Button>
                <Button variant="outline" onClick={() => reset.mutate()}>Reset to default</Button>
              </div>
            </CardContent>
          </>
        )}
      </Card>
    </div>
  );
}

// ───────────── AI keys ─────────────

function AiKeys() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState({ provider: "anthropic", label: "", key: "", priority: "100" });
  const { data } = useQuery<any>({ queryKey: ["llm-keys"], queryFn: () => api("/llm-keys"), refetchInterval: 10000 });
  const add = useMutation({
    mutationFn: () => api("/llm-keys", { method: "POST", body: JSON.stringify({ ...form, priority: Number(form.priority) }) }),
    onSuccess: () => { setForm({ ...form, label: "", key: "" }); toast({ title: "Key added" }); qc.invalidateQueries({ queryKey: ["llm-keys"] }); },
    onError: (e: Error) => toast({ title: "Not added", description: e.message, variant: "destructive" }),
  });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: number; body: object }) => api(`/llm-keys/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["llm-keys"] }),
  });
  const del = useMutation({
    mutationFn: (id: number) => api(`/llm-keys/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["llm-keys"] }),
  });

  return (
    <div className="space-y-4">
    <div className="grid gap-3 rounded-lg border bg-muted/50 p-3 text-sm md:grid-cols-3">
      <div><div className="font-medium">Panel chat (Ads Assistant)</div><p className="text-muted-foreground">Runs on <b>Claude Code</b>. Order for each person: (1) their own Claude plan (My Claude, in the chat), (2) <b>Claude keys added here</b>, shared by your team, used one after another if one runs out, (3) Gemini keys as backup.</p></div>
      <div><div className="font-medium">Campaign Factory (AI work)</div><p className="text-muted-foreground">Runs on your <b>Claude subscription</b> through the connector: open Claude and say "Process factory tasks" when the Factory says it is waiting.</p></div>
      <div><div className="font-medium">Free Gemini key (2 min)</div><p className="text-muted-foreground">Open <a className="underline" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">aistudio.google.com → Get API key</a> → Create API key → copy → paste here with provider "Google Gemini". Free tier: Google may use the chats to improve its products, so avoid personal data of customers in chat.</p></div>
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle className="text-base">Add AI key</CardTitle><CardDescription>Optional. With no key, the agents run on your Claude subscription through the Digital Rubix connector (runs show "awaiting brain" until Claude picks them up). Keys are encrypted; when one hits a limit the next is used.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Select value={form.provider} onValueChange={(v) => setForm({ ...form, provider: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="gemini">Google Gemini — chat backup (free tier)</SelectItem><SelectItem value="anthropic">Anthropic (Claude) — team chat via Claude Code</SelectItem><SelectItem value="openai">OpenAI — engine only</SelectItem></SelectContent>
          </Select>
          <Input placeholder="Label (e.g. Main account)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <Input type="password" placeholder="API key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} autoComplete="off" />
          <Input type="number" placeholder="Priority (lower = used first)" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
          <Button className="w-full" onClick={() => add.mutate()} disabled={!form.key || add.isPending}>Add key</Button>
          <p className="text-xs text-muted-foreground">Server env keys: Gemini {data?.envKeys?.gemini ?? 0}, Anthropic {data?.envKeys?.anthropic ?? 0}, OpenAI {data?.envKeys?.openai ?? 0}</p>
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader><CardTitle className="text-base">Key pool</CardTitle></CardHeader>
        <CardContent>
          <Table>
            <TableHeader><TableRow><TableHead>Label</TableHead><TableHead>Provider</TableHead><TableHead>Priority</TableHead><TableHead>Requests</TableHead><TableHead>Status</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(data?.keys ?? []).map((k: any) => {
                const cooling = k.cooldownUntil && new Date(k.cooldownUntil) > new Date();
                return (
                  <TableRow key={k.id}>
                    <TableCell>{k.label}{k.shared && <Badge variant="secondary" className="ml-1">shared</Badge>}</TableCell>
                    <TableCell>{k.provider}</TableCell>
                    <TableCell>{k.priority}</TableCell>
                    <TableCell>{k.requestsTotal}</TableCell>
                    <TableCell className="text-xs">
                      {!k.isActive ? "disabled" : cooling ? <span className="text-amber-700" title={k.lastError ?? ""}>cooling down until {new Date(k.cooldownUntil).toLocaleTimeString()}</span> : <span className="text-emerald-700">ready</span>}
                    </TableCell>
                    <TableCell className="space-x-1 text-right">
                      {cooling && <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: k.id, body: { clearCooldown: true } })}>Clear</Button>}
                      <Button size="sm" variant="ghost" onClick={() => patch.mutate({ id: k.id, body: { isActive: !k.isActive } })}>{k.isActive ? "Disable" : "Enable"}</Button>
                      <Button size="sm" variant="ghost" onClick={() => del.mutate(k.id)}>Delete</Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
    </div>
  );
}

// ───────────── Create & change: Chat · Form · Upload ─────────────

function CreateAndChange({ onOpen }: { onOpen: (id: string) => void }) {
  return (
    <Tabs defaultValue="chat">
      <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
        <TabsTrigger value="chat"><MessageSquare className="mr-1 h-4 w-4" />Chat</TabsTrigger>
        <TabsTrigger value="form"><FileText className="mr-1 h-4 w-4" />Form</TabsTrigger>
        <TabsTrigger value="upload"><Upload className="mr-1 h-4 w-4" />CSV / Excel upload</TabsTrigger>
      </TabsList>
      <TabsContent value="chat"><AssistantPointer /></TabsContent>
      <TabsContent value="form"><BriefForm /></TabsContent>
      <TabsContent value="upload"><NewBatch /></TabsContent>
    </Tabs>
  );
}

function AssistantPointer() {
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="font-medium">Chat with Claude</div>
          <p className="text-sm text-muted-foreground">Describe what you want in plain words (Hinglish is fine) in the Claude app with the Digital Rubix connector, on your Claude subscription. It checks your accounts, suggests the plan and sends the campaigns here. The Ads Assistant page has the 2-minute setup, image uploads and ready-made prompts.</p>
        </div>
        <Link href="/chat"><Button><MessageSquare className="mr-1 h-4 w-4" />Open Ads Assistant</Button></Link>
      </CardContent>
    </Card>
  );
}

// Older one-shot intake (kept for reference; the Ads Assistant replaces it in the UI).
function ChatIntake({ onOpen }: { onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [messages, setMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([]);
  const [input, setInput] = useState("");
  const [draft, setDraft] = useState<any>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages, draft]);

  const send = useMutation({
    mutationFn: (msgs: typeof messages) => api("/chat", { method: "POST", body: JSON.stringify({ messages: msgs }) }),
    onSuccess: (r: any) => {
      setMessages((m) => [...m, { role: "assistant", content: [r.reply, ...(r.questions ?? []).map((q: string) => `• ${q}`)].join("\n") }]);
      setDraft(r);
    },
    onError: (e: Error) => toast({ title: "Chat failed", description: e.message, variant: "destructive" }),
  });
  const submit = useMutation({
    mutationFn: () => api("/operations", { method: "POST", body: JSON.stringify({ name: `Chat ${new Date().toLocaleString()}`, operations: draft.operations }) }),
    onSuccess: (r: any) => {
      const ok = r.results.filter((x: any) => x.ok);
      toast({ title: `${ok.length} operation(s) started`, description: ok.length < r.results.length ? `${r.results.length - ok.length} need fixing` : "Track them in Runs" });
      setMessages((m) => [...m, { role: "assistant", content: `Started ${ok.length} operation(s).${ok.length < r.results.length ? " Some failed: " + r.results.filter((x: any) => !x.ok).map((x: any) => x.errors?.join("; ")).join(" | ") : ""}` }]);
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
      const first = ok.find((x: any) => x.runId);
      if (first && ok.length === 1) onOpen(first.runId);
    },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });

  const go = () => {
    if (!input.trim()) return;
    const msgs = [...messages, { role: "user" as const, content: input.trim() }];
    setMessages(msgs); setInput(""); setDraft(null); send.mutate(msgs);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Tell the agents what you need</CardTitle>
        <CardDescription>e.g. "Google Search + Demand Gen for Acme Baner 3BHK, ₹2000/day each, Pune, RERA P52100012345" · "Raise budget of the Baner campaign by 20%" · "Import my Meta campaigns from act_123". Nothing runs until you press Start.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="max-h-[420px] space-y-2 overflow-y-auto rounded border p-3">
          {messages.length === 0 && <p className="text-sm text-muted-foreground">No messages yet.</p>}
          {messages.map((m, i) => (
            <div key={i} className={`whitespace-pre-wrap rounded p-2 text-sm ${m.role === "user" ? "ml-12 bg-primary/10" : "mr-12 bg-muted"}`}>{m.content}</div>
          ))}
          {send.isPending && <div className="mr-12 rounded bg-muted p-2 text-sm text-muted-foreground">Thinking…</div>}
          {draft?.operations?.length > 0 && (
            <div className="rounded border border-primary/40 p-2 text-sm">
              <b>Draft ({draft.operations.length} operation{draft.operations.length > 1 ? "s" : ""})</b>
              <ul className="mt-1 space-y-1">
                {draft.operations.map((o: any, i: number) => {
                  const issues = draft.briefIssues?.find((b: any) => b.index === i)?.errors;
                  return (
                    <li key={i} className="rounded bg-muted/50 p-1">
                      <code>{o.type}</code>{" "}
                      {o.type === "create" && <>{o.brief.campaignType} — {o.brief.businessName} · {o.brief.product} · {o.brief.dailyBudget} {o.brief.currency ?? ""}/day · {(o.brief.locations ?? []).join(", ")}</>}
                      {o.type === "edit" && <>{o.instruction}</>}
                      {o.type === "import" && <>{o.platform} {o.adAccountId ?? ""}</>}
                      {issues && <div className="text-xs text-red-600">Missing/invalid: {issues.join("; ")}</div>}
                      <details className="text-xs"><summary className="cursor-pointer">details</summary><Json value={o} /></details>
                    </li>
                  );
                })}
              </ul>
              <Button size="sm" className="mt-2" onClick={() => submit.mutate()} disabled={submit.isPending}>
                <Rocket className="mr-1 h-4 w-4" />Start {draft.operations.length}
              </Button>
            </div>
          )}
          <div ref={endRef} />
        </div>
        <div className="flex gap-2">
          <Textarea className="min-h-[60px]" placeholder="Type your request…" value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }} />
          <Button onClick={go} disabled={send.isPending || !input.trim()}><Send className="h-4 w-4" /></Button>
        </div>
      </CardContent>
    </Card>
  );
}

const FIELD_LABELS: Record<string, string> = {
  adAccountId: "Ad account ID (Google customer ID or Meta act_…)", businessName: "Business / brand name", product: "Product or project",
  landingPageUrl: "Landing page URL", dailyBudget: "Daily budget (account currency)", locations: "Locations (comma separated)",
  imageUrls: "Landscape / main image URLs (comma separated)", squareImageUrls: "Square image URLs (comma separated)", logoUrl: "Square logo URL",
  metaPageId: "Facebook Page ID", leadFormId: "Lead form ID", pixelId: "Pixel ID", merchantCenterId: "Merchant Center ID",
  reraQrOnImages: "RERA QR code on images? (yes/no)",
  monthlyBudget: "Monthly budget cap (optional; checked before go-live)", currency: "Currency (leave empty: taken from the ad account)",
  appId: "App ID", appStore: "App store (GOOGLE_APP_STORE / APPLE_APP_STORE)", youtubeVideoUrl: "YouTube video URL",
};
const OPTIONAL_FIELDS = ["monthlyBudget", "currency", "vertical", "reraNumber", "reraWebsite", "reraQrOnImages", "audience", "usps", "offers", "phone", "competitors", "startDate", "endDate", "notes"];
const LIST_FIELDS = new Set(["locations", "imageUrls", "squareImageUrls", "usps", "competitors", "videoUrls"]);

function BriefForm() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: pb } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });
  const [type, setType] = useState("google_search");
  const [values, setValues] = useState<Record<string, string>>({});
  const playbook = pb?.playbooks.find((p) => p.key === type);
  const required = playbook?.requiredBriefFields ?? [];
  const fields = [...required, ...OPTIONAL_FIELDS.filter((f) => !required.includes(f))];

  const submit = useMutation({
    mutationFn: () => {
      const brief: Record<string, unknown> = { campaignType: type };
      for (const [k, v] of Object.entries(values)) {
        if (!v.trim()) continue;
        brief[k] = LIST_FIELDS.has(k) ? v.split(",").map((x) => x.trim()).filter(Boolean) : NUMBER_FIELDS.has(k) ? Number(v) : v.trim();
      }
      return api("/operations", { method: "POST", body: JSON.stringify({ name: `Form ${new Date().toLocaleString()}`, operations: [{ type: "create", brief }] }) });
    },
    onSuccess: (r: any) => {
      if (r.results[0]?.ok) { toast({ title: "Campaign started", description: "It will appear in the review queue once built (paused)." }); qc.invalidateQueries({ queryKey: ["agentic-runs"] }); }
      else toast({ title: "Fix the form", description: r.results[0]?.errors?.join("; "), variant: "destructive" });
    },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">New campaign</CardTitle><CardDescription>Fields marked * are required by the {playbook?.name ?? ""} playbook.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <Select value={type} onValueChange={setType}>
          <SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
          <SelectContent>{(pb?.playbooks ?? []).map((p) => <SelectItem key={p.key} value={p.key}>{p.name}{p.status === "beta" ? " (beta)" : ""}</SelectItem>)}</SelectContent>
        </Select>
        <div className="grid gap-2 md:grid-cols-2">
          {fields.map((f) => (
            <label key={f} className="text-sm">
              <span className="text-muted-foreground">{FIELD_LABELS[f] ?? f}{required.includes(f) ? " *" : ""}</span>
              {f === "notes" ? (
                <Textarea value={values[f] ?? ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
              ) : (
                <Input value={values[f] ?? ""} onChange={(e) => setValues({ ...values, [f]: e.target.value })} />
              )}
            </label>
          ))}
        </div>
        <Button onClick={() => submit.mutate()} disabled={submit.isPending}><Rocket className="mr-1 h-4 w-4" />Start campaign</Button>
      </CardContent>
    </Card>
  );
}

// ───────────── Campaigns (live + imported) ─────────────

function Campaigns({ onOpen }: { onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [importAcct, setImportAcct] = useState({ platform: "google_ads", adAccountId: "" });
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const { data } = useQuery<{ runs: any[] }>({ queryKey: ["agentic-campaigns"], queryFn: () => api("/runs?status=live&limit=1000"), refetchInterval: 60000 });
  const runs = (data?.runs ?? []).filter((r) => r.kind !== "optimize" && r.kind !== "edit");

  const doImport = useMutation({
    mutationFn: () => api("/import", { method: "POST", body: JSON.stringify(importAcct) }),
    onSuccess: (r: any) => { toast({ title: `Imported ${r.imported} campaign(s)` }); qc.invalidateQueries({ queryKey: ["agentic-campaigns"] }); },
    onError: (e: Error) => toast({ title: "Import failed", description: e.message, variant: "destructive" }),
  });
  const act = useMutation({
    mutationFn: ({ id, path, body }: { id: string; path: string; body?: object }) => api(`/runs/${id}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) }),
    onSuccess: (r: any) => { toast({ title: "Started — result goes to the review queue" }); setEditing(null); if (r?.runId) onOpen(r.runId); },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <div><CardTitle className="text-base">Live and imported campaigns</CardTitle>
          <CardDescription>Synced daily. Changes made directly in Google Ads or Meta are flagged here and never overwritten without approval.</CardDescription></div>
        <div className="flex items-center gap-2">
          <Select value={importAcct.platform} onValueChange={(v) => setImportAcct({ ...importAcct, platform: v })}>
            <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="google_ads">Google Ads</SelectItem><SelectItem value="meta_ads">Meta Ads</SelectItem></SelectContent>
          </Select>
          <Input className="w-48" placeholder="Account ID (optional for Google)" value={importAcct.adAccountId} onChange={(e) => setImportAcct({ ...importAcct, adAccountId: e.target.value })} />
          <Button size="sm" variant="outline" onClick={() => doImport.mutate()} disabled={doImport.isPending}>Import existing</Button>
        </div>
      </CardHeader>
      <CardContent>
        {runs.length === 0 ? <p className="text-sm text-muted-foreground">No live campaigns yet.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Campaign</TableHead><TableHead>Type</TableHead><TableHead>Source</TableHead><TableHead>Sync</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="cursor-pointer" onClick={() => onOpen(r.id)}>
                    <div className="font-medium">{r.campaignName ?? `${r.brief?.businessName} — ${r.brief?.product}`}</div>
                    {r.campaignName && <div className="max-w-md truncate text-xs text-muted-foreground">{r.brief?.businessName} — {r.brief?.product}</div>}
                    {editing && editing.id === r.id && (
                      <div className="mt-2 flex gap-2" onClick={(e) => e.stopPropagation()}>
                        <Input autoFocus placeholder="e.g. raise budget 20%, add negatives for rentals" value={editing.text} onChange={(e) => setEditing({ id: r.id, text: e.target.value })} />
                        <Button size="sm" onClick={() => act.mutate({ id: r.id, path: "edit", body: { instruction: editing.text } })} disabled={!editing.text.trim()}>Propose</Button>
                      </div>
                    )}
                  </TableCell>
                  <TableCell><code className="text-xs">{r.campaignType}</code></TableCell>
                  <TableCell className="text-xs">{r.kind === "import" ? "imported" : "built by engine"}</TableCell>
                  <TableCell className="text-xs">{r.driftAt ? <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="h-3 w-3" />changed in ad panel</span> : "in sync"}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ id: r.id, text: "" })}>Edit</Button>
                    <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: r.id, path: "optimize" })}>Optimize</Button>
                    <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: r.id, path: "recreate" })}>Rebuild</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────── Knowledge datasets (weekly approval) ─────────────

function Knowledge() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [tab, setTab] = useState("proposed");
  const [form, setForm] = useState({ dataset: "copy_patterns", scope: "all", title: "", content: "" });
  const { data } = useQuery<any>({ queryKey: ["knowledge", tab], queryFn: () => api(`/knowledge?status=${tab}`) });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: number; decision: string }) => api(`/knowledge/${id}/decide`, { method: "POST", body: JSON.stringify({ decision }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["knowledge"] }),
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const add = useMutation({
    mutationFn: () => api("/knowledge", { method: "POST", body: JSON.stringify(form) }),
    onSuccess: () => { toast({ title: "Added and approved" }); setForm({ ...form, title: "", content: "" }); qc.invalidateQueries({ queryKey: ["knowledge"] }); },
    onError: (e: Error) => toast({ title: "Not added", description: e.message, variant: "destructive" }),
  });
  const datasets: any[] = data?.datasets ?? [];
  const items: any[] = data?.items ?? [];

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div><CardTitle className="text-base">Datasets the agents use</CardTitle>
            <CardDescription>The learner proposes new items every week from your results and review notes. Only approved items reach the agents.</CardDescription></div>
          <Select value={tab} onValueChange={setTab}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>{["proposed", "approved", "rejected", "retired"].map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
          </Select>
        </CardHeader>
        <CardContent className="space-y-2">
          {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing {tab}.</p>}
          {items.map((k) => (
            <div key={k.id} className="rounded border p-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <div><Badge variant="secondary">{k.dataset}</Badge> <Badge variant="outline">{k.scope}</Badge> <b>{k.title}</b></div>
                <div className="space-x-1">
                  {k.status !== "approved" && <Button size="sm" onClick={() => decide.mutate({ id: k.id, decision: "approved" })}>Approve</Button>}
                  {k.status === "proposed" && <Button size="sm" variant="outline" onClick={() => decide.mutate({ id: k.id, decision: "rejected" })}>Reject</Button>}
                  {k.status === "approved" && <Button size="sm" variant="ghost" onClick={() => decide.mutate({ id: k.id, decision: "retired" })}>Retire</Button>}
                </div>
              </div>
              <p className="mt-1 whitespace-pre-wrap">{k.content}</p>
              <p className="mt-1 text-xs text-muted-foreground">Source: {k.source}{k.proposedFor ? ` · week ${k.proposedFor}` : ""}{k.evidence ? ` · evidence: ${typeof k.evidence === "string" ? k.evidence : JSON.stringify(k.evidence)}` : ""}</p>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Add knowledge (trainer)</CardTitle><CardDescription>Added by you = approved immediately.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Select value={form.dataset} onValueChange={(v) => setForm({ ...form, dataset: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>{datasets.map((d) => <SelectItem key={d.key} value={d.key}>{d.name}</SelectItem>)}</SelectContent>
          </Select>
          <Input placeholder="Scope: all · google_ads · meta_ads · vertical:real_estate" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} />
          <Input placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <Textarea className="min-h-[120px]" placeholder="The rule, pattern or fact" value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          <Button className="w-full" onClick={() => add.mutate()} disabled={!form.title || !form.content || add.isPending}>Add</Button>
          <div className="pt-2 text-xs text-muted-foreground">{datasets.map((d) => <div key={d.key}><b>{d.name}</b>: {d.purpose}</div>)}</div>
        </CardContent>
      </Card>
    </div>
  );
}

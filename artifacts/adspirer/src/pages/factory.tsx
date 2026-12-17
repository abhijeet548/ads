import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Bot, CheckCircle2, XCircle, RotateCcw, Upload, KeyRound, BookOpen, Rocket, ListChecks, Factory } from "lucide-react";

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
  sourceCampaignId: string | null; createdAt: string; updatedAt: string;
}
interface Playbook {
  key: string; id: number; version: number; name: string; platform: string; campaignType: string;
  status: "stable" | "beta"; description: string; customized: boolean; requiredBriefFields: string[];
}

const STATUS_COLOR: Record<string, string> = {
  queued: "bg-slate-100 text-slate-700", running: "bg-blue-100 text-blue-700",
  awaiting_review: "bg-amber-100 text-amber-800", approved: "bg-indigo-100 text-indigo-700",
  live: "bg-emerald-100 text-emerald-700", applied: "bg-emerald-100 text-emerald-700",
  rejected: "bg-zinc-200 text-zinc-700", failed: "bg-red-100 text-red-700", cancelled: "bg-zinc-100 text-zinc-500",
};

function StatusBadge({ status }: { status: string }) {
  return <span className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${STATUS_COLOR[status] ?? "bg-slate-100"}`}>{status.replace("_", " ")}</span>;
}

// ───────────── CSV ─────────────

const ARRAY_FIELDS = new Set(["locations", "usps", "imageUrls", "videoUrls"]);
const NUMBER_FIELDS = new Set(["dailyBudget"]);

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  const [header, ...data] = rows;
  if (!header) return [];
  return data.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? "").trim()])));
}

function csvRowToBrief(r: Record<string, string>) {
  const b: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (!v) continue;
    if (ARRAY_FIELDS.has(k)) b[k] = v.split("|").map((s) => s.trim()).filter(Boolean);
    else if (NUMBER_FIELDS.has(k)) b[k] = Number(v);
    else b[k] = v;
  }
  return b;
}

const CSV_TEMPLATE = `campaignType,adAccountId,businessName,product,landingPageUrl,dailyBudget,currency,locations,audience,usps,offers,phone,imageUrls,metaPageId,leadFormId,pixelId,notes
google_search,1234567890,Acme Realty,3BHK apartments in Pune,https://acme.example/pune,2000,INR,Pune|Pimpri-Chinchwad,Families upgrading homes,RERA approved|Near metro,Zero brokerage,+919800000000,,,,,
meta_leads,act_1234567890,Acme Realty,3BHK apartments in Pune,https://acme.example/pune,1500,INR,India,Families 28-50,RERA approved,Site visit offer,,https://acme.example/img1.jpg,123456789,987654321,,`;

// ───────────── Page ─────────────

export default function FactoryPage() {
  const [openRun, setOpenRun] = useState<string | null>(null);
  const { data: stats } = useQuery({ queryKey: ["agentic-stats"], queryFn: () => api("/stats"), refetchInterval: 5000 });

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2"><Factory className="h-6 w-6" /> Campaign Factory</h1>
          <p className="text-sm text-muted-foreground">
            Agents plan, write and build campaigns PAUSED, following your playbooks. Nothing goes live without your review.
          </p>
        </div>
        <div className="flex gap-2 text-sm">
          {["running", "queued", "awaiting_review", "live", "failed"].map((s) => (
            <div key={s} className="rounded border px-3 py-1"><StatusBadge status={s} /> <b>{stats?.runs?.[s] ?? 0}</b></div>
          ))}
          <div className="rounded border px-3 py-1">AI cost <b>${(stats?.llmCostUsd ?? 0).toFixed(2)}</b></div>
        </div>
      </div>

      <Tabs defaultValue="new">
        <TabsList>
          <TabsTrigger value="new"><Rocket className="mr-1 h-4 w-4" />New batch</TabsTrigger>
          <TabsTrigger value="review"><ListChecks className="mr-1 h-4 w-4" />Review queue {stats?.runs?.awaiting_review ? `(${stats.runs.awaiting_review})` : ""}</TabsTrigger>
          <TabsTrigger value="runs"><Bot className="mr-1 h-4 w-4" />Runs</TabsTrigger>
          <TabsTrigger value="playbooks"><BookOpen className="mr-1 h-4 w-4" />Playbooks</TabsTrigger>
          <TabsTrigger value="keys"><KeyRound className="mr-1 h-4 w-4" />AI keys</TabsTrigger>
        </TabsList>
        <TabsContent value="new"><NewBatch /></TabsContent>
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

function NewBatch() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [raw, setRaw] = useState("");
  const [result, setResult] = useState<any>(null);
  const { data: pb } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });

  const briefs = useMemo(() => {
    const t = raw.trim();
    if (!t) return [];
    try {
      if (t.startsWith("[") || t.startsWith("{")) {
        const j = JSON.parse(t);
        return Array.isArray(j) ? j : [j];
      }
      return parseCsv(t).map(csvRowToBrief);
    } catch { return []; }
  }, [raw]);

  const submit = useMutation({
    mutationFn: () => api("/batches", { method: "POST", body: JSON.stringify({ name, briefs }) }),
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
      toast({ title: `Batch started: ${r.accepted} campaign(s)`, description: r.rejected.length ? `${r.rejected.length} brief(s) rejected — see below` : undefined });
    },
    onError: (e: Error) => toast({ title: "Batch rejected", description: e.message, variant: "destructive" }),
  });

  const onFile = async (f: File | undefined) => { if (f) setRaw(await f.text()); };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Submit briefs</CardTitle>
          <CardDescription>Paste CSV (one campaign per row) or JSON. Use <code>|</code> to separate list values in CSV (locations, usps, imageUrls). 1 to 5,000 campaigns per batch.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Input placeholder="Batch name (e.g. Pune projects — Jan)" value={name} onChange={(e) => setName(e.target.value)} />
          <Textarea className="min-h-[260px] font-mono text-xs" value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="Paste CSV or JSON here…" />
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1 rounded border px-3 py-1.5 text-sm">
              <Upload className="h-4 w-4" /> Upload CSV
              <input type="file" accept=".csv,.json,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
            <Button variant="outline" size="sm" onClick={() => setRaw(CSV_TEMPLATE)}>Load example</Button>
            <span className="text-sm text-muted-foreground">{briefs.length} brief(s) detected</span>
            <Button className="ml-auto" disabled={!briefs.length || submit.isPending} onClick={() => submit.mutate()}>
              <Rocket className="mr-1 h-4 w-4" /> {submit.isPending ? "Submitting…" : `Start ${briefs.length || ""} campaign(s)`}
            </Button>
          </div>
          {result?.rejected?.length > 0 && (
            <div className="rounded border border-red-200 bg-red-50 p-3 text-sm">
              <b>Rejected rows</b>
              <ul className="mt-1 list-disc pl-5">
                {result.rejected.slice(0, 50).map((r: any) => <li key={r.index}>Row {r.index + 1}: {r.errors.join("; ")}</li>)}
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
  const { toast } = useToast();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<string>(status ?? "all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const q = filter === "all" ? "" : `?status=${filter}`;
  const { data, isLoading } = useQuery<{ runs: Run[] }>({
    queryKey: ["agentic-runs", filter], queryFn: () => api(`/runs${q}`), refetchInterval: 4000,
  });
  const runs = data?.runs ?? [];

  const bulk = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      api("/runs/bulk-review", { method: "POST", body: JSON.stringify({ runIds: [...selected], decision }) }),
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
        <CardTitle className="text-base">{status === "awaiting_review" ? "Built PAUSED — waiting for your review" : "All runs"}</CardTitle>
        <div className="flex items-center gap-2">
          {selectable && selected.size > 0 && (
            <>
              <Button size="sm" onClick={() => bulk.mutate("approve")} disabled={bulk.isPending}><CheckCircle2 className="mr-1 h-4 w-4" />Approve & go live ({selected.size})</Button>
              <Button size="sm" variant="outline" onClick={() => bulk.mutate("reject")} disabled={bulk.isPending}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
            </>
          )}
          {!status && (
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
              <SelectContent>
                {["all", "queued", "running", "awaiting_review", "approved", "live", "applied", "failed", "rejected", "cancelled"].map((s) =>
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
          <Table>
            <TableHeader>
              <TableRow>
                {selectable && <TableHead className="w-8"><Checkbox checked={selected.size === runs.length} onCheckedChange={(c) => setSelected(c ? new Set(runs.map((r) => r.id)) : new Set())} /></TableHead>}
                <TableHead>Campaign</TableHead><TableHead>Type</TableHead><TableHead>Kind</TableHead>
                <TableHead>Status</TableHead><TableHead>Stage</TableHead><TableHead>Updated</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => onOpen(r.id)}>
                  {selectable && <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} /></TableCell>}
                  <TableCell>
                    <div className="font-medium">{r.brief?.businessName} — {r.brief?.product}</div>
                    {r.error && <div className="max-w-md truncate text-xs text-red-600">{r.error}</div>}
                  </TableCell>
                  <TableCell><code className="text-xs">{r.campaignType}</code></TableCell>
                  <TableCell className="text-xs">{r.kind}</TableCell>
                  <TableCell><StatusBadge status={r.status} /></TableCell>
                  <TableCell className="text-xs">{r.stage}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{new Date(r.updatedAt).toLocaleString()}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

// ───────────── Run detail ─────────────

function Json({ value }: { value: unknown }) {
  return <pre className="max-h-96 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(value, null, 2)}</pre>;
}

function RunSheet({ runId, onClose, onOpen }: { runId: string | null; onClose: () => void; onOpen: (id: string) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  const { data } = useQuery<any>({
    queryKey: ["agentic-run", runId], queryFn: () => api(`/runs/${runId}`), enabled: !!runId, refetchInterval: 4000,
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
          <SheetTitle>{run ? `${run.brief?.businessName} — ${run.brief?.product}` : "Loading…"}</SheetTitle>
          <SheetDescription>{run && <><StatusBadge status={run.status} /> · {run.campaignType} · {run.kind} · stage {run.stage}</>}</SheetDescription>
        </SheetHeader>
        {run && (
          <div className="mt-4 space-y-4">
            {run.status === "awaiting_review" && (
              <Card className="border-amber-300">
                <CardHeader><CardTitle className="text-base">{run.kind === "optimize" ? "Approve these optimizations?" : "Review the PAUSED build"}</CardTitle>
                  <CardDescription>{run.kind === "optimize" ? "Changes are applied only after approval." : "Approve to enable it in the ad account. Request changes to have the agents rebuild with your notes."}</CardDescription></CardHeader>
                <CardContent className="space-y-2">
                  {run.validation?.warnings?.length > 0 && (
                    <div className="rounded bg-amber-50 p-2 text-xs"><b>Flags for reviewer:</b><ul className="list-disc pl-4">{run.validation.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul></div>
                  )}
                  <Textarea placeholder="Notes (required for 'Request changes')" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <div className="flex gap-2">
                    <Button onClick={() => act.mutate({ path: "review", body: { decision: "approve", notes } })} disabled={act.isPending}><CheckCircle2 className="mr-1 h-4 w-4" />Approve & go live</Button>
                    {run.kind !== "optimize" && <Button variant="outline" onClick={() => act.mutate({ path: "review", body: { decision: "revise", notes } })} disabled={act.isPending || !notes.trim()}><RotateCcw className="mr-1 h-4 w-4" />Request changes</Button>}
                    <Button variant="ghost" onClick={() => act.mutate({ path: "review", body: { decision: "reject", notes } })} disabled={act.isPending}><XCircle className="mr-1 h-4 w-4" />Reject</Button>
                  </div>
                </CardContent>
              </Card>
            )}
            <div className="flex flex-wrap gap-2">
              {run.status === "failed" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "retry" })}>Retry from {run.stage}</Button>}
              {run.status === "live" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "optimize" })}>Run optimizer now</Button>}
              {["live", "rejected", "failed"].includes(run.status) && run.kind !== "optimize" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "recreate", body: { notes } })}>Recreate (new paused build)</Button>}
              {["queued", "running", "awaiting_review", "failed"].includes(run.status) && <Button size="sm" variant="ghost" onClick={() => act.mutate({ path: "cancel" })}>Cancel</Button>}
            </div>
            {run.error && <div className="rounded bg-red-50 p-2 text-sm text-red-700">{run.error}</div>}

            <Tabs defaultValue="spec">
              <TabsList>
                <TabsTrigger value="spec">{run.kind === "optimize" ? "Proposal" : "Campaign spec"}</TabsTrigger>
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
                      <summary className="cursor-pointer"><span className="text-muted-foreground">{new Date(e.createdAt).toLocaleTimeString()} · {e.stage} · {e.type}</span> — {e.message}</summary>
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
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle className="text-base">Add AI key</CardTitle><CardDescription>Keys are encrypted. When one hits a limit, agents switch to the next automatically.</CardDescription></CardHeader>
        <CardContent className="space-y-2">
          <Select value={form.provider} onValueChange={(v) => setForm({ ...form, provider: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="anthropic">Anthropic (Claude) — recommended</SelectItem><SelectItem value="openai">OpenAI</SelectItem></SelectContent>
          </Select>
          <Input placeholder="Label (e.g. Main account)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <Input type="password" placeholder="API key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} autoComplete="off" />
          <Input type="number" placeholder="Priority (lower = used first)" value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} />
          <Button className="w-full" onClick={() => add.mutate()} disabled={!form.key || add.isPending}>Add key</Button>
          <p className="text-xs text-muted-foreground">Server env keys: Anthropic {data?.envKeys?.anthropic ?? 0}, OpenAI {data?.envKeys?.openai ?? 0}</p>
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
  );
}

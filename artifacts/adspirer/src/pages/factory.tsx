import { askConfirm, askText } from "@/components/ask";
import { useMyAccess } from "@/components/my-access";
import { Pager, usePaged } from "@/components/pager";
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
import { Link, useSearch } from "wouter";
import { Bot, CheckCircle2, XCircle, RotateCcw, Upload, KeyRound, BookOpen, Rocket, ListChecks, Factory, MessageSquare, FileText, Library, Megaphone, Download, Settings2, Sparkles, Loader2, Gauge } from "lucide-react";
import { useSuspendedAccounts } from "@/components/factory-plain";
import { TeamSettings } from "@/components/team-settings";
import { BuildProgress, CHANGE, PLATFORM_NAME, CampaignRow, PlainProposal, PlainSpec, PlainTimeline, StatusPill, SummaryCards, accountLabel, campaignTitle, groupOf, plainStatus, typeName, useAccountMap, useCampaignFilters, type Group, type PlainAccount, type PlainRun } from "@/components/factory-plain";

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
  rejected: "bg-zinc-200 text-foreground/85 dark:bg-card", discarded: "bg-muted text-muted-foreground", failed: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300", cancelled: "bg-muted text-muted-foreground dark:bg-card",
};

const STATUS_LABEL: Record<string, [string, string]> = {
  queued: ["Waiting", "In line to start"], running: ["Working", "Agents are planning, writing or building"],
  needs_input: ["Needs info", "Something is missing (e.g. images): open it to see what"],
  awaiting_brain: ["Waiting for Claude", "An AI step is waiting for the claude.ai connector (or an API key)"],
  awaiting_review: ["Built PAUSED", "Ready: check it here, then turn it on yourself in the ad platform (the panel marks it Live by itself). Edits/optimisations: check and apply"], approved: ["Applying", "Approved: changes being applied"],
  live: ["Live", "Turned on in the ad account (or managed campaign); the optimiser looks after it"], applied: ["Applied", "Changes are in the ad account"],
  rejected: ["Rejected", "Not used"], discarded: ["Discarded", "Stopped before it was built; Restore brings it back"], failed: ["Failed", "Open it to see the error and retry"], cancelled: ["Cancelled", "Stopped"],
};

function StatusBadge({ status }: { status: string }) {
  const [label, help] = STATUS_LABEL[status] ?? [status.replace(/_/g, " "), ""];
  return <span title={help} className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${STATUS_COLOR[status] ?? "bg-muted"}`}>{label}</span>;
}

// ───────────── CSV ─────────────

const NUMBER_FIELDS = new Set(["dailyBudget", "monthlyBudget", "maxCpc"]); // the single-campaign form

// CSV / Excel rows are read and checked on the server (POST /api/agentic/sheet/check), same as the chat's bulk sheet.

const CSV_TEMPLATE = `operation,runId,instruction,campaignType,adAccountId,businessName,product,landingPageUrl,dailyBudget,currency,locations,vertical,reraNumber,reraWebsite,builderName,projectName,sublocation,propertyType,maxCpc,audience,usps,offers,phone,imageUrls,squareImageUrls,logoUrl,metaPageId,leadFormId,pixelId,notes,startingPrice,typology,amenities,nearbyPlaces,whatsappPhone,market,typologyPrices
create,,,google_search,1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,2000,INR,Pune,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Acme,Baner Heights,Baner,residential,63,Families upgrading to bigger flats,Near metro|Clubhouse,Zero brokerage,+919800000000,,,,,,,,₹1.2 Cr*,3 BHK Apartments,Clubhouse|Pool|Gym,Near metro|Near IT park,+919800000000,india,3 BHK 1850 sq.ft ₹1.2 Cr*|3 BHK 2100 sq.ft ₹1.4 Cr*|4 BHK 2600 sq.ft ₹1.9 Cr*
create,,,google_demandgen,1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,1500,INR,Pune,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Acme,Baner Heights,Baner,residential,,Young families,Near metro,,,https://acme.example/wide.jpg,https://acme.example/square.jpg,https://acme.example/logo.png,,,,,₹1.2 Cr*,3 BHK Apartments,Clubhouse|Pool|Gym,Near metro|Near IT park,+919800000000,india
create,,,meta_leads,act_1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,1500,INR,India,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Acme,Baner Heights,Baner,residential,,Families 28-50,Near metro,Site visit offer,,https://acme.example/square.jpg,,,123456789,987654321,,,₹1.2 Cr*,3 BHK Apartments,Clubhouse|Pool|Gym,Near metro|Near IT park,+919800000000,india
edit,PUT-RUN-ID-HERE,Raise daily budget by 20% and add 5 negative keywords for rentals,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
optimize,PUT-RUN-ID-HERE,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,`;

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
  const { platformsOr } = useMyAccess();
  const [openRun, setOpenRun] = useState<string | null>(null);
  // Deep link from search / notifications: /factory?run=<id> opens that campaign.
  const search = useSearch();
  useEffect(() => { const r = new URLSearchParams(search).get("run"); if (r) setOpenRun(r); }, [search]);
  const live = useLiveUpdates();
  const [tab, setTab] = useState(() => { const t = new URLSearchParams(window.location.search).get("tab"); return t && ["home", "new", "campaigns", "settings"].includes(t) ? t : "home"; });
  const [listGroup, setListGroup] = useState<Group | "all">("all");
  const { data: stats } = useQuery({ queryKey: ["agentic-stats"], queryFn: () => api("/stats"), refetchInterval: 60000 });
  const { data: runsData } = useQuery<{ runs: PlainRun[] }>({ queryKey: ["agentic-runs", "plain"], queryFn: () => api("/runs?limit=1000"),
    // Something building: refresh every 10 s so its progress bar moves; otherwise once a minute.
    refetchInterval: (q) => ((q.state.data as { runs: PlainRun[] } | undefined)?.runs.some((r) => r.progress && r.progress.percent < 100) ? 10000 : 60000) });
  const { data: pb } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });
  const { map: accounts } = useAccountMap();
  const runs = runsData?.runs ?? [];
  const playbooks = pb?.playbooks;
  const showList = (g: Group | "all") => { setListGroup(g); setTab("campaigns"); };
  const needsYou = runs.filter((r) => groupOf(r) === "needs_you").length;

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><Factory className="h-6 w-6" /> Campaigns</h1>
          <p className="text-sm text-muted-foreground">Tell it what you need. It builds the campaign PAUSED and checks it. You switch it on yourself in {platformsOr}.</p>
        </div>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><span className={`h-2 w-2 rounded-full ${live ? "bg-emerald-500" : "bg-amber-400"}`} />{live ? "Updates live" : "Reconnecting…"}</span>
      </div>

      <AiWorkBanner />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
          <TabsTrigger value="home"><ListChecks className="mr-1 h-4 w-4" />Home{needsYou > 0 && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-white">{needsYou}</span>}</TabsTrigger>
          <TabsTrigger value="new"><Rocket className="mr-1 h-4 w-4" />New campaign</TabsTrigger>
          <TabsTrigger value="campaigns"><Megaphone className="mr-1 h-4 w-4" />My campaigns</TabsTrigger>
          <TabsTrigger value="settings"><Settings2 className="mr-1 h-4 w-4" />Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="home"><Home runs={runs} accounts={accounts} playbooks={playbooks} onOpen={setOpenRun} onList={showList} onNew={() => setTab("new")} /></TabsContent>
        <TabsContent value="new"><NewCampaign /></TabsContent>
        <TabsContent value="campaigns"><MyCampaigns key={listGroup} initial={listGroup} runs={runs} accounts={accounts} playbooks={playbooks} onOpen={setOpenRun} /></TabsContent>
        <TabsContent value="settings"><FactorySettings onOpen={setOpenRun} aiCost={stats?.llmCostUsd ?? 0} /></TabsContent>
      </Tabs>

      <RunSheet runId={openRun} onClose={() => setOpenRun(null)} onOpen={setOpenRun} runs={runs} accounts={accounts} playbooks={playbooks} />
    </div>
  );
}

// ───────────── AI work waiting ─────────────

/** AI steps. Campaign builds and requested changes run by themselves (auto agents, side by side); improvement checks of
 *  live campaigns wait for one click, so they never use up the Claude plan unasked. */
type BrainStatus = {
  pending: number; buildPending: number; optimisePending: number; autoWorking: number; canRun: boolean; hasClaude: boolean;
  job: { running: boolean; step: string; accepted: number; error?: string; finishedAt?: number } | null;
  auto: { enabled: boolean; parallel: number; paused: { until: string; reason: string } | null };
};
function AiWorkBanner() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, refetch } = useQuery<BrainStatus>({
    queryKey: ["brain-status"], queryFn: () => api("/brain/status"),
    refetchInterval: (q) => (q.state.data?.job?.running || q.state.data?.autoWorking ? 3000 : 20000),
  });
  const start = useMutation({
    mutationFn: () => api("/brain/work", { method: "POST" }),
    onSuccess: () => refetch(),
    onError: (e: Error) => toast({ title: "Could not start", description: e.message, variant: "destructive" }),
  });
  const job = data?.job;
  const [seen, setSeen] = useState<number | undefined>();
  useEffect(() => {
    if (job && !job.running && job.finishedAt && job.finishedAt !== seen) {
      setSeen(job.finishedAt);
      qc.invalidateQueries({ queryKey: ["agentic-runs"] }); qc.invalidateQueries({ queryKey: ["agentic-stats"] });
      if (seen !== undefined) toast(job.error ? { title: "AI work stopped", description: job.error, variant: "destructive" } : { title: `AI work done: ${job.accepted} task(s)`, description: "Check Home → Needs you." });
    }
  }, [job?.finishedAt]);
  if (!data) return null;
  const autoOn = data.auto.enabled;
  const buildWaiting = autoOn ? Math.max(0, data.buildPending - data.autoWorking) : data.buildPending;
  // What still needs a person: optimiser checks always; build steps only when auto mode cannot take them.
  const manual = data.optimisePending + (autoOn && data.hasClaude && !data.auto.paused ? 0 : buildWaiting);
  const recentError = job?.error && Date.now() - (job.finishedAt ?? 0) < 600_000;
  if (!data.autoWorking && !manual && !job?.running && !recentError) return null;
  return (
    <div className="space-y-2">
      {data.autoWorking > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm dark:border-emerald-900 dark:bg-emerald-950/30">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-600 dark:text-emerald-300" />
          <span><b>AI agents are writing {data.autoWorking} campaign{data.autoWorking === 1 ? "" : "s"}</b> by themselves, side by side. Nothing to click; each shows its progress below.</span>
        </div>
      )}
      {(manual > 0 || job?.running || recentError) && (
        <div className="flex flex-col gap-3 rounded-xl border border-violet-300 bg-violet-50 p-4 text-sm dark:border-violet-900 dark:bg-violet-950/30 sm:flex-row sm:items-center">
          <Sparkles className="h-5 w-5 shrink-0 text-violet-600 dark:text-violet-300" />
          <div className="min-w-0 flex-1">
            {job?.running ? (
              <><b>The AI is working…</b> {job.step} <span className="text-muted-foreground">(you can leave this page; it carries on)</span></>
            ) : (
              <><b>{manual} AI task{manual === 1 ? "" : "s"} waiting.</b>{" "}
                {data.optimisePending > 0 && buildWaiting === 0
                  ? "Improvement ideas for live campaigns. They wait for your click so they never use up the Claude plan unasked. Nothing changes in the ad account from this."
                  : "The AI still has to write something: a campaign plan, the ads, or improvement ideas. Nothing goes live from this."}
                {data.auto.paused && <div className="mt-1 text-amber-800 dark:text-amber-300">Automatic AI work is paused until {new Date(data.auto.paused.until).toLocaleTimeString()}: {data.auto.paused.reason}</div>}
                {recentError && <div className="mt-1 text-red-700 dark:text-red-400">Last try stopped: {job!.error}</div>}
                {!data.hasClaude && <div className="mt-1">To let the panel do it, connect your Claude plan in <Link href="/chat" className="underline">Ads Assistant</Link> → “1. Your Claude (My Claude)”.</div>}
                {data.hasClaude && !data.canRun && <div className="mt-1 text-muted-foreground">The workspace owner starts these.</div>}</>
            )}
          </div>
          {job?.running ? <Loader2 className="h-5 w-5 animate-spin text-violet-600 dark:text-violet-300" /> :
            data.canRun ? <Button onClick={() => start.mutate()} disabled={start.isPending}><Sparkles className="mr-1 h-4 w-4" />Do it now</Button>
              : !data.hasClaude ? <Link href="/chat"><Button variant="outline">Connect Claude</Button></Link> : null}
        </div>
      )}
    </div>
  );
}

// ───────────── Home, My campaigns, Settings ─────────────

function Home({ runs, accounts, playbooks, onOpen, onList, onNew }: {
  runs: PlainRun[]; accounts: Map<string, PlainAccount>; playbooks?: Playbook[]; onOpen: (id: string) => void; onList: (g: Group | "all") => void; onNew: () => void;
}) {
  const todo = runs.filter((r) => groupOf(r) === "needs_you").sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const building = runs.filter((r) => groupOf(r) === "building");
  const { platformsOr } = useMyAccess();
  return (
    <div className="space-y-4">
      <SummaryCards runs={runs} onPick={(g) => onList(g)} />
      {runs.length === 0 && <div className="grid gap-2 rounded-xl border bg-muted/40 p-3 text-sm sm:grid-cols-3">
        {[["1", "Tell us what you need", "Chat, a short form, or a spreadsheet for many campaigns."],
          ["2", "We build it PAUSED and check it", "Plan, keywords, ads, then a launch checklist. Nothing spends."],
          ["3", "You switch it on", `In ${platformsOr}. The panel sees it, marks it Live and keeps improving it with your OK.`]].map(([n, h, b]) => (
          <div key={n} className="flex gap-2"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span><div><div className="font-medium">{h}</div><div className="text-xs text-muted-foreground">{b}</div></div></div>
        ))}
      </div>}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
          <div><CardTitle className="text-base">Needs you ({todo.length})</CardTitle><CardDescription>Open one to see exactly what to do.</CardDescription></div>
          <Button size="sm" onClick={onNew}><Rocket className="mr-1 h-4 w-4" />New campaign</Button>
        </CardHeader>
        <CardContent>
          {todo.length === 0 ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">All clear. Nothing needs you right now.</p> : (
            <ul className="space-y-2">{todo.slice(0, 30).map((r) => <CampaignRow key={r.id} run={r} accounts={accounts} playbooks={playbooks} onOpen={onOpen} />)}</ul>
          )}
          {todo.length > 30 && <Button variant="link" className="mt-2 px-0" onClick={() => onList("needs_you")}>See all {todo.length}</Button>}
        </CardContent>
      </Card>
      {building.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Being built ({building.length})</CardTitle><CardDescription>Nothing to do. They move to “Needs you” when ready.</CardDescription></CardHeader>
          <CardContent><ul className="space-y-2">{building.slice(0, 5).map((r) => <CampaignRow key={r.id} run={r} accounts={accounts} playbooks={playbooks} onOpen={onOpen} />)}</ul>
            {building.length > 5 && <Button variant="link" className="mt-2 px-0" onClick={() => onList("building")}>See all {building.length}</Button>}</CardContent>
        </Card>
      )}
    </div>
  );
}

function MyCampaigns({ initial, runs, accounts, playbooks, onOpen }: {
  initial: Group | "all"; runs: PlainRun[]; accounts: Map<string, PlainAccount>; playbooks?: Playbook[]; onOpen: (id: string) => void;
}) {
  // Edits/optimisations show as "N changes waiting" on their campaign; only open ones get their own row.
  const pending = new Map<string, number>();
  for (const r of runs) if (CHANGE.has(r.kind) && r.sourceCampaignId && ["needs_you", "building"].includes(groupOf(r))) pending.set(r.sourceCampaignId, (pending.get(r.sourceCampaignId) ?? 0) + 1);
  const list = runs.filter((r) => !CHANGE.has(r.kind) || ["needs_you", "building"].includes(groupOf(r)));
  const { shown, bar } = useCampaignFilters(list, accounts, initial);
  const paged = usePaged(shown, 25, shown.length);
  return (
    <Card>
      <CardHeader className="space-y-3">
        <div><CardTitle className="text-base">My campaigns</CardTitle>
          <CardDescription>Everything in your ad accounts: built here or made outside the panel (brought in automatically). Click one to see it, change it or optimise it.</CardDescription></div>
        {bar}
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing matches.</p> : (
          <ul className="space-y-2">{paged.shown.map((r) => <CampaignRow key={r.id} run={r} accounts={accounts} playbooks={playbooks} pendingChanges={pending.get(r.id)} onOpen={onOpen} />)}</ul>
        )}
        <Pager {...paged} label="campaigns" />
      </CardContent>
    </Card>
  );
}

function FactorySettings({ onOpen, aiCost }: { onOpen: (id: string) => void; aiCost: number }) {
  return (
    <Tabs defaultValue="team">
      <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
        <TabsTrigger value="team"><Settings2 className="mr-1 h-4 w-4" />Team settings</TabsTrigger>
        <TabsTrigger value="import">Bring in campaigns</TabsTrigger>
        <TabsTrigger value="activity"><Bot className="mr-1 h-4 w-4" />All activity</TabsTrigger>
        <TabsTrigger value="knowledge"><Library className="mr-1 h-4 w-4" />Knowledge</TabsTrigger>
        <TabsTrigger value="playbooks"><BookOpen className="mr-1 h-4 w-4" />Playbooks</TabsTrigger>
        <TabsTrigger value="keys"><KeyRound className="mr-1 h-4 w-4" />AI keys</TabsTrigger>
        <TabsTrigger value="google"><Gauge className="mr-1 h-4 w-4" />Google Ads connection</TabsTrigger>
      </TabsList>
      <p className="mt-2 text-xs text-muted-foreground">For admins and trainers.{aiCost > 0 && <> AI usage so far: ${aiCost.toFixed(2)} (billed by the AI provider in US dollars; ad spend is always in your account currency).</>}</p>
      <TabsContent value="team"><TeamSettings /></TabsContent>
      <TabsContent value="import"><ImportCampaigns /></TabsContent>
      <TabsContent value="activity"><RunsTable selectable onOpen={onOpen} /></TabsContent>
      <TabsContent value="knowledge"><Knowledge /></TabsContent>
      <TabsContent value="playbooks"><Playbooks /></TabsContent>
      <TabsContent value="keys"><AiKeys /></TabsContent>
      <TabsContent value="google"><GoogleRateCard /></TabsContent>
    </Tabs>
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

/** Row title/subtitle without repeating the same name twice (imports carry the campaign name in both fields). */
const pairName = (r: Run) => { const b = r.brief?.businessName ?? "", p = r.brief?.product ?? ""; return !p || b === p ? b || p : !b ? p : `${b} — ${p}`; };
const runTitle = (r: Run) => r.campaignName || pairName(r) || "Campaign";
const runSub = (r: Run) => { const s = pairName(r); return r.campaignName && s && s !== r.campaignName ? s : ""; };
const STATUS_FILTER: Record<string, string> = {
  all: "All", queued: "Waiting to start", running: "Being built", awaiting_brain: "Waiting for the AI", needs_input: "Needs your input",
  awaiting_review: "Ready for review", approved: "Approved", live: "Live", applied: "Change applied", failed: "Failed", rejected: "Rejected", cancelled: "Cancelled", discarded: "Discarded",
};

function RunsTable({ status, selectable, onOpen }: { status?: string; selectable?: boolean; onOpen: (id: string) => void }) {
  const { data: me } = useMe();
  const { platformsText } = useMyAccess();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<string>(status ?? "all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const q = filter === "all" ? "?limit=1000" : `?status=${filter}&limit=1000`;
  const { data, isLoading } = useQuery<{ runs: Run[] }>({
    queryKey: ["agentic-runs", filter], queryFn: () => api(`/runs${q}`), refetchInterval: 60000,
  });
  const runs = data?.runs ?? [];
  const paged = usePaged(runs, 25, filter);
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
        <CardTitle className="text-base">{status === "awaiting_review" ? `Built PAUSED — check, then switch on in ${platformsText} yourself` : "All runs"}</CardTitle>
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
                {["all", "queued", "running", "awaiting_brain", "needs_input", "awaiting_review", "approved", "live", "applied", "failed", "rejected", "cancelled", "discarded"].map((s) =>
                  <SelectItem key={s} value={s}>{STATUS_FILTER[s] ?? s}</SelectItem>)}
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
            {paged.shown.map((r) => (
              <li key={r.id} className="flex items-start gap-3 rounded-lg border bg-card p-3 active:bg-muted/60" onClick={() => onOpen(r.id)}>
                {selectable && <span onClick={(e) => e.stopPropagation()} className="pt-0.5"><Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} aria-label="Select" /></span>}
                <div className="min-w-0 flex-1">
                  <div className="font-medium leading-snug break-words">{runTitle(r)}</div>
                  {runSub(r) && <div className="text-xs text-muted-foreground break-words">{runSub(r)}</div>}
                  {r.error && <div className="mt-1 text-xs text-red-600 line-clamp-2 dark:text-red-300"><FriendlyError text={r.error} plain={r.errorPlain} compact /></div>}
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
              {paged.shown.map((r) => (
                <TableRow key={r.id} className="cursor-pointer" onClick={() => onOpen(r.id)}>
                  {selectable && <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} /></TableCell>}
                  <TableCell>
                    <div className="font-medium">{runTitle(r)}</div>
                    {runSub(r) && <div className="max-w-md truncate text-xs text-muted-foreground">{runSub(r)}</div>}
                    {r.error && <div className="max-w-md truncate text-xs text-red-600 dark:text-red-300"><FriendlyError text={r.error} plain={r.errorPlain} compact /></div>}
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
          <Pager {...paged} label="runs" />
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

/** Google Keyword Planner estimate for this campaign's keywords, max CPC and locations. */
function Forecast({ runId, currency }: { runId: string; currency?: string | null }) {
  const { data, isLoading } = useQuery<any>({ queryKey: ["forecast", runId], queryFn: () => api(`/runs/${runId}/forecast`), staleTime: 3600_000, retry: false });
  if (isLoading) return <div className="flex items-center gap-2 rounded-lg border p-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Asking Google what this budget can get…</div>;
  if (!data?.available) return null;
  const d = data.per_day ?? {};
  const none = !d.clicks;
  return (
    <div className="rounded-lg border p-2 text-sm">
      <b>What it may get (Google's estimate):</b>{" "}
      {none ? <span>very few searches for these keywords in these locations, so Google cannot estimate yet. Normal for a new project name: searches grow after launch and brand ads stay cheap.</span>
        : <span>≈ <b>{d.clicks} clicks/day</b> for about {money(d.cost, currency)}/day{data.average_cpc ? <> (avg {money(data.average_cpc, currency)} per click)</> : null}.
          {data.budget_limited ? <span className="text-amber-800 dark:text-amber-300"> Your budget {money(data.dailyBudget, currency)}/day covers about {data.budget_covers}.</span> : data.dailyBudget ? <span className="text-muted-foreground"> Your budget {money(data.dailyBudget, currency)}/day is enough.</span> : null}</span>}
      <div className="text-[11px] text-muted-foreground">{data.keywords} keywords, max CPC {money(data.maxCpc, currency)}, next 30 days. An estimate, not a promise.</div>
    </div>
  );
}

/** How the search ad looks on a phone: first headlines, the domain, descriptions, sitelinks and callouts. */
function AdPreview({ spec, brief }: { spec: any; brief: any }) {
  const groups = (spec?.adGroups ?? []).filter((g: any) => g?.rsa?.headlines?.length);
  const [i, setI] = useState(0);
  const [shuffle, setShuffle] = useState(0);
  if (!groups.length) return null;
  const g = groups[Math.min(i, groups.length - 1)];
  const hl: string[] = g.rsa.headlines, ds: string[] = g.rsa.descriptions ?? [];
  const pick = <T,>(arr: T[], n: number) => arr.length ? Array.from({ length: Math.min(n, arr.length) }, (_, k) => arr[(k + shuffle * n) % arr.length]) : [];
  let host = ""; try { host = new URL(brief?.landingPageUrl ?? g.rsa.finalUrl ?? spec?.sitelinks?.[0]?.finalUrl ?? "").hostname.replace(/^www\./, ""); } catch { /* none */ }
  const sitelinks = (spec?.sitelinks ?? []).slice(0, 4), callouts: string[] = (spec?.callouts ?? []).slice(0, 4);
  return (
    <div className="rounded-lg border p-2">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <b>Ad preview</b>
        <select className="h-7 max-w-[14rem] rounded-md border bg-background px-1 text-xs" value={i} onChange={(e) => { setI(Number(e.target.value)); setShuffle(0); }}>
          {groups.map((x: any, k: number) => <option key={k} value={k}>{x.name}</option>)}
        </select>
        <button className="text-xs text-primary hover:underline" onClick={() => setShuffle(shuffle + 1)}>Show other headlines</button>
        <span className="text-[11px] text-muted-foreground">Google mixes headlines and descriptions; this is one possible look.</span>
      </div>
      <div className="max-w-md rounded-xl border bg-white p-3 text-[13px] leading-snug text-[#202124] shadow-sm dark:bg-white">
        <div className="flex items-center gap-1 text-[12px]"><b>Sponsored</b><span className="text-[#5f6368]">· {host || "your-site.com"}</span></div>
        <div className="mt-0.5 text-[17px] leading-tight text-[#1a0dab]">{pick(hl, 3).join(" | ")}</div>
        <div className="mt-1 text-[#4d5156]">{pick(ds, 2).join(" ")}</div>
        {callouts.length > 0 && <div className="mt-1 text-[12px] text-[#4d5156]">{callouts.join(" · ")}</div>}
        {sitelinks.length > 0 && (
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-t pt-2">
            {sitelinks.map((l: any, k: number) => <div key={k} className="truncate text-[13px] text-[#1a0dab]">{l.linkText}</div>)}
          </div>
        )}
      </div>
      <div className="mt-1 text-[11px] text-muted-foreground">{hl.length} headlines · {ds.length} descriptions in this ad group. Lengths are checked when building.</div>
    </div>
  );
}

function Preflight({ run, onRecheck, onConfirmQr, pending }: { run: any; onRecheck: () => void; onConfirmQr: () => void; pending: boolean }) {
  const pf = run.validation?.preflight;
  const qr = pf?.items.find((i: any) => i.id === "rera_qr" && i.result !== "pass");
  return (
    <div className={`rounded border p-2 text-xs ${pf && !pf.ok ? "border-red-300 bg-red-50 dark:border-red-900/60 dark:bg-red-950/40" : "border-slate-200"}`}>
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
        <Button size="sm" variant="outline" className="mt-1" disabled={pending} onClick={async () => { if (await askConfirm({ title: "RERA QR code on every image and video?", description: "Confirm only if the RERA QR code is printed on ALL images and videos of this campaign.", confirmLabel: "Yes, it is" })) onConfirmQr(); }}>
          I checked: RERA QR code is on all images
        </Button>
      )}
      {pf && <div className="mt-1 text-muted-foreground">Checked {new Date(pf.checkedAt).toLocaleString()}. Re-check reads the ad account again.</div>}
    </div>
  );
}

function RunSheet({ runId, onClose, onOpen, runs, accounts, playbooks }: {
  runId: string | null; onClose: () => void; onOpen: (id: string) => void; runs: PlainRun[]; accounts: Map<string, PlainAccount>; playbooks?: Playbook[];
}) {
  const { data: me } = useMe();
  const { toast } = useToast();
  const qc = useQueryClient();
  const [notes, setNotes] = useState("");
  const [reviseBudget, setReviseBudget] = useState("");
  const [reviseLocations, setReviseLocations] = useState("");
  // Settings a "Request changes" carries into the new copy (checked by the server).
  const reviseChanges = (() => {
    const c: Record<string, unknown> = {};
    if (reviseBudget && Number(reviseBudget) > 0) c.dailyBudget = Number(reviseBudget);
    const locs = reviseLocations.split(",").map((x) => x.trim()).filter(Boolean);
    if (locs.length) c.locations = locs;
    return Object.keys(c).length ? c : undefined;
  })();
  const [change, setChange] = useState("");
  const { data, isError } = useQuery<any>({
    queryKey: ["agentic-run", runId], queryFn: () => api(`/runs/${runId}`), enabled: !!runId, retry: 1,
    refetchInterval: (q) => (((q.state.data as any)?.run?.progress?.percent ?? 100) < 100 ? 5000 : 60000),
  });
  const run = data?.run;
  const suspendedIds = useSuspendedAccounts();

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: object }) => api(`/runs/${runId}/${path}`, { method: "POST", body: JSON.stringify(body ?? {}) }),
    onSuccess: (r: any, v) => {
      const msg: Record<string, string> = { edit: "Preparing the change. It appears under Needs you when ready.", optimize: "Optimiser started. Suggestions appear under Needs you.", recreate: "A new paused copy is being built.", retry: "Started again.", cancel: "Stopped.", discard: r?.partialCampaignId ? `Moved to Discarded. Part of it (campaign ${r.partialCampaignId}) was already created PAUSED in the ad account: remove it there if you don't need it.` : "Moved to Discarded. Nothing was built in the ad account.", restore: "Restored: it continues building.", "check-live": r?.status === "live" ? "It is on: marked Live." : "Still paused in the ad account.", preflight: "Checked again." };
      toast({ title: v.path === "review" ? "Saved" : (msg[v.path] ?? "Done") });
      setNotes(""); setChange("");
      qc.invalidateQueries({ queryKey: ["agentic-runs"] });
      qc.invalidateQueries({ queryKey: ["agentic-run", runId] });
      if (r?.runId && r.runId !== runId && ["review", "recreate", "edit", "optimize"].includes(v.path)) onOpen(r.runId);
    },
    onError: (e: Error) => toast({ title: "Not done", description: e.message, variant: "destructive" }),
  });

  const plain = run ? plainStatus(run as PlainRun) : null;
  const isChange = run ? CHANGE.has(run.kind) : false;
  const related = run ? runs.filter((r) => r.sourceCampaignId === run.id && CHANGE.has(r.kind)) : [];
  const parent = run?.sourceCampaignId ? runs.find((r) => r.id === run.sourceCampaignId) : null;
  const manageable = run && ["live", "applied"].includes(run.status) && !isChange;

  return (
    <Sheet open={!!runId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle className="pr-6 text-left">{run ? `${run.kind === "edit" ? "Edit: " : run.kind === "optimize" ? "Optimisation: " : ""}${campaignTitle({ ...run, campaignName: (run.spec as any)?.campaignName ?? run.createdEntities?.importedName } as PlainRun)}` : isError ? "Campaign not found" : "Loading…"}</SheetTitle>
          <SheetDescription asChild>
            <div className="flex flex-wrap items-center gap-2 text-left">
              {run && <><StatusPill run={run as PlainRun} /><span>{typeName(run, playbooks)} · {accountLabel(run.adAccountId, run.platform, accounts)}</span></>}
            </div>
          </SheetDescription>
        </SheetHeader>
        {!run && isError && <p className="mt-4 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">This link is old or the campaign is not in your accounts. Close this and pick it from the list.</p>}
        {run && plain && (
          <div className="mt-4 space-y-4">
            {suspendedIds.has(String(run.adAccountId ?? "").replace(/-/g, "")) && (
              <div className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200">
                <b>This ad account is suspended by Google.</b> Campaigns there cannot run until Google lifts it; the reason is shown inside Google Ads (red banner). <Link href="/appeals" className="underline">Appeal helper</Link> prepares the appeal.
              </div>
            )}
            {/* What happens next, in one sentence */}
            <div className={`flex gap-3 rounded-xl border p-3 text-sm ${plain.tone === "red" ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/30" : plain.tone === "amber" ? "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30" : plain.tone === "green" ? "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30" : "bg-muted/40"}`}>
              <div className="pt-0.5">{plain.icon}</div>
              <div className="min-w-0 flex-1"><div className="font-medium">What happens next</div><div>{plain.next}</div>
                {run.progress && <div className="mt-2"><BuildProgress p={run.progress} /></div>}
                {run.error && <div className="mt-2"><FriendlyError text={run.error} plain={run.errorPlain} /></div>}
                {parent && <button className="mt-1 text-xs underline" onClick={() => onOpen(parent.id)}>{isChange ? "Open the campaign this change is for" : "Open the earlier version"}</button>}
              </div>
            </div>

            {run.status === "awaiting_review" && (
              <Card className="border-amber-300 dark:border-amber-900/60">
                <CardHeader className="pb-3"><CardTitle className="text-base">{isChange ? "Your decision" : "Check it, then switch it on yourself"}</CardTitle>
                  <CardDescription>{isChange ? "Read the change below. Apply puts it in the ad account. Nothing is switched on." : `Look through “What will run” below. When you are happy, open ${PLATFORM_NAME[run.platform]} and switch the campaign on. The panel notices within ~15 minutes and marks it Live. Want something different? Write it in the box and click Request changes.`}</CardDescription></CardHeader>
                <CardContent className="space-y-3">
                  {!isChange && run.brief?.dailyBudget && (
                    <div className="rounded-lg bg-muted/50 p-2 text-sm">
                      <b>It will spend:</b> {money(run.brief.dailyBudget, run.brief.currency)}/day ≈ <b>{money(run.brief.dailyBudget * 30.4, run.brief.currency)}/month</b> once you switch it on
                      {run.brief.monthlyBudget ? <> (your limit {money(Number(run.brief.monthlyBudget), run.brief.currency)}/month)</> : null}
                    </div>
                  )}
                  {!isChange && run.platform === "google_ads" && Array.isArray((run.spec as any)?.adGroups) && <Forecast runId={run.id} currency={run.brief?.currency} />}
                  {!isChange && run.platform === "google_ads" && Array.isArray((run.spec as any)?.adGroups) && <AdPreview spec={run.spec} brief={run.brief} />}
                  {!isChange && <Preflight run={run} onRecheck={() => act.mutate({ path: "preflight" })} onConfirmQr={() => act.mutate({ path: "preflight", body: { confirmReraQr: true } })} pending={act.isPending} />}
                  {run.validation?.warnings?.length > 0 && (
                    <div className="rounded-lg bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100"><b>Good to know:</b><ul className="list-disc pl-4">{run.validation.warnings.map((w: string, i: number) => <li key={i}><FriendlyError text={w} plain={run.warningsPlain?.[i]} /></li>)}</ul></div>
                  )}
                  {me?.canApprove === false && isChange && <div className="rounded bg-muted/50 p-2 text-xs">{APPROVER_ONLY} You can still reject.</div>}
                  {!isChange && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-2 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
                      <span>In {PLATFORM_NAME[run.platform]} right now: <b>{String((run.createdEntities as any)?.__snapshot?.state?.campaign?.status ?? "PAUSED").toLowerCase()}</b>{run.syncedAt ? <> · checked {new Date(run.syncedAt).toLocaleTimeString()}</> : null}</span>
                      <Button size="sm" variant="outline" className="ml-auto" onClick={() => act.mutate({ path: "check-live" })} disabled={act.isPending}>I switched it on — check now</Button>
                    </div>
                  )}
                  <Textarea placeholder={isChange ? "Note (optional)" : "What should be different? e.g. more family-focused headlines, mention the clubhouse"} value={notes} onChange={(e) => setNotes(e.target.value)} />
                  {!isChange && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="text-xs text-muted-foreground">New daily budget (optional)
                        <Input className="mt-1" inputMode="numeric" placeholder={`now ${(run.brief as any)?.dailyBudget ?? "—"}`} value={reviseBudget} onChange={(e) => setReviseBudget(e.target.value.replace(/[^\d.]/g, ""))} />
                      </label>
                      <label className="text-xs text-muted-foreground">Locations (optional, comma separated; replaces the list)
                        <Input className="mt-1" placeholder={`now ${((run.brief as any)?.locations ?? []).join(", ") || "—"}`} value={reviseLocations} onChange={(e) => setReviseLocations(e.target.value)} />
                      </label>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {isChange && <Button onClick={() => act.mutate({ path: "review", body: { decision: "approve", notes } })} disabled={act.isPending || me?.canApprove === false} title={me?.canApprove === false ? APPROVER_ONLY : undefined}><CheckCircle2 className="mr-1 h-4 w-4" />Apply this change</Button>}
                    {!isChange && <Button variant="outline" onClick={() => act.mutate({ path: "review", body: { decision: "revise", notes: notes.trim() || "Settings changed (see below)", briefChanges: reviseChanges } })} disabled={act.isPending || (!notes.trim() && !reviseChanges)} title={!notes.trim() && !reviseChanges ? "Write what should change first" : undefined}><RotateCcw className="mr-1 h-4 w-4" />Request changes</Button>}
                    <Button variant="ghost" onClick={() => act.mutate({ path: "review", body: { decision: "reject", notes } })} disabled={act.isPending}><XCircle className="mr-1 h-4 w-4" />{isChange ? "Reject" : "Don't use it"}</Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {manageable && (
              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-base">Change or improve this campaign</CardTitle>
                  <CardDescription>The system reads the campaign live, prepares the change, and waits for your OK. It never switches anything on.</CardDescription></CardHeader>
                <CardContent className="space-y-2">
                  <Textarea placeholder="Describe the change in your words, e.g. raise budget to ₹2,000/day, block searches for rent and PG" value={change} onChange={(e) => setChange(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={() => act.mutate({ path: "edit", body: { instruction: change } })} disabled={act.isPending || !change.trim()}>Prepare this change</Button>
                    {run.status === "live" && <Button variant="outline" onClick={() => act.mutate({ path: "optimize" })} disabled={act.isPending}>Suggest improvements from the numbers</Button>}
                    {run.kind !== "import" && <Button variant="ghost" onClick={async () => { if (await askConfirm({ title: "Build a fresh copy?", description: "A new PAUSED copy is built. The current campaign is not touched.", confirmLabel: "Build copy" })) act.mutate({ path: "recreate", body: { notes: change } }); }} disabled={act.isPending}>Build a fresh copy</Button>}
                  </div>
                  {related.length > 0 && (
                    <div className="pt-2 text-sm"><div className="mb-1 font-medium">Changes for this campaign</div>
                      <ul className="space-y-1">{related.slice(0, 10).map((r) => <li key={r.id}><button className="flex w-full items-center gap-2 rounded border px-2 py-1 text-left hover:bg-muted/50" onClick={() => onOpen(r.id)}><StatusPill run={r} /><span className="truncate">{r.kind === "optimize" ? "Optimisation" : "Edit"} · {new Date(r.updatedAt).toLocaleDateString()}</span></button></li>)}</ul>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            <div className="flex flex-wrap gap-2">
              {run.status === "failed" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "retry" })}>Try again</Button>}
              {run.status === "needs_input" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "retry" })}>I fixed it — try again</Button>}
              {run.status === "needs_input" && (run.validation as any)?.duplicateOf && (
                <Button size="sm" variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-400"
                  onClick={async () => { if (await askConfirm({ title: "Build a second one anyway?", description: `A campaign "${(run.validation as any).duplicateOf.name}" already exists in this account. The new one gets a new name and stays PAUSED.`, confirmLabel: "Build second one" })) act.mutate({ path: "retry", body: { allowDuplicate: true } }); }}>
                  Build a second one anyway
                </Button>
              )}
              {["rejected", "failed"].includes(run.status) && !isChange && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "recreate", body: { notes } })}>Build it again (paused)</Button>}
              {["queued", "running", "failed", "awaiting_brain", "needs_input"].includes(run.status) && <Button size="sm" variant="ghost" className="text-red-700 dark:text-red-300" onClick={async () => { if (await askConfirm({ title: "Discard this campaign?", description: "It is not built yet. It stops and moves to Campaigns → Discarded (nothing is deleted; you can restore it). Campaigns that are already built are never discarded.", confirmLabel: "Discard", tone: "danger" })) act.mutate({ path: "discard" }); }}>Discard</Button>}
              {run.status === "awaiting_review" && <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm({ title: "Stop this?", description: "It is already built PAUSED in the ad account and stays there. This only closes it here.", confirmLabel: "Stop", tone: "danger" })) act.mutate({ path: "cancel" }); }}>Stop</Button>}
              {run.status === "discarded" && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: "restore" })}>Restore (continue building)</Button>}
            </div>

            {run.drift && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                <b>Someone changed this directly in {PLATFORM_NAME[run.platform]}</b> ({new Date(run.driftAt).toLocaleString()}). The panel keeps their change and works from it.
                <details className="mt-1 text-xs"><summary className="cursor-pointer">What changed</summary><ul className="list-disc pl-4">{(run.drift.changes ?? []).slice(0, 15).map((c: string, i: number) => <li key={i}>{c}</li>)}</ul></details>
              </div>
            )}
            {run.validation?.verification?.checked && (
              <div className={`rounded-lg border p-3 text-sm ${run.validation.verification.complete === false ? "border-red-300 text-red-700 dark:border-red-900/60 dark:text-red-300" : "text-muted-foreground"}`}>
                <b className="text-foreground">Checked after building:</b> {run.validation.verification.campaignFound ? <>the campaign is in the ad account{run.validation.verification.status ? <> ({String(run.validation.verification.status).toLowerCase()})</> : null}</> : <b>the campaign was not found</b>}.
                {run.validation.verification.found && <> It has {Object.entries(run.validation.verification.found).map(([k, n]) => `${n} ${String(k).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}`).join(", ")}.</>}
                {run.validation.verification.gaps?.length > 0 && <> <b>Something is missing:</b> {run.validation.verification.gaps.map((g: string) => g.replace(/expected (\d+), found (\d+)/, "planned $1, found $2")).join("; ")}. Build it again, or add them in the ad account.</>}
              </div>
            )}

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">{isChange ? "The change, step by step" : run.kind === "import" ? "About this campaign" : "What will run"}</CardTitle>
                {!isChange && run.kind !== "import" && <CardDescription>Exactly what the system wrote and built. Everything is PAUSED until you switch it on.</CardDescription>}</CardHeader>
              <CardContent>
                {isChange ? <PlainProposal spec={run.spec} currency={run.brief?.currency} />
                  : run.kind === "import" ? <p className="text-sm text-muted-foreground">Made outside the panel{run.createdEntities?.importedName ? <> as <b className="text-foreground">{run.createdEntities.importedName}</b></> : null}. The panel manages it: you can change it or ask for improvements above. Its full settings stay in {PLATFORM_NAME[run.platform]}.</p>
                  : <PlainSpec spec={run.spec} brief={run.brief} />}
              </CardContent>
            </Card>

            {typeof (run.createdEntities as any)?.videoViewsPlan === "string" && (
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">YouTube campaign: make it in Google Ads</CardTitle>
                  <CardDescription>Google lets no software create YouTube (Video) campaigns. Follow these steps in Google Ads, top to bottom; the saved audience is already in the account. Keep the campaign Paused until it is reviewed.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs">{(run.createdEntities as any).videoViewsPlan}</pre>
                  <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText((run.createdEntities as any).videoViewsPlan); }}>Copy the steps</Button>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-base">What happened so far</CardTitle></CardHeader>
              <CardContent>{data.events.length ? <PlainTimeline events={data.events} /> : <p className="text-sm text-muted-foreground">Nothing yet.</p>}</CardContent>
            </Card>

            <details className="rounded-lg border p-3">
              <summary className="cursor-pointer text-sm font-medium">Expert details (raw data for trainers and support)</summary>
              <Tabs defaultValue="spec" className="mt-3">
                <TabsList className="h-auto max-w-full flex-wrap justify-start gap-y-1">
                  <TabsTrigger value="spec">{isChange ? "Proposal" : "Spec"}</TabsTrigger>
                  <TabsTrigger value="entities">IDs in the ad account</TabsTrigger>
                  <TabsTrigger value="strategy">Plan</TabsTrigger>
                  <TabsTrigger value="research">Research</TabsTrigger>
                  <TabsTrigger value="brief">What was asked</TabsTrigger>
                  <TabsTrigger value="log">Full log ({data.events.length})</TabsTrigger>
                </TabsList>
                <TabsContent value="spec"><Json value={run.spec} /></TabsContent>
                <TabsContent value="entities"><Json value={run.createdEntities} /></TabsContent>
                <TabsContent value="strategy"><Json value={run.strategy} /></TabsContent>
                <TabsContent value="research"><Json value={run.research} /></TabsContent>
                <TabsContent value="brief"><Json value={run.brief} /></TabsContent>
                <TabsContent value="log">
                  <div className="space-y-1">
                    {data.events.map((e: any) => (
                      <details key={e.id} className={`rounded border p-2 text-xs ${e.type === "error" ? "border-red-300 bg-red-50 dark:border-red-900/60 dark:bg-red-950/40" : ""}`}>
                        <summary className="cursor-pointer"><span className="text-muted-foreground">{new Date(e.createdAt).toLocaleTimeString()} · {e.stage} · {e.type}</span> — {e.message}</summary>
                        {e.data && <Json value={e.data} />}
                      </details>
                    ))}
                  </div>
                </TabsContent>
              </Tabs>
              <div className="mt-2 text-xs text-muted-foreground">Reference: {run.id}</div>
            </details>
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
    mutationFn: async () => {
      const def = JSON.parse(json);
      def.rules = rules.split("\n").map((r: string) => r.trim()).filter(Boolean);
      const password = await askText({ title: "Admin password", description: "Saving a playbook needs the admin password.", secret: true, confirmLabel: "Save" });
      if (!password) throw new Error("Cancelled");
      return api(`/playbooks/${key}`, { method: "PUT", body: JSON.stringify({ definition: def, password }) });
    },
    onSuccess: () => { toast({ title: "Playbook saved as a new version", description: "Applies to runs started from now on." }); qc.invalidateQueries({ queryKey: ["playbooks"] }); qc.invalidateQueries({ queryKey: ["playbook", key] }); },
    onError: (e: Error) => { if (e.message !== "Cancelled") toast({ title: "Not saved", description: e.message, variant: "destructive" }); },
  });
  const reset = useMutation({
    mutationFn: async () => {
      const password = await askText({ title: "Admin password", description: "Resetting a playbook needs the admin password.", secret: true, confirmLabel: "Reset" });
      if (!password) throw new Error("Cancelled");
      return api(`/playbooks/${key}`, { method: "DELETE", body: JSON.stringify({ password }) });
    },
    onError: (e: Error) => { if (e.message !== "Cancelled") toast({ title: "Not reset", description: e.message, variant: "destructive" }); },
    onSuccess: () => { toast({ title: "Reset to system default" }); setLoadedFor(null); qc.invalidateQueries({ queryKey: ["playbooks"] }); qc.invalidateQueries({ queryKey: ["playbook", key] }); },
  });

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle className="text-base">Playbooks</CardTitle><CardDescription>The <b>process</b> per campaign type: structure, naming, match types, bidding and CPC, settings and build steps. Code enforces it. Business facts, brand voice and words to avoid go in <a href="/skills" className="font-medium text-primary underline">AI rules &amp; memory</a>; if the two disagree, the playbook wins.</CardDescription></CardHeader>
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
              <CardDescription>For experts. Saving creates a new version; runs already started keep the version they started with. For everyday changes use <b>Team settings</b>: saving or resetting there makes this type's version again from the best one plus the team settings (edits made here are replaced).</CardDescription>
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

// ───────────── How campaigns are made (queue / parallel) ─────────────

type BuildModeView = { mode: "queue" | "parallel"; perPlan: number; keyOrder: "priority" | "round_robin"; canEdit: boolean; current: string | null; waiting: Record<string, number>; apiKeys: number };

function BuildModeCard() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery<BuildModeView>({ queryKey: ["build-mode"], queryFn: () => api("/build-mode"), refetchInterval: 15000 });
  const save = useMutation({
    mutationFn: (body: Partial<BuildModeView>) => api("/build-mode", { method: "PUT", body: JSON.stringify({ mode: data?.mode, perPlan: data?.perPlan, keyOrder: data?.keyOrder, ...body }) }),
    onSuccess: () => { toast({ title: "Saved" }); qc.invalidateQueries({ queryKey: ["build-mode"] }); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  if (!data) return null;
  const busy = (data.waiting.running ?? 0) + (data.waiting.awaiting_brain ?? 0), queued = data.waiting.queued ?? 0;
  const off = !data.canEdit || save.isPending;
  const opt = (on: boolean, title: string, text: string, click: () => void) => (
    <button type="button" disabled={off} onClick={click}
      className={`rounded-lg border p-3 text-left text-sm transition ${on ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50"} ${off ? "cursor-not-allowed opacity-80" : ""}`}>
      <div className="font-medium">{on ? "● " : "○ "}{title}</div><p className="mt-1 text-muted-foreground">{text}</p>
    </button>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">How campaigns are made</CardTitle>
        <CardDescription>
          One setting for the whole team. Now: {busy} being made, {queued} waiting in line.{data.canEdit ? "" : " Only an admin can change it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 md:grid-cols-2">
          {opt(data.mode === "queue", "Queue: one campaign at a time",
            "Every campaign from every team member waits in one line and is made one by one. The next starts when the one before is ready for review (or stopped, or waiting for an answer). Slowest, but nothing runs side by side.",
            () => save.mutate({ mode: "queue" }))}
          {opt(data.mode === "parallel", "Parallel: several at once",
            "Campaigns are made side by side. Each person's own Claude plan takes up to the number below at once; the ad accounts keep their safe limit of 2 builds each.",
            () => save.mutate({ mode: "parallel" }))}
        </div>
        {data.mode === "parallel" && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>Campaigns at once on each person's Claude plan:</span>
            <Select value={String(data.perPlan)} disabled={off} onValueChange={(v) => save.mutate({ perPlan: Number(v) })}>
              <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
              <SelectContent>{[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
            </Select>
            <span className="text-muted-foreground">More = faster, but a plan reaches its limit sooner.</span>
          </div>
        )}
        <div className="space-y-2">
          <div className="text-sm font-medium">API keys (the AI keys below: {data.apiKeys} saved)</div>
          <div className="grid gap-3 md:grid-cols-2">
            {opt(data.keyOrder === "priority", "By priority",
              "The first key (lowest priority number) does the work; when it is busy or out of credit, the next one takes over by itself.",
              () => save.mutate({ keyOrder: "priority" }))}
            {opt(data.keyOrder === "round_robin", "Round robin",
              "Each AI step goes to the next key in turn, so the work is spread over all keys. A busy or failing key is skipped by itself. Add more keys below for more speed.",
              () => save.mutate({ keyOrder: "round_robin" }))}
          </div>
          <p className="text-xs text-muted-foreground">
            Claude plans are not rotated: each person's own plan works only on the campaigns that person asked for (a plan is for its holder's own use).
            For more speed with many people, each member links their own Claude in the chat, or add more API keys here.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

// ───────────── Google Ads connection (speed limit, against 429 "Too many requests") ─────────────

type GoogleRateView = {
  perSecond: number; atOnce: number; perAccount: number; retries: number; cacheSeconds: number; canEdit: boolean;
  status: { since: string; calls: number; fromCache: number; limited: number; limitedLast24h: number; retriedOk: number; gaveUp: number; waitedMs: number; last429At: string | null; lastGaveUp: string | null; open: number; pausedForSec: number; waitingNow: number };
};

function GoogleRateCard() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery<GoogleRateView>({ queryKey: ["google-rate"], queryFn: () => api("/google-rate"), refetchInterval: 10000 });
  const save = useMutation({
    mutationFn: (body: Partial<GoogleRateView>) => api("/google-rate", { method: "PUT", body: JSON.stringify({ perSecond: data?.perSecond, atOnce: data?.atOnce, perAccount: data?.perAccount, retries: data?.retries, cacheSeconds: data?.cacheSeconds, ...body }) }),
    onSuccess: () => { toast({ title: "Saved" }); qc.invalidateQueries({ queryKey: ["google-rate"] }); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  if (!data) return null;
  const st = data.status;
  const when = (x: string | null) => (x ? new Date(x).toLocaleString() : "never");
  const pick = (label: string, key: "perSecond" | "atOnce" | "perAccount" | "retries" | "cacheSeconds", options: number[], help: string) => (
    <div className="space-y-1">
      <div className="flex items-center gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <Select value={String(data[key])} disabled={!data.canEdit || save.isPending} onValueChange={(v) => save.mutate({ [key]: Number(v) })}>
          <SelectTrigger className="w-20"><SelectValue /></SelectTrigger>
          <SelectContent>{[...new Set([...options, data[key]])].sort((a, b) => a - b).map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Google Ads connection: speed limit</CardTitle>
        <CardDescription>
          All team members and all ad accounts share one Google Ads API connection, so Google's limit is shared too. When the panel asks too fast, Google answers
          "429 Too many requests". Every Google call now waits its turn here; on a 429 the whole panel pauses for the time Google asks and tries again by itself.
          {data.canEdit ? "" : " Only an admin can change it."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-lg border bg-muted/50 p-3 text-sm md:grid-cols-4">
          <div><div className="text-muted-foreground">Google calls (since {when(st.since)})</div><div className="text-lg font-semibold">{st.calls}</div><div className="text-xs text-muted-foreground">+ {st.fromCache} answered from a read a moment ago</div></div>
          <div><div className="text-muted-foreground">429 from Google, last 24 h</div><div className={`text-lg font-semibold ${st.limitedLast24h ? "text-amber-600" : ""}`}>{st.limitedLast24h}</div><div className="text-xs text-muted-foreground">last: {when(st.last429At)}</div></div>
          <div><div className="text-muted-foreground">Done after waiting / failed</div><div className="text-lg font-semibold">{st.retriedOk} / <span className={st.gaveUp ? "text-red-600" : ""}>{st.gaveUp}</span></div><div className="text-xs text-muted-foreground">{st.lastGaveUp ?? "nothing failed"}</div></div>
          <div><div className="text-muted-foreground">Right now</div><div className="text-lg font-semibold">{st.open} open, {st.waitingNow} waiting</div><div className="text-xs text-muted-foreground">{st.pausedForSec ? `paused ${st.pausedForSec} s (Google asked)` : "not paused"}</div></div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {pick("New calls a second", "perSecond", [1, 2, 3, 5, 8, 10, 15, 20], "For the whole panel. Lower it if the 429 count above keeps growing.")}
          {pick("Calls open at once", "atOnce", [1, 2, 3, 4, 6, 8, 10], "For the whole panel.")}
          {pick("At once on one ad account", "perAccount", [1, 2, 3, 4], "Google also limits each ad account on its own.")}
          {pick("Tries after a 429", "retries", [0, 2, 3, 5, 8], "Waits 5 s, 10 s, 20 s… (or what Google asks). Google refuses a 429 before doing anything, so a retry never makes a double.")}
          {pick("Reuse the same read for (seconds)", "cacheSeconds", [0, 15, 30, 60, 120], "The same report asked again within this time is not sent to Google again. Any change in an ad account clears its saved reads, so a check after a change always reads fresh.")}
        </div>
        <p className="text-xs text-muted-foreground">
          If Google asks to wait more than 5 minutes, the connection has used its daily limit: nothing is retried until the next day (Pacific time), and the failed
          count shows it. Then ask Google for Standard access for the developer token (Google Ads API Center). The panel does not switch between several developer
          tokens: Google allows one per company.
        </p>
      </CardContent>
    </Card>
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
    <BuildModeCard />
    <div className="grid gap-3 rounded-lg border bg-muted/50 p-3 text-sm md:grid-cols-3">
      <div><div className="font-medium">Panel chat (Ads Assistant)</div><p className="text-muted-foreground">Runs on <b>Claude Code</b>. Order for each person: (1) their own Claude plan (My Claude, in the chat), (2) <b>Claude keys added here</b>, shared by your team, used one after another if one runs out, (3) Gemini keys as backup.</p></div>
      <div><div className="font-medium">Campaigns (AI work)</div><p className="text-muted-foreground">Runs <b>by itself</b> on Claude Code: each campaign on the Claude plan of the person who asked for it (else the owner's), several side by side. Improvement checks of live campaigns wait for <b>Do it now</b> on Campaigns → Home. With an AI key added here, the key is used instead.</p></div>
      <div><div className="font-medium">Free Gemini key (2 min)</div><p className="text-muted-foreground">Open <a className="underline" href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">aistudio.google.com → Get API key</a> → Create API key → copy → paste here with provider "Google Gemini". Free tier: Google may use the chats to improve its products, so avoid personal data of customers in chat.</p></div>
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <Card>
        <CardHeader><CardTitle className="text-base">Add AI key</CardTitle><CardDescription>Optional. With no key, campaign work runs by itself on your team's Claude plans (see left). Keys are encrypted; when one hits a limit the next is used.</CardDescription></CardHeader>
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
                      {!k.isActive ? "disabled" : cooling ? <span className="text-amber-700 dark:text-amber-300" title={k.lastError ?? ""}>cooling down until {new Date(k.cooldownUntil).toLocaleTimeString()}</span> : <span className="text-emerald-700 dark:text-emerald-300">ready</span>}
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

function NewCampaign() {
  const [mode, setMode] = useState<"form" | "sheet" | null>(null);
  const choices = [
    { k: "chat" as const, icon: <MessageSquare className="h-6 w-6" />, title: "Chat with the assistant", body: "Say it in your own words (Hinglish is fine). Best for one or a few campaigns, edits and questions." },
    { k: "form" as const, icon: <FileText className="h-6 w-6" />, title: "Fill a short form", body: "One campaign. Pick the account and type, fill 6 basics, done." },
    { k: "sheet" as const, icon: <Upload className="h-6 w-6" />, title: "Upload a spreadsheet", body: "Many campaigns at once from CSV or Excel. Every row is checked before anything starts." },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        {choices.map((c) => {
          const active = mode === c.k;
          const inner = (
            <div className={`flex h-full flex-col gap-2 rounded-xl border p-4 text-left transition hover:shadow-sm ${active ? "border-primary ring-2 ring-primary/30" : ""}`}>
              <div className="text-primary">{c.icon}</div>
              <div className="font-medium">{c.title}</div>
              <div className="text-sm text-muted-foreground">{c.body}</div>
            </div>
          );
          return c.k === "chat" ? <Link key={c.k} href="/chat">{inner}</Link> : <button key={c.k} onClick={() => setMode(c.k)}>{inner}</button>;
        })}
      </div>
      {mode === "form" && <BriefForm />}
      {mode === "sheet" && <NewBatch />}
    </div>
  );
}

const FIELD_LABELS: Record<string, [string, string?]> = {
  adAccountId: ["Ad account"], businessName: ["Client / brand name", "e.g. Acme Realty"], product: ["Project or product", "e.g. 3BHK apartments in Baner"],
  landingPageUrl: ["Website page to send people to", "https://…"], dailyBudget: ["Daily budget"], locations: ["Where to show it", "Cities, comma separated, e.g. Pune, Wakad"],
  imageUrls: ["Wide images (links)", "Comma separated image links"], squareImageUrls: ["Square images (links)", "Comma separated image links"], logoUrl: ["Square logo (link)"],
  metaPageId: ["Facebook Page ID"], leadFormId: ["Lead form ID"], pixelId: ["Pixel ID"], merchantCenterId: ["Merchant Center ID"],
  reraQrOnImages: ["RERA QR code is on the images?", "yes / no"], monthlyBudget: ["Monthly budget limit (optional)"],
  appId: ["App ID"], appStore: ["App store", "GOOGLE_APP_STORE or APPLE_APP_STORE"], youtubeVideoUrl: ["YouTube video link"], youtubeFormat: ["YouTube type", "1 skippable, 2 infeed, 3 shorts; none: by the campaign's number (as Demand Gen), else the combined Video views (₹0.40 a view, ₹500 a day)"], totalBudget: ["Campaign total budget", "Whole campaign, with an end date (YouTube types 1-3)"], videoUrls: ["Video links", "Comma separated"],
  vertical: ["Industry", "e.g. real_estate"], reraNumber: ["RERA number"], reraWebsite: ["State RERA website"], audience: ["Who should see it", "e.g. Families looking to upgrade"],
  usps: ["Selling points", "Comma separated, e.g. Near metro, Clubhouse"], offers: ["Offer (only if real)"], phone: ["Phone number"], competitors: ["Competitors", "Comma separated"],
  builderName: ["Builder name", "e.g. Bollineni (used in campaign and ad group names)"], projectName: ["Project name", "e.g. Zion"],
  sublocation: ["Sub-location", "e.g. Sholinganallur (area inside the city)"], propertyType: ["Property type", "residential / commercial / plots"],
  maxCpc: ["Max cost per click", "e.g. 63 (team default for Google Search)"],
  startingPrice: ["Starting price", "Exactly as the client says, e.g. ₹1.25 Cr*"], typology: ["Typology", "e.g. 2 & 3 BHK Apartments"],
  amenities: ["Amenities", "Comma separated, e.g. Clubhouse, Pool, Gym"], nearbyPlaces: ["Nearby places", "Comma separated, e.g. 5 min to metro, Near IT park"],
  whatsappPhone: ["WhatsApp number", "For the WhatsApp button (defaults to the phone number)"],
  officialWebsite: ["Official website", "Optional: the engine finds the builder's own site itself"],
  typologyPrices: ["Price per typology", "One per line, e.g. 3 BHK 2,150 sq.ft ₹4 Cr* (the price asset needs 3)"], market: ["Market", "india (default) / nri / uae"],
  campaignFocus: ["Campaign focus", "brand (default) / competitor (needs 15+ competitor projects)"],
  startDate: ["Start date", "YYYY-MM-DD"], endDate: ["End date", "YYYY-MM-DD"], notes: ["Anything else the AI should know"], language: ["Ad language", "e.g. en, hi"],
};
const BASIC_FIELDS = ["businessName", "product", "landingPageUrl", "dailyBudget", "locations"];
const OPTIONAL_FIELDS = ["builderName", "projectName", "sublocation", "propertyType", "startingPrice", "typology", "amenities", "nearbyPlaces", "whatsappPhone", "officialWebsite", "typologyPrices", "market", "campaignFocus", "maxCpc", "vertical", "reraNumber", "reraWebsite", "reraQrOnImages", "audience", "usps", "offers", "phone", "competitors", "monthlyBudget", "language", "startDate", "endDate", "notes"];
const LIST_FIELDS = new Set(["locations", "imageUrls", "squareImageUrls", "usps", "competitors", "videoUrls", "amenities", "nearbyPlaces"]);

function BriefForm() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data: pb } = useQuery<{ playbooks: Playbook[] }>({ queryKey: ["playbooks"], queryFn: () => api("/playbooks") });
  const { list: accounts } = useAccountMap();
  const [type, setType] = useState("google_search");
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const playbook = pb?.playbooks.find((p) => p.key === type);
  const platform = playbook?.platform ?? (type.startsWith("meta") ? "meta_ads" : "google_ads");
  const myAccounts = accounts.filter((a) => a.platform === platform);
  const account = myAccounts.find((a) => a.id === values.adAccountId);
  const required = (playbook?.requiredBriefFields ?? []).filter((f) => f !== "adAccountId" && !BASIC_FIELDS.includes(f));
  const optional = OPTIONAL_FIELDS.filter((f) => !required.includes(f));
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }));

  const submit = useMutation({
    mutationFn: () => {
      const brief: Record<string, unknown> = { campaignType: type };
      for (const [k, v] of Object.entries(values)) {
        if (!v.trim()) continue;
        // Prices carry commas (₹1,25,00,000; 2,150 sq.ft): that list splits on new lines or ";" instead.
        brief[k] = k === "typologyPrices" ? v.split(/\n|;/).map((x) => x.trim()).filter(Boolean)
          : LIST_FIELDS.has(k) ? v.split(",").map((x) => x.trim()).filter(Boolean) : NUMBER_FIELDS.has(k) ? Number(v.replace(/[^\d.]/g, "")) : v.trim();
      }
      if (account?.currency) brief.currency = account.currency;
      return api("/operations", { method: "POST", body: JSON.stringify({ name: `Form ${new Date().toLocaleString()}`, operations: [{ type: "create", brief }] }) });
    },
    onSuccess: (r: any) => {
      if (r.results[0]?.ok) { setErrors([]); setValues({}); toast({ title: "Started", description: "It is being built PAUSED. You will find it under Home → Being built." }); qc.invalidateQueries({ queryKey: ["agentic-runs"] }); }
      else setErrors(r.results[0]?.errors ?? ["Something is not right. Check the fields."]);
    },
    onError: (e: Error) => setErrors([e.message]),
  });

  const field = (f: string, req: boolean) => {
    const [label, hint] = FIELD_LABELS[f] ?? [f];
    const isBudget = f === "dailyBudget" || f === "monthlyBudget" || f === "maxCpc";
    return (
      <label key={f} className="block text-sm">
        <span className="font-medium">{label}{req ? <span className="text-red-600 dark:text-red-300"> *</span> : null}</span>
        {f === "notes" || f === "typologyPrices" ? <Textarea className="mt-1" rows={f === "typologyPrices" ? 3 : undefined} placeholder={f === "typologyPrices" ? "3 BHK 2,150 sq.ft ₹4 Cr*\n4 BHK 2,900 sq.ft ₹5.5 Cr*" : undefined} value={values[f] ?? ""} onChange={(e) => set(f, e.target.value)} />
          : <div className="relative mt-1">
              {isBudget && <span className="pointer-events-none absolute left-3 top-2 text-sm text-muted-foreground">{account?.currency === "INR" || !account ? "₹" : account.currency}</span>}
              <Input className={isBudget ? "pl-8" : undefined} inputMode={isBudget ? "numeric" : undefined} placeholder={hint ?? ""} value={values[f] ?? ""} onChange={(e) => set(f, e.target.value)} />
            </div>}
      </label>
    );
  };

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">New campaign</CardTitle><CardDescription>It is built PAUSED and checked. Nothing spends until you switch it on in {PLATFORM_NAME[platform]}.</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-sm"><span className="font-medium">Campaign type <span className="text-red-600 dark:text-red-300">*</span></span>
            <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={type} onChange={(e) => { setType(e.target.value); set("adAccountId", ""); }}>
              {(["google_ads", "meta_ads"] as const).filter((pl) => (pb?.playbooks ?? []).some((p) => p.platform === pl)).map((pl) => (
                <optgroup key={pl} label={PLATFORM_NAME[pl]}>
                  {(pb?.playbooks ?? []).filter((p) => p.platform === pl).map((p) => <option key={p.key} value={p.key}>{p.name}{p.status === "beta" ? " (beta)" : ""}</option>)}
                </optgroup>
              ))}
            </select>
            {playbook?.description && <span className="mt-1 block text-xs text-muted-foreground">{playbook.description}</span>}
          </label>
          <label className="block text-sm"><span className="font-medium">Ad account <span className="text-red-600 dark:text-red-300">*</span></span>
            {myAccounts.length ? (
              <select className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm" value={values.adAccountId ?? ""} onChange={(e) => set("adAccountId", e.target.value)}>
                <option value="">Choose…</option>
                {myAccounts.map((a) => <option key={a.id} value={a.id}>{a.name && a.name !== a.id ? `${a.name} · ` : ""}{a.id}{a.currency ? ` · ${a.currency}` : ""}</option>)}
              </select>
            ) : <Input className="mt-1" placeholder={platform === "meta_ads" ? "act_…" : "10-digit customer ID"} value={values.adAccountId ?? ""} onChange={(e) => set("adAccountId", e.target.value)} />}
            {!myAccounts.length && <span className="mt-1 block text-xs text-muted-foreground">No {PLATFORM_NAME[platform]} accounts loaded. Connect it under Setup → Ad accounts, or type the ID.</span>}
          </label>
        </div>
        <div className="grid gap-3 md:grid-cols-2">{BASIC_FIELDS.map((f) => field(f, true))}</div>
        {required.length > 0 && (
          <div className="space-y-3 rounded-lg border p-3">
            <div className="text-sm font-medium">Also needed for {playbook?.name}</div>
            <div className="grid gap-3 md:grid-cols-2">{required.map((f) => field(f, true))}</div>
          </div>
        )}
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer text-sm font-medium">More options (optional): RERA, audience, selling points, dates…</summary>
          <div className="mt-3 grid gap-3 md:grid-cols-2">{optional.map((f) => field(f, false))}</div>
        </details>
        {errors.length > 0 && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
            <b>Please fix:</b><ul className="mt-1 list-disc pl-5">{errors.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
        <Button onClick={() => submit.mutate()} disabled={submit.isPending || !values.adAccountId}><Rocket className="mr-1 h-4 w-4" />{submit.isPending ? "Checking…" : "Build it (paused)"}</Button>
      </CardContent>
    </Card>
  );
}

// ───────────── Campaigns (live + imported) ─────────────

function ImportCampaigns() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { list: accounts } = useAccountMap();
  const { can } = useMyAccess();
  const [sel, setSel] = useState({ platform: can("google_ads") ? "google_ads" : "meta_ads", adAccountId: "" });
  const doImport = useMutation({
    mutationFn: () => api("/import", { method: "POST", body: JSON.stringify(sel) }),
    onSuccess: (r: any) => { toast({ title: `Brought in ${r.imported} campaign(s)` }); qc.invalidateQueries({ queryKey: ["agentic-runs"] }); },
    onError: (e: Error) => toast({ title: "Could not bring them in", description: e.message, variant: "destructive" }),
  });
  const list = accounts.filter((a) => a.platform === sel.platform);
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Bring in campaigns made outside the panel</CardTitle>
        <CardDescription>This already happens by itself when you pick accounts in a chat or submit work. Use it to refresh one account now. Campaigns removed in the ad platform are closed here.</CardDescription></CardHeader>
      <CardContent className="flex flex-col gap-2 sm:flex-row">
        <select className="h-9 rounded-md border bg-background px-2 text-sm" value={sel.platform} onChange={(e) => setSel({ platform: e.target.value, adAccountId: "" })}>
          {can("google_ads") && <option value="google_ads">Google Ads</option>}{can("meta_ads") && <option value="meta_ads">Meta</option>}
        </select>
        <select className="h-9 flex-1 rounded-md border bg-background px-2 text-sm" value={sel.adAccountId} onChange={(e) => setSel({ ...sel, adAccountId: e.target.value })}>
          <option value="">Choose an account…</option>
          {list.map((a) => <option key={a.id} value={a.id}>{a.name && a.name !== a.id ? `${a.name} · ` : ""}{a.id}</option>)}
        </select>
        <Button onClick={() => doImport.mutate()} disabled={doImport.isPending || !sel.adAccountId}>{doImport.isPending ? "Bringing in…" : "Bring in now"}</Button>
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

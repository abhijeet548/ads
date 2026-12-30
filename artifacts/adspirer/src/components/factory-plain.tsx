import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CheckCircle2, ChevronRight, Clock, Hammer, PauseCircle, PlayCircle, Search, Sparkles, XCircle } from "lucide-react";

/**
 * Plain-language building blocks for the Campaign Factory: one status vocabulary, "what happens next" for every
 * state, account names instead of IDs, and campaign types in words. No engine terms (run, kind, stage) on screen.
 */

export interface PlainRun {
  id: string; kind: string; platform: string; campaignType: string; status: string; stage: string; error: string | null;
  brief: any; sourceCampaignId: string | null; createdAt: string; updatedAt: string; campaignName?: string | null;
  adAccountId?: string | null; importedName?: string | null; platformStatus?: string | null; driftAt?: string | null; errorPlain?: any;
  progress?: RunProgress | null;
}
export interface RunProgress { percent: number; step: string; etaSec: number | null; elapsedSec: number; builtSec: number | null; waiting: "ai" | "input" | null }

/** "45 sec", "3 min", "1 hr 5 min". */
export function dur(sec: number): string {
  if (sec < 60) return `${Math.max(1, Math.round(sec))} sec`;
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** Build progress: a bar with the current step and time left while building; "Built in X" when done. */
export function BuildProgress({ p, compact }: { p?: RunProgress | null; compact?: boolean }) {
  if (!p) return null;
  if (p.percent >= 100) return p.builtSec ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><Clock className="h-3 w-3" />Built in {dur(p.builtSec)}</span> : null;
  const left = p.waiting === "input" ? "waiting for your answer" : p.waiting === "ai" ? "waiting for the AI" : p.etaSec ? `about ${dur(p.etaSec)} left` : "";
  return (
    <div className={compact ? "w-full space-y-1" : "w-full space-y-1.5"} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.percent} aria-label="Build progress">
      <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
        <span className="min-w-0 truncate font-medium">{p.step}</span>
        <span className="shrink-0 text-muted-foreground">{p.percent}%{left ? ` · ${left}` : ""} · {dur(p.elapsedSec)} so far</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={`h-full rounded-full transition-all duration-700 ${p.waiting === "input" ? "bg-amber-500" : "bg-primary"}`} style={{ width: `${p.percent}%` }} />
      </div>
    </div>
  );
}
export interface PlainAccount { platform: string; id: string; name?: string; currency?: string; managerName?: string }

export const CHANGE = new Set(["edit", "optimize"]);
export const PLATFORM_NAME: Record<string, string> = { google_ads: "Google Ads", meta_ads: "Meta" };

const TYPE_FALLBACK: Record<string, string> = {
  search: "Search", performance_max: "Performance Max", display: "Display", demand_gen: "Demand Gen", video: "Video / YouTube",
  shopping: "Shopping", app: "App", leads: "Leads", traffic: "Traffic", sales: "Sales", awareness: "Awareness", engagement: "Engagement",
};
export function typeName(r: Pick<PlainRun, "platform" | "campaignType" | "brief">, playbooks?: { key: string; name: string }[]) {
  const key = r.brief?.campaignType;
  const pb = playbooks?.find((p) => p.key === key);
  if (pb) return pb.name;
  const t = String(r.campaignType ?? "").replace(/^(google|meta)_/, "");
  return `${PLATFORM_NAME[r.platform] === "Meta" ? "Meta" : "Google"} ${TYPE_FALLBACK[t] ?? t.replace(/_/g, " ")}`;
}

export function campaignTitle(r: PlainRun) {
  return r.campaignName || r.importedName || [r.brief?.businessName, r.brief?.product].filter(Boolean).join(" — ") || "Untitled campaign";
}

const fmtGoogle = (id: string) => (/^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id);
export function accountLabel(id: string | null | undefined, platform: string, accounts: Map<string, PlainAccount>) {
  if (!id) return PLATFORM_NAME[platform] ?? platform;
  const clean = platform === "google_ads" ? id.replace(/-/g, "") : id;
  const a = accounts.get(`${platform}:${clean}`);
  const shown = platform === "google_ads" ? fmtGoogle(clean) : clean;
  const name = a?.name && a.name.replace(/[-\s]/g, "") !== clean && a.name !== clean ? a.name : null;
  return name ? `${name} (${shown})` : `${PLATFORM_NAME[platform] ?? platform} ${shown}`;
}

export function useAccountMap() {
  const { data } = useQuery<{ accounts: PlainAccount[] }>({
    queryKey: ["chat-accounts"], staleTime: 300_000,
    queryFn: async () => { const r = await fetch("/api/assistant/accounts", { credentials: "include" }); return r.ok ? r.json() : { accounts: [] }; },
  });
  return useMemo(() => {
    const m = new Map<string, PlainAccount>();
    for (const a of data?.accounts ?? []) m.set(`${a.platform}:${a.platform === "google_ads" ? a.id.replace(/-/g, "") : a.id}`, a);
    return { map: m, list: data?.accounts ?? [] };
  }, [data]);
}

export function money(amount: number, currency?: string | null): string {
  const n = Math.round(Number(amount) || 0);
  try { if (currency) return new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(n); } catch { /* unknown code */ }
  return `${n.toLocaleString("en-IN")}${currency ? ` ${currency}` : ""}`;
}

/** Groups used by the Home cards and the list filters. */
export type Group = "needs_you" | "building" | "live" | "closed" | "discarded";
/** A live campaign the optimiser is working on keeps showing as live (the engine marks it busy meanwhile). */
const optimising = (r: PlainRun) => !CHANGE.has(r.kind) && r.stage === "optimize" && ["queued", "running", "awaiting_brain"].includes(r.status);
export function groupOf(r: PlainRun): Group {
  if (r.status === "discarded") return "discarded";
  if (optimising(r)) return "live";
  if (["needs_input", "failed", "awaiting_review"].includes(r.status)) return "needs_you";
  if (["queued", "running", "awaiting_brain", "approved"].includes(r.status)) return "building";
  if (["live", "applied"].includes(r.status)) return "live";
  return "closed";
}

type Tone = "amber" | "red" | "blue" | "violet" | "green" | "gray";
const TONE: Record<Tone, string> = {
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
  red: "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300",
  blue: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  violet: "bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  gray: "bg-muted text-muted-foreground",
};

/** One plain status + the next step for a person. */
export function plainStatus(r: PlainRun): { label: string; tone: Tone; next: string; icon: ReactNode } {
  const change = CHANGE.has(r.kind);
  const where = PLATFORM_NAME[r.platform] ?? "the ad account";
  const ps = String(r.platformStatus ?? "").toUpperCase();
  if (optimising(r)) return { label: "Live · being optimised", tone: "green", next: r.status === "awaiting_brain" ? "Live. The optimiser is waiting for the AI to suggest improvements (click “Do it now” at the top). Suggestions come to you for OK." : "Live. The optimiser is looking at the numbers; suggestions come to you for OK.", icon: <Sparkles className="h-4 w-4" /> };
  switch (r.status) {
    case "queued": return { label: "Starting", tone: "blue", next: "In line to start. Nothing to do.", icon: <Clock className="h-4 w-4" /> };
    case "running": return { label: change ? "Preparing change" : "Being built", tone: "blue", next: change ? "The system is preparing the change. Nothing to do." : "The system is planning and building it (PAUSED). This takes a few minutes.", icon: <Hammer className="h-4 w-4" /> };
    case "awaiting_brain": return { label: "Waiting for AI", tone: "violet", next: "Waiting for the AI to write the plan and ads. Click “Do it now” at the top of the Campaigns page.", icon: <Sparkles className="h-4 w-4" /> };
    case "needs_input": return { label: "Needs your input", tone: "amber", next: "Something is missing or needs a decision. Open it to see what.", icon: <AlertTriangle className="h-4 w-4" /> };
    case "awaiting_review": return change
      ? { label: "Change ready", tone: "amber", next: "A change is ready. Check it and click Apply, or reject it.", icon: <AlertTriangle className="h-4 w-4" /> }
      : { label: "Ready · paused", tone: "amber", next: `Built and PAUSED. Check it, then switch it on yourself in ${where}.`, icon: <PauseCircle className="h-4 w-4" /> };
    case "approved": return { label: "Applying", tone: "blue", next: "Your approved change is being applied.", icon: <Hammer className="h-4 w-4" /> };
    case "live":
      if (r.kind === "import") return ps === "ENABLED" || ps === "ACTIVE"
        ? { label: `On in ${where}`, tone: "green", next: "Made outside the panel; managed and optimised here.", icon: <PlayCircle className="h-4 w-4" /> }
        : { label: `Paused in ${where}`, tone: "gray", next: "Made outside the panel; paused there. You can still edit it here.", icon: <PauseCircle className="h-4 w-4" /> };
      return { label: "Live", tone: "green", next: "Running. The optimiser checks it and suggests changes for your OK.", icon: <PlayCircle className="h-4 w-4" /> };
    case "applied": return { label: "Change applied", tone: "green", next: "This change is in the ad account.", icon: <CheckCircle2 className="h-4 w-4" /> };
    case "failed": return { label: "Problem", tone: "red", next: "Something went wrong. Open it to see why, then retry.", icon: <XCircle className="h-4 w-4" /> };
    case "rejected": return { label: "Rejected", tone: "gray", next: "Not used.", icon: <XCircle className="h-4 w-4" /> };
    case "discarded": return { label: "Discarded", tone: "gray", next: `${r.error ?? "Discarded"}. Open it and press Restore to continue building it.`, icon: <XCircle className="h-4 w-4" /> };
    case "cancelled": return { label: "Closed", tone: "gray", next: r.error ?? "Stopped.", icon: <XCircle className="h-4 w-4" /> };
    default: return { label: r.status.replace(/_/g, " "), tone: "gray", next: "", icon: null };
  }
}

export function StatusPill({ run }: { run: PlainRun }) {
  const s = plainStatus(run);
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[s.tone]}`}>{s.label}</span>;
}

/** The three cards at the top of Home. */
export function SummaryCards({ runs, onPick }: { runs: PlainRun[]; onPick: (g: Group) => void }) {
  const main = runs.filter((r) => !CHANGE.has(r.kind) || groupOf(r) !== "live");
  const count = (g: Group) => main.filter((r) => groupOf(r) === g).length;
  // The third card must not call paused or brought-in campaigns "live": say what they really are.
  const inAccounts = main.filter((r) => groupOf(r) === "live");
  const isOn = (r: PlainRun) => ["ENABLED", "ACTIVE"].includes(String(r.platformStatus ?? "").toUpperCase()) || (r.kind !== "import" && r.status === "live");
  const on = inAccounts.filter(isOn).length;
  const builtHere = inAccounts.filter((r) => r.kind !== "import").length;
  const liveHint = inAccounts.length === 0 ? "Nothing yet"
    : `${on} running · ${inAccounts.length - on} paused · ${builtHere ? `${builtHere} built here` : "all brought in from your accounts"}`;
  const cards: { g: Group; title: string; hint: string; cls: string; icon: ReactNode }[] = [
    { g: "needs_you", title: "Needs you", hint: "Check, decide or fix", cls: "border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30", icon: <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-300" /> },
    { g: "building", title: "Being built", hint: "Nothing to do, just wait", cls: "border-blue-200 bg-blue-50 dark:border-blue-900 dark:bg-blue-950/30", icon: <Hammer className="h-5 w-5 text-blue-600 dark:text-blue-300" /> },
    { g: "live", title: "In your ad accounts", hint: liveHint, cls: "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30", icon: <PlayCircle className="h-5 w-5 text-emerald-600 dark:text-emerald-300" /> },
  ];
  return (
    <div className="grid grid-cols-3 gap-2 sm:gap-3">
      {cards.map((c) => (
        <button key={c.g} onClick={() => onPick(c.g)} className={`flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left transition hover:shadow-sm sm:flex-row sm:items-center sm:gap-3 sm:p-4 ${c.cls}`}>
          <span className="hidden sm:block">{c.icon}</span>
          <div className="order-2 min-w-0 flex-1 sm:order-none">
            <div className="text-xs font-medium sm:text-sm">{c.title}</div>
            <div className="hidden text-xs text-muted-foreground sm:block">{c.hint}</div>
          </div>
          <div className="order-1 text-2xl font-semibold tabular-nums sm:order-none sm:text-3xl">{count(c.g)}</div>
        </button>
      ))}
    </div>
  );
}

/** One row of a campaign list: name, account, type, budget, status and the next step. */
/** Google account ids Google has suspended (from Account status; shared cache, refreshed every 10 min). */
export function useSuspendedAccounts(): Set<string> {
  const { data } = useQuery<{ inUseProblems?: { accountId: string; status: string }[] }>({
    queryKey: ["account-status"],
    queryFn: () => fetch("/api/agentic/account-status", { credentials: "include" }).then((r) => r.json()),
    staleTime: 10 * 60_000,
  });
  return new Set((data?.inUseProblems ?? []).filter((a) => a.status === "SUSPENDED").map((a) => a.accountId));
}

export function CampaignRow({ run, accounts, playbooks, pendingChanges, onOpen }: {
  run: PlainRun; accounts: Map<string, PlainAccount>; playbooks?: { key: string; name: string }[]; pendingChanges?: number; onOpen: (id: string) => void;
}) {
  const s = plainStatus(run);
  const suspended = useSuspendedAccounts().has(String(run.adAccountId ?? "").replace(/-/g, ""));
  const budget = run.brief?.dailyBudget ? `${money(run.brief.dailyBudget, run.brief.currency)}/day` : null;
  const kindNote = run.kind === "edit" ? "Edit" : run.kind === "optimize" ? "Optimisation" : null;
  return (
    <li>
      <button onClick={() => onOpen(run.id)} className="flex w-full items-start gap-3 rounded-lg border bg-card p-3 text-left transition hover:bg-muted/50">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium leading-snug break-words">{kindNote ? `${kindNote}: ` : ""}{campaignTitle(run)}</span>
            <StatusPill run={run} />
            {!!pendingChanges && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">{pendingChanges} change{pendingChanges > 1 ? "s" : ""} waiting</span>}
            {run.driftAt && <span className="text-xs text-amber-700 dark:text-amber-400" title="Someone changed it directly in the ad platform">changed outside the panel</span>}
            {suspended && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800 dark:bg-red-950/60 dark:text-red-300">Account suspended</span>}
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground break-words">
            {[typeName(run, playbooks), accountLabel(run.adAccountId, run.platform, accounts), budget].filter(Boolean).join(" · ")}
          </div>
          <div className={`mt-1 text-xs ${s.tone === "red" ? "text-red-700 dark:text-red-400" : s.tone === "amber" ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground"}`}>
            {suspended ? <span className="text-red-700 dark:text-red-400">Google suspended this ad account: it cannot run until Google lifts it (Appeals helps ask Google to lift it). Remove it with "Don't use it" if not needed.</span>
              : run.status === "needs_input" || run.status === "failed" ? (run.errorPlain?.plain ?? run.error?.slice(0, 160) ?? s.next) : s.next}
          </div>
          {run.progress && <div className="mt-1.5"><BuildProgress p={run.progress} compact /></div>}
        </div>
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}

/** Search + account + group filters for the campaign list. */
export function useCampaignFilters(runs: PlainRun[], accounts: Map<string, PlainAccount>, initial: Group | "all" = "all") {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState<Group | "all">(initial);
  const [acct, setAcct] = useState("all");
  const shown = runs.filter((r) => {
    if (group === "all" ? ["closed", "discarded"].includes(groupOf(r)) : groupOf(r) !== group) return false;
    if (acct !== "all" && `${r.platform}:${String(r.adAccountId ?? "").replace(/-/g, "")}` !== acct) return false;
    if (q.trim()) {
      const hay = `${campaignTitle(r)} ${r.brief?.businessName ?? ""} ${r.brief?.product ?? ""} ${accountLabel(r.adAccountId, r.platform, accounts)}`.toLowerCase();
      if (!q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });
  const acctOptions = [...new Set(runs.map((r) => `${r.platform}:${String(r.adAccountId ?? "").replace(/-/g, "")}`).filter((k) => !k.endsWith(":")))];
  const bar = (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="relative flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input className="pl-8" placeholder="Search by project, client or account" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <select className="h-9 rounded-md border bg-background px-2 text-sm" value={acct} onChange={(e) => setAcct(e.target.value)}>
        <option value="all">All accounts</option>
        {acctOptions.map((k) => { const [p, id] = k.split(":"); return <option key={k} value={k}>{accountLabel(id, p, accounts)}</option>; })}
      </select>
      <div className="flex flex-wrap gap-1">
        {([["all", "All open"], ["needs_you", "Needs you"], ["building", "Being built"], ["live", "In ad accounts"], ["closed", "Closed"], ["discarded", "Discarded"]] as const).map(([g, l]) => (
          <Button key={g} size="sm" variant={group === g ? "default" : "outline"} onClick={() => setGroup(g)}>{l}</Button>
        ))}
      </div>
    </div>
  );
  return { shown, bar, setGroup, group };
}

// ───────────── Plain view of what will run ─────────────

const BIDDING: Record<string, string> = {
  MAXIMIZE_CLICKS: "Get as many clicks as possible for the budget (best for new accounts)",
  MAXIMIZE_CONVERSIONS: "Get as many leads/sales as possible for the budget",
  TARGET_CPA: "Aim for a set cost per lead", TARGET_ROAS: "Aim for a set return on ad spend", MANUAL_CPC: "You set the price per click",
};
const MATCH: Record<string, string> = { EXACT: "exact", PHRASE: "phrase", BROAD: "broad" };
const ACTION: Record<string, string> = {
  google_add_negative_keywords: "Block these search words", google_pause_ad_group: "Pause an ad group", google_pause_ad: "Pause an ad",
  google_update_campaign: "Change campaign name or budget", google_add_keywords: "Add keywords", google_update_rsa: "Rewrite ad headlines / texts",
  google_add_sitelinks: "Add sitelinks", google_add_callout_extensions: "Add callouts", meta_pause_ad: "Pause a Meta ad", meta_pause_ad_set: "Pause a Meta ad set",
  meta_update_ad_set: "Change a Meta ad set budget", meta_update_ad_set_budget_or_schedule: "Change a Meta ad set budget or end date",
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div className="space-y-1.5"><div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</div>{children}</div>;
}
function Chips({ items }: { items: string[] }) {
  return <div className="flex flex-wrap gap-1.5">{items.map((x, i) => <span key={i} className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs">{x}</span>)}</div>;
}
const human = (k: string) => k.replace(/Micros$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Any value as readable text: lists become chips, objects become label → value (for specs we do not know in detail). */
function Generic({ value, currency, depth = 0 }: { value: unknown; currency?: string; depth?: number }): ReactNode {
  if (value == null || value === "") return <span className="text-muted-foreground">—</span>;
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v !== "object")) return <Chips items={value.map(String)} />;
    return <div className="space-y-2">{value.map((v, i) => <div key={i} className="rounded-md border p-2"><Generic value={v} currency={currency} depth={depth + 1} /></div>)}</div>;
  }
  if (typeof value === "object") {
    return (
      <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[minmax(120px,auto)_1fr]">
        {Object.entries(value as Record<string, unknown>).filter(([k]) => !/^(id|.*Id|.*Ids)$/.test(k) || depth > 2).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{human(k)}</dt>
            <dd className="min-w-0 break-words">{/Micros$/.test(k) && typeof v === "number" ? money(v / 1_000_000, currency) : <Generic value={v} currency={currency} depth={depth + 1} />}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <>{String(value)}</>;
}

export function PlainSpec({ spec, brief }: { spec: any; brief: any }) {
  if (!spec) return <p className="text-sm text-muted-foreground">Not written yet. It appears here once the AI has planned the campaign.</p>;
  const cur = brief?.currency;
  const adGroups: any[] = Array.isArray(spec.adGroups) ? spec.adGroups : [];
  const known = new Set(["campaignName", "biddingStrategy", "targetCpaMicros", "locationIds", "adGroups", "sitelinks", "callouts", "structuredSnippet", "negativeKeywords"]);
  const rest = Object.fromEntries(Object.entries(spec).filter(([k]) => !known.has(k)));
  return (
    <div className="space-y-4">
      <div className="grid gap-2 rounded-lg border bg-muted/30 p-3 text-sm sm:grid-cols-2">
        {spec.campaignName && <div><span className="text-muted-foreground">Name in the ad account: </span><b className="break-words">{spec.campaignName}</b></div>}
        {brief?.dailyBudget && <div><span className="text-muted-foreground">Budget: </span><b>{money(brief.dailyBudget, cur)}/day</b> ≈ {money(brief.dailyBudget * 30.4, cur)}/month</div>}
        {brief?.locations?.length > 0 && <div><span className="text-muted-foreground">Where: </span>{brief.locations.join(", ")}</div>}
        {spec.biddingStrategy && <div><span className="text-muted-foreground">Bidding: </span>{BIDDING[spec.biddingStrategy] ?? spec.biddingStrategy}{spec.targetCpaMicros ? ` (${money(spec.targetCpaMicros / 1e6, cur)} per lead)` : ""}</div>}
        {brief?.landingPageUrl && <div className="sm:col-span-2 break-all"><span className="text-muted-foreground">People land on: </span><a className="underline" href={brief.landingPageUrl} target="_blank" rel="noreferrer">{brief.landingPageUrl}</a></div>}
      </div>
      {adGroups.length > 0 && (
        <Section title={`Ad groups (${adGroups.length}) — each one is a topic with its own keywords and ad`}>
          <div className="space-y-3">
            {adGroups.map((g, i) => (
              <details key={i} open={i === 0} className="rounded-lg border p-3">
                <summary className="cursor-pointer font-medium">{g.name} <span className="text-xs font-normal text-muted-foreground">· {(g.keywords ?? []).length} keywords{g.cpcBidMicros ? ` · up to ${money(g.cpcBidMicros / 1e6, cur)} per click` : ""}</span></summary>
                <div className="mt-3 space-y-3">
                  {g.keywords?.length > 0 && <Section title="Shows when people search for"><Chips items={g.keywords.map((k: any) => typeof k === "string" ? k : `${k.text} (${MATCH[k.matchType] ?? k.matchType})`)} /></Section>}
                  {g.rsa?.headlines?.length > 0 && <Section title={`Headlines (${g.rsa.headlines.length}) — Google mixes them`}><Chips items={g.rsa.headlines} /></Section>}
                  {g.rsa?.descriptions?.length > 0 && <Section title="Ad texts"><ul className="list-disc space-y-0.5 pl-5 text-sm">{g.rsa.descriptions.map((d: string, j: number) => <li key={j}>{d}</li>)}</ul></Section>}
                  {Object.keys(g).some((k) => !["name", "keywords", "rsa", "cpcBidMicros"].includes(k)) && <Generic value={Object.fromEntries(Object.entries(g).filter(([k]) => !["name", "keywords", "rsa", "cpcBidMicros"].includes(k)))} currency={cur} />}
                </div>
              </details>
            ))}
          </div>
        </Section>
      )}
      {spec.sitelinks?.length > 0 && (
        <Section title="Sitelinks — extra links under the ad">
          <ul className="grid gap-2 sm:grid-cols-2">{spec.sitelinks.map((s: any, i: number) => (
            <li key={i} className="rounded-md border p-2 text-sm"><div className="font-medium">{s.linkText}</div><div className="text-xs text-muted-foreground">{[s.description1, s.description2].filter(Boolean).join(" · ")}</div><div className="truncate text-xs text-blue-700 dark:text-blue-400">{s.finalUrl}</div></li>
          ))}</ul>
        </Section>
      )}
      {spec.callouts?.length > 0 && <Section title="Callouts — short highlights"><Chips items={spec.callouts} /></Section>}
      {spec.structuredSnippet?.values?.length > 0 && <Section title={`Snippet — ${spec.structuredSnippet.header}`}><Chips items={spec.structuredSnippet.values} /></Section>}
      {spec.negativeKeywords?.length > 0 && <Section title="Never show for these searches"><Chips items={spec.negativeKeywords} /></Section>}
      {Object.keys(rest).length > 0 && <Section title="Other settings"><Generic value={rest} currency={cur} /></Section>}
    </div>
  );
}

export function PlainProposal({ spec, currency }: { spec: any; currency?: string }) {
  const actions: any[] = spec?.actions ?? [];
  if (!actions.length) return <p className="text-sm text-muted-foreground">No change proposed yet.</p>;
  return (
    <div className="space-y-3">
      {spec.summary && <p className="rounded-lg border bg-muted/30 p-3 text-sm">{spec.summary}</p>}
      <ol className="space-y-2">
        {actions.map((a, i) => (
          <li key={i} className="rounded-lg border p-3 text-sm">
            <div className="font-medium">{i + 1}. {ACTION[a.tool] ?? human(a.tool)}</div>
            {a.reason && <div className="text-muted-foreground">Why: {a.reason}</div>}
            <div className="mt-2"><Generic value={a.args} currency={currency} /></div>
          </li>
        ))}
      </ol>
    </div>
  );
}

const STAGE_NAME: Record<string, string> = { strategize: "Planning", research: "Research", compose: "Writing the ads", validate: "Checking", build: "Building", review: "Review", go_live: "Applying", optimize: "Optimising", edit: "Preparing change", sync: "Checking the ad account", heal: "Fixing", done: "Done" };
export function PlainTimeline({ events }: { events: any[] }) {
  const shown = events.filter((e) => e.type !== "tool_call");
  return (
    <ol className="relative space-y-3 border-l pl-4">
      {shown.slice(-40).map((e) => (
        <li key={e.id} className="text-sm">
          <span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-background ${e.type === "error" ? "bg-red-500" : e.type === "drift" ? "bg-amber-500" : "bg-primary"}`} />
          <div className="text-xs text-muted-foreground">{new Date(e.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {STAGE_NAME[e.stage] ?? e.stage}</div>
          <div className={e.type === "error" ? "text-red-700 dark:text-red-400" : ""}>{e.plain?.plain ?? e.message}</div>
        </li>
      ))}
    </ol>
  );
}

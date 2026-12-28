import { askConfirm, askText } from "@/components/ask";
import { useMyAccess } from "@/components/my-access";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { MappingEditor, SheetRows, type SheetField } from "@/components/sheet-mapping";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, RefreshCw, Search, Upload, Users } from "lucide-react";

/**
 * What a chat works on, chosen when it starts:
 *  - Accounts: one or more ad accounts (searchable checkbox list; one tick = single account).
 *  - Bulk sheet: a CSV/Excel, checked row by row by the system before anything is built.
 * The server enforces it: the assistant cannot touch other accounts.
 */

export interface ScopeAccount { platform: "google_ads" | "meta_ads"; id: string; name?: string; currency?: string }
export interface ChatScope { mode: "accounts" | "bulk"; accounts: ScopeAccount[]; bulk?: { fileId: string; name: string; rows: number } }
interface WorkspaceAccount extends ScopeAccount { manager?: string; managerName?: string; isTest?: boolean }
interface SheetRow { row: number; ok: boolean; errors: string[]; summary: string; account?: string; platform?: string }

const MAX = 50;

async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/assistant${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

const fmtId = (a: ScopeAccount) => a.platform === "google_ads" && /^\d{10}$/.test(a.id) ? `${a.id.slice(0, 3)}-${a.id.slice(3, 6)}-${a.id.slice(6)}` : a.id;
/** The account's own name, or null when it is only its number ("Account 123…" / the ID itself). */
const realName = (a: ScopeAccount) => {
  const n = (a.name ?? "").trim(); const digits = n.replace(/\D/g, "");
  return !n || digits === a.id.replace(/\D/g, "") || /^account \d+$/i.test(n) ? null : n;
};
const platLabel = (p: string) => (p === "meta_ads" ? "Meta" : "Google");

const TEMPLATE = `operation,runId,instruction,campaignType,adAccountId,businessName,product,landingPageUrl,dailyBudget,currency,locations,vertical,reraNumber,reraWebsite,builderName,projectName,sublocation,propertyType,maxCpc,audience,usps,offers,phone,imageUrls,squareImageUrls,logoUrl,metaPageId,leadFormId,allowDuplicate,notes,startingPrice,typology,amenities,nearbyPlaces,whatsappPhone,market,typologyPrices
create,,,google_search,1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,2000,INR,Pune,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Acme,Baner Heights,Baner,residential,63,Families upgrading to bigger flats,Near metro|Clubhouse,Zero brokerage,+919800000000,,,,,,,,₹1.2 Cr*,3 BHK Apartments,Clubhouse|Pool|Gym,Near metro|Near IT park,+919800000000,india,3 BHK 1850 sq.ft ₹1.2 Cr*|3 BHK 2100 sq.ft ₹1.4 Cr*|4 BHK 2600 sq.ft ₹1.9 Cr*
create,,,meta_leads,act_1234567890,Acme Realty,3BHK apartments in Baner Pune,https://acme.example/baner,1500,INR,Pune|Pimpri,real_estate,P52100012345,https://maharera.maharashtra.gov.in,Acme,Baner Heights,Baner,residential,,Families 28-50,Near metro,Site visit offer,,,https://acme.example/square.jpg,,123456789,987654321,,,₹1.2 Cr*,3 BHK Apartments,Clubhouse|Pool|Gym,Near metro|Near IT park,+919800000000,india
edit,PUT-RUN-ID-HERE,Raise daily budget by 20% and add negative keywords for rentals,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
optimize,PUT-RUN-ID-HERE,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,`;

function downloadTemplate(can: (p: string) => boolean) {
  // Sample rows only for the platforms this person may use.
  const csv = TEMPLATE.split("\n").filter((l) => !(l.includes(",google_search,") && !can("google_ads")) && !(l.includes(",meta_leads,") && !can("meta_ads"))).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = "digital-rubix-bulk-template.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Full-panel chooser shown before the first message (and from the Accounts button). */
export function ScopePicker({ sessionId, current, onDone, onCancel }: { sessionId: string; current?: ChatScope | null; onDone: () => void; onCancel?: () => void }) {
  const [mode, setMode] = useState<"accounts" | "bulk">(current?.mode === "bulk" ? "bulk" : "accounts");
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <div>
        <h2 className="text-lg font-semibold">What are we working on in this chat?</h2>
        <p className="text-sm text-muted-foreground">Pick the ad accounts first. The assistant works only on these accounts and checks their live campaigns before suggesting anything, so nothing is duplicated or mixed up.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <button onClick={() => setMode("accounts")} className={`rounded-lg border p-3 text-left ${mode === "accounts" ? "border-blue-500 ring-2 ring-blue-500/30" : "hover:bg-muted/50"}`}>
          <div className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4" /> Accounts</div>
          <div className="mt-0.5 text-xs text-muted-foreground">One or more accounts (up to {MAX}). New campaigns, rebuilds, edits, optimisation, reports.</div>
        </button>
        <button onClick={() => setMode("bulk")} className={`rounded-lg border p-3 text-left ${mode === "bulk" ? "border-blue-500 ring-2 ring-blue-500/30" : "hover:bg-muted/50"}`}>
          <div className="flex items-center gap-2 font-semibold"><FileSpreadsheet className="h-4 w-4" /> Bulk sheet</div>
          <div className="mt-0.5 text-xs text-muted-foreground">Upload a CSV or Excel, one row per campaign (up to 500). Every row is checked before anything is built.</div>
        </button>
      </div>
      {mode === "accounts"
        ? <AccountChooser sessionId={sessionId} initial={current?.mode === "accounts" ? current.accounts : []} onDone={onDone} onCancel={onCancel} />
        : <SheetUpload sessionId={sessionId} onDone={onDone} onCancel={onCancel} />}
    </div>
  );
}

function AccountChooser({ sessionId, initial, onDone, onCancel }: { sessionId: string; initial: ScopeAccount[]; onDone: () => void; onCancel?: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [plat, setPlat] = useState<"all" | "google_ads" | "meta_ads">("all");
  const [sel, setSel] = useState<Map<string, ScopeAccount>>(() => new Map(initial.map((a) => [`${a.platform}:${a.id}`, a])));
  const [fresh, setFresh] = useState(false);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["chat-accounts", fresh],
    queryFn: () => api<{ accounts: WorkspaceAccount[]; warnings?: string[]; managers?: { id: string; name: string; managerName?: string }[] }>(`/accounts${fresh ? "?fresh=1" : ""}`),
    staleTime: 5 * 60_000,
  });
  const all = data?.accounts ?? [];
  const myAccess = useMyAccess();
  // Only the platforms this person may use (server already filters the accounts too).
  const plats = (["google_ads", "meta_ads"] as const).filter((p) => myAccess.can(p));
  const shown = useMemo(() => {
    const words = q.toLowerCase().replace(/-/g, "").split(/\s+/).filter(Boolean);
    return all.filter((a) => (plat === "all" || a.platform === plat) &&
      words.every((w) => `${a.name ?? ""} ${a.id} ${a.managerName ?? ""}`.toLowerCase().replace(/-/g, "").includes(w)));
  }, [all, q, plat]);
  const groups = useMemo(() => {
    const m = new Map<string, WorkspaceAccount[]>();
    for (const a of shown.slice(0, 400)) {
      const g = `${platLabel(a.platform)}${a.managerName ? ` · ${a.managerName}` : ""}`;
      m.set(g, [...(m.get(g) ?? []), a]);
    }
    return [...m.entries()];
  }, [shown]);
  const key = (a: ScopeAccount) => `${a.platform}:${a.id}`;
  const toggle = (a: WorkspaceAccount) => setSel((s) => {
    const n = new Map(s);
    if (n.has(key(a))) n.delete(key(a));
    else { if (n.size >= MAX) { toast({ title: `At most ${MAX} accounts per chat`, description: "For more, use Bulk sheet mode." }); return s; } n.set(key(a), { platform: a.platform, id: a.id, name: a.name, currency: a.currency }); }
    return n;
  });
  const addGroup = (list: WorkspaceAccount[]) => setSel((s) => {
    const n = new Map(s);
    for (const a of list) { if (n.size >= MAX) break; n.set(key(a), { platform: a.platform, id: a.id, name: a.name, currency: a.currency }); }
    if (list.some((a) => !n.has(key(a)))) toast({ title: `Stopped at ${MAX} accounts`, description: "For more, use Bulk sheet mode." });
    return n;
  });
  const save = useMutation({
    mutationFn: () => api(`/sessions/${sessionId}/scope`, { method: "PUT", body: JSON.stringify({ accounts: [...sel.values()] }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); qc.invalidateQueries({ queryKey: ["chat-sessions"] }); onDone(); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Search by account name, ID or manager…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus={!("ontouchstart" in window)} />
        </div>
        <div className="flex gap-1">
          {plats.length > 1 && (["all", ...plats] as const).map((p) => (
            <Button key={p} size="sm" variant={plat === p ? "default" : "outline"} onClick={() => setPlat(p)}>{p === "all" ? "All" : platLabel(p)}</Button>
          ))}
          <Button size="sm" variant="ghost" title={`Reload accounts from ${myAccess.platformsText}`} aria-label="Reload accounts" onClick={() => { setFresh(true); refetch(); }} disabled={isFetching}><RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} /></Button>
        </div>
      </div>

      {(data?.warnings ?? []).map((w, i) => (
        <div key={i} className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>{w} <Link href="/connections" className="underline">Connections</Link></span>
        </div>
      ))}
      {sel.size > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {[...sel.values()].map((a) => (
            <Badge key={key(a)} variant="secondary" className="gap-1 pr-1">
              {platLabel(a.platform)} · {realName(a) ?? fmtId(a)}
              <button className="rounded px-1 hover:bg-muted" onClick={() => setSel((s) => { const n = new Map(s); n.delete(key(a)); return n; })} aria-label="Remove">×</button>
            </Badge>
          ))}
        </div>
      )}

      <div className="max-h-[45dvh] overflow-y-auto rounded-lg border">
        {isLoading && <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading your ad accounts…</div>}
        {error && <div className="p-4 text-sm text-red-600 dark:text-red-300">{(error as Error).message}</div>}
        {!isLoading && !error && !all.length && <div className="p-4 text-sm">No ad accounts connected yet. {myAccess.access ? <>Ask the account owner to give you access on the Team page.</> : <><Link href="/connections" className="underline">Connect {myAccess.platformsOr}</Link> first.</>}</div>}
        {!isLoading && all.length > 0 && !shown.length && (() => {
          // A searched number that is a Google manager account (MCC): say so, instead of "no match".
          const d = q.replace(/\D/g, "");
          const m = d.length >= 4 ? (data?.managers ?? []).filter((x) => x.id.includes(d) || x.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 3) : [];
          if (!m.length) return <div className="p-4 text-sm text-muted-foreground">No account matches “{q}”.</div>;
          return (
            <div className="space-y-2 p-4 text-sm">
              {m.map((x) => (
                <p key={x.id}><b>{x.id.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3")}</b>{x.name && x.name.replace(/\D/g, "") !== x.id ? ` (${x.name})` : ""} is a Google <b>manager account</b> (MCC){x.managerName ? ` under ${x.managerName}` : ""}. Google makes campaigns only in normal ad accounts, so it is not in this list.</p>
              ))}
              <p className="text-muted-foreground">To run campaigns there: in Google Ads open the manager account → Accounts → <b>+</b> → create (or link) a normal ad account, then come back and press refresh here. The ad accounts under it show up in this list.</p>
            </div>
          );
        })()}
        {groups.map(([g, list]) => (
          <div key={g}>
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b bg-muted/80 px-3 py-1.5 text-xs font-semibold backdrop-blur">
              <span className="truncate">{g} <span className="font-normal text-muted-foreground">({list.length})</span></span>
              <button className="tap relative shrink-0 text-blue-600 hover:underline dark:text-blue-400" onClick={() => addGroup(list)}>Select all</button>
            </div>
            {list.map((a) => (
              <label key={key(a)} className="flex cursor-pointer items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0 hover:bg-muted/40">
                <Checkbox checked={sel.has(key(a))} onCheckedChange={() => toggle(a)} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{realName(a) ?? fmtId(a)}</span>
                  <span className="block text-xs text-muted-foreground">{realName(a) ? `${fmtId(a)} · ` : ""}{a.currency ?? ""}{a.isTest ? " · test account" : ""}</span>
                </span>
              </label>
            ))}
          </div>
        ))}
        {shown.length > 400 && <div className="p-3 text-center text-xs text-muted-foreground">Showing the first 400 of {shown.length}. Type to narrow the list.</div>}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted-foreground">{sel.size} selected · max {MAX}</span>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
        <Button onClick={() => save.mutate()} disabled={!sel.size || save.isPending}>
          {save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Start with {sel.size || "…"} account{sel.size === 1 ? "" : "s"}
        </Button>
      </div>
    </div>
  );
}

async function uploadFile(f: File): Promise<{ fileId: string }> {
  const res = await fetch("/api/assistant/files", {
    method: "POST", credentials: "include",
    headers: { "Content-Type": f.type || (f.name.endsWith(".csv") ? "text/csv" : "application/octet-stream"), "X-File-Name": encodeURIComponent(f.name) }, body: f,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body.file;
}

function SheetUpload({ sessionId, onDone, onCancel }: { sessionId: string; onDone: () => void; onCancel?: () => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const myAccess = useMyAccess();
  const [busy, setBusy] = useState(false);
  async function pick(f?: File) {
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) { toast({ title: "File is over 10 MB", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const up = await uploadFile(f);
      await api(`/sessions/${sessionId}/bulk`, { method: "POST", body: JSON.stringify({ fileId: up.fileId }) });
      qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); qc.invalidateQueries({ queryKey: ["chat-sessions"] }); qc.invalidateQueries({ queryKey: ["chat-bulk", sessionId] });
      onDone();
    } catch (e) { toast({ title: "Sheet not accepted", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Download the template and fill one row per campaign. <b>operation</b> = create (default), edit, optimize or import. Lists (cities, images) are separated with <code>|</code>.</li>
        <li>Put the client account in <b>adAccountId</b> ({[myAccess.can("google_ads") && "Google 10 digits", myAccess.can("meta_ads") && "Meta act_…"].filter(Boolean).join(", ")}). Budgets are per day in the account's currency.</li>
        <li>Upload it. The system checks every row (account, currency, required fields, duplicates in the account and the Factory) and shows what is ready.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => downloadTemplate(myAccess.can)}><Download className="mr-1 h-4 w-4" /> Template (CSV)</Button>
        <Button onClick={() => input.current?.click()} disabled={busy}>{busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}{busy ? "Checking rows…" : "Upload CSV or Excel"}</Button>
        <input ref={input} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        {onCancel && <Button variant="ghost" className="ml-auto" onClick={onCancel}>Cancel</Button>}
      </div>
    </div>
  );
}

/** Bar at the top of a chat: its accounts (or sheet) and a button to change them. */
export function ScopeBar({ sessionId, scope }: { sessionId: string; scope: ChatScope }) {
  const [open, setOpen] = useState(false);
  const label = scope.mode === "bulk"
    ? `Sheet: ${scope.bulk?.name ?? "bulk"} · ${scope.bulk?.rows ?? 0} rows`
    : scope.accounts.length === 1 ? `${platLabel(scope.accounts[0].platform)} · ${scope.accounts[0].name ?? fmtId(scope.accounts[0])}` : `${scope.accounts.length} accounts`;
  return (
    <div className="flex items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs">
      {scope.mode === "bulk" ? <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" /> : <Users className="h-3.5 w-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate" title={scope.accounts.map((a) => `${platLabel(a.platform)} ${a.name ?? ""} ${fmtId(a)}`).join("\n")}>
        <b>Working on:</b> {label}
        {scope.mode === "accounts" && scope.accounts.length > 1 && <span className="text-muted-foreground"> — {scope.accounts.slice(0, 3).map((a) => a.name ?? fmtId(a)).join(", ")}{scope.accounts.length > 3 ? "…" : ""}</span>}
      </span>
      <ChatBuilds sessionId={sessionId} />
      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setOpen(true)}>{scope.mode === "bulk" ? "New sheet / accounts" : "Accounts"}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="sr-only"><DialogTitle>Change what this chat works on</DialogTitle><DialogDescription>Pick accounts or upload a sheet.</DialogDescription></DialogHeader>
          <ScopePicker sessionId={sessionId} current={scope} onDone={() => setOpen(false)} onCancel={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Bulk chats: the checked rows, and one button to send the correct ones to the Factory. */
export function BulkPanel({ sessionId, onAskFix }: { sessionId: string; onAskFix: (text: string) => void }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(true);
  const { data, isLoading, refetch, isFetching, error } = useQuery({
    queryKey: ["chat-bulk", sessionId],
    queryFn: () => api<{ scope: ChatScope; rows: SheetRow[]; error?: string; headers: string[]; mapping: string[]; fields: SheetField[] }>(`/sessions/${sessionId}/bulk`),
  });
  const remap = useMutation({
    mutationFn: (mapping: string[]) => api(`/sessions/${sessionId}/bulk`, { method: "POST", body: JSON.stringify({ mapping }) }),
    onSuccess: () => { refetch(); qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); toast({ title: "Mapping applied", description: "The sheet was checked again." }); },
    onError: (e: Error) => toast({ title: "Mapping not applied", description: e.message, variant: "destructive" }),
  });
  const rows = data?.rows ?? [];
  const ok = rows.filter((r) => r.ok);
  const bad = rows.filter((r) => !r.ok);
  const submit = useMutation({
    mutationFn: () => api<{ results: { row: number; ok: boolean; errors?: string[] }[] }>(`/sessions/${sessionId}/bulk/submit`, { method: "POST", body: "{}" }),
    onSuccess: (r) => {
      const n = r.results.filter((x) => x.ok).length;
      toast({ title: `${n} row(s) sent to Campaigns`, description: n < r.results.length ? `${r.results.length - n} were stopped at the last check; see the chat.` : "Everything is built PAUSED for review." });
      qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); refetch();
    },
    onError: (e: Error) => toast({ title: "Not submitted", description: e.message, variant: "destructive" }),
  });
  if (isLoading) return <div className="flex items-center gap-2 border-b px-4 py-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking the sheet…</div>;
  if (error || data?.error) return <div className="border-b px-4 py-3 text-sm text-red-600 dark:text-red-300">{(error as Error)?.message ?? data?.error}</div>;
  return (
    <div className="border-b bg-card">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2 px-4 py-2 text-sm">
        <button className="font-semibold hover:underline" onClick={() => setOpen((o) => !o)}>{open ? "▾" : "▸"} Sheet check</button>
        <span className="text-emerald-700 dark:text-emerald-400">✓ {ok.length} ready</span>
        {bad.length > 0 && <span className="text-red-600 dark:text-red-400">✗ {bad.length} need a fix</span>}
        <span className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => refetch()} disabled={isFetching} title="Check again (accounts and Factory may have changed)"><RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} /></Button>
          {bad.length > 0 && <Button size="sm" variant="outline" onClick={() => onAskFix(`Help me fix these rows of the sheet:\n${bad.slice(0, 30).map((r) => `Row ${r.row}: ${r.errors.join("; ")}`).join("\n")}`)}>Ask the assistant to help fix</Button>}
          <Button size="sm" onClick={async () => { if (await askConfirm({ title: `Send ${ok.length} ready row(s)?`, description: "Each row becomes a campaign, built PAUSED. You check them on the Campaigns page and switch them on yourself.", confirmLabel: "Send" })) submit.mutate(); }} disabled={!ok.length || submit.isPending}>
            {submit.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Submit {ok.length} ready row{ok.length === 1 ? "" : "s"}
          </Button>
        </span>
      </div>
      {open && (
        <div className="mx-auto max-h-[45dvh] max-w-3xl space-y-2 overflow-y-auto px-4 pb-3">
          <MappingEditor headers={data?.headers ?? []} mapping={data?.mapping ?? []} fields={data?.fields ?? []} onApply={(m) => remap.mutate(m)} busy={remap.isPending} />
          <SheetRows rows={rows} />
        </div>
      )}
    </div>
  );
}

/** Campaign work started from this chat that is not built yet, with one button to discard it (or type "discard"). */
function ChatBuilds({ sessionId }: { sessionId: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["chat-unfinished", sessionId],
    queryFn: () => api<{ runs: { id: string; name: string; status: string }[] }>(`/sessions/${sessionId}/unfinished`),
    refetchInterval: 15_000,
  });
  const runs = data?.runs ?? [];
  const discard = useMutation({
    mutationFn: () => api<{ discarded: number }>(`/sessions/${sessionId}/discard`, { method: "POST" }),
    onSuccess: (r) => {
      toast({ title: r.discarded ? `${r.discarded} moved to Campaigns → Discarded` : "Nothing to discard", description: r.discarded ? "You can restore them there. Built campaigns are not touched." : undefined });
      qc.invalidateQueries({ queryKey: ["chat-unfinished", sessionId] }); qc.invalidateQueries({ queryKey: ["agentic-runs"] });
    },
    onError: (e: Error) => toast({ title: "Not discarded", description: e.message, variant: "destructive" }),
  });
  if (!runs.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <Link href="/factory?tab=campaigns" className="hidden items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-blue-800 hover:underline dark:bg-blue-950/60 dark:text-blue-300 sm:inline-flex" title={runs.map((r) => r.name).join("\n")}>
        <Loader2 className="h-3 w-3 animate-spin" />{runs.length} being built
      </Link>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-red-700 dark:text-red-300" disabled={discard.isPending}
        onClick={async () => { if (await askConfirm({ title: `Discard ${runs.length} unfinished campaign${runs.length > 1 ? "s" : ""}?`, description: `${runs.slice(0, 5).map((r) => r.name).join(", ")}${runs.length > 5 ? "…" : ""}. They stop and move to Campaigns → Discarded (nothing is deleted; you can restore them). Campaigns already built are not touched. Tip: you can also type "discard" in this chat.`, confirmLabel: "Discard", tone: "danger" })) discard.mutate(); }}>
        Discard{runs.length > 1 ? ` (${runs.length})` : ""}
      </Button>
    </span>
  );
}

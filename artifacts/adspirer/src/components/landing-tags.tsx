import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { CheckCircle2, ChevronDown, Copy, Download, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { Link, useSearch } from "wouter";
import { askConfirm, askText } from "@/components/ask";

type Site = { bucket: string; folder: string; website: string };
type Scan = { id: number; status: string; rangeFrom: string; rangeTo: string; progress: string | null; counts: null | Record<string, number>; error: string | null; createdBy: string | null; createdAt: string; finishedAt: string | null };
type Overview = { key: { connected: boolean; serviceAccount?: string; project?: string; problem?: string; steps: string[] }; sites: Site[]; scans: Scan[]; running: boolean; skipDays: number; maxPages: number; writeEnabled: boolean; commands: string; summary: { g: string; n: number; sites: number }[]; summaryScan: number | null };
type Page = { id: number; bucket: string; name: string; url: string; created: string; updated: string; state: string; reason: string;
  plan: null | { base: string[]; event: string[]; where: string }; found: any; accounts: { id: string; tag?: string; why?: string }[]; flags: string[] };

const STATE: Record<string, [string, string]> = {
  planned: ["Needs the tag", "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"],
  already: ["Already fine", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"],
  skipped: ["Not needed / left alone", "bg-muted text-muted-foreground"],
  failed: ["Could not read", "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"],
};
const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const when = (d: string | null) => (d ? new Date(d).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
async function call<T = any>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/agentic${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? r.statusText);
  return j as T;
}

type Managed = { bucket: string; folder: string; website: string; auto: boolean; status: string; note: string | null; counts: null | Record<string, number>; addedBy: string | null; addedAt: string; lastRunAt: string | null };
type ApplyStatus = { sites: Managed[]; totals: { state: string; n: number; live_ok: number }[]; log: { at: string; bucket: string; objectName: string | null; action: string; detail: string; actor: string }[] };
type AppliedPage = { objectName: string; url: string; kind: string | null; state: string; reason: string; live: string | null; flags: string[]; times: number; appliedAt: string | null; checkedAt: string };
const useApply = () => useQuery<ApplyStatus>({ queryKey: ["landing-apply"], queryFn: () => call("/landing-tags/apply"), refetchInterval: (q) => (q.state.data?.sites.some((x) => x.status === "queued" || x.status === "running") ? 5000 : 60_000) });
const MSTATE: Record<string, string> = { queued: "Waiting to start", running: "Working now", on: "On: kept up to date", problem: "Problem", off: "Off (undone)" };

/** Owner (30 Dec 2026): one click puts the tag on a website and keeps it there; Undo takes our part away again. */
function AutoApplyButton({ bucket, folder, site }: { bucket: string; folder?: string; site: string }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const st = useApply();
  const m = st.data?.sites.find((x) => x.bucket === bucket && (folder === undefined || x.folder === folder));
  const [busy, setBusy] = useState(false);
  async function go(undo: boolean) {
    if (!(await askConfirm(undo ? {
      title: `Undo the tag on ${site}?`, description: "Our tag part is taken off every page of this website (the page builder's own code stays), and automatic upkeep stops.", confirmLabel: "Undo",
    } : {
      title: `Put the conversion tag on ${site}?`,
      description: "The panel adds the account's Google tag to the ad and form pages and the lead event to the thank-you page, right before </head>. Each page is backed up first, written only if nobody changed it in between, read back and checked live. Pages with Tag Manager, iframe forms or no thank-you page are left alone with the reason. After this the panel checks the website every 2 hours and puts the tag back if a new upload removed it. It spends nothing and changes no campaign.",
      confirmLabel: "Apply",
    }))) return;
    setBusy(true);
    try {
      const r = await call<{ queued?: number; removed?: number }>(undo ? "/landing-tags/apply/undo" : "/landing-tags/apply", { method: "POST", body: JSON.stringify(undo ? { bucket, folder: folder ?? m?.folder ?? "" } : { sites: [{ bucket, folder }] }) });
      toast({ title: undo ? "Undone" : "Started", description: undo ? `Removed from ${r.removed ?? 0} page(s).` : "It runs now; the status updates here." });
      void qc.invalidateQueries({ queryKey: ["landing-apply"] });
    } catch (e) { toast({ title: "Not done", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {(!m || !m.auto) && <Button size="sm" className="h-7" disabled={busy} onClick={() => void go(false)}>{busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <CheckCircle2 className="mr-1 h-3 w-3" />}Apply automatically</Button>}
      {m && <span className={cn("rounded px-2 py-0.5 text-xs", m.status === "problem" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : m.status === "on" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-muted")}>
        {(m.status === "queued" || m.status === "running") && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}{MSTATE[m.status] ?? m.status}{m.counts ? ` · ${m.counts.written ?? 0} written, ${m.counts.ok ?? 0} fine, ${m.counts.skipped ?? 0} left alone${m.counts.failed ? `, ${m.counts.failed} failed` : ""}` : ""}</span>}
      {m?.note && <span className="text-xs text-muted-foreground">{m.note}</span>}
      {m?.auto && <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void go(true)}>Undo</Button>}
    </div>
  );
}

function AppliedPages({ bucket }: { bucket: string }) {
  const { data } = useQuery<{ pages: AppliedPage[] }>({ queryKey: ["landing-apply-pages", bucket], queryFn: () => call(`/landing-tags/apply/pages?bucket=${encodeURIComponent(bucket)}`) });
  if (!data) return <p className="text-xs text-muted-foreground">Loading…</p>;
  if (!data.pages.length) return <p className="text-xs text-muted-foreground">No pages recorded yet.</p>;
  return (
    <ul className="space-y-1 text-xs">
      {data.pages.map((p) => (
        <li key={p.objectName} className="rounded bg-muted/30 p-2">
          <a href={p.url} target="_blank" rel="noreferrer" className="break-all font-mono text-primary underline">{p.url}</a>
          <span className="ml-2 font-medium">{p.state === "applied" ? "Tag on" : p.state === "ok" ? "Already fine" : p.state === "skipped" ? "Left alone" : p.state === "failed" ? "Failed" : p.state === "undone" ? "Undone" : p.state}</span>
          {p.live && <span className="ml-2 text-muted-foreground">live: {p.live === "ok" ? "seen on the site" : p.live === "old" ? "not visible yet (cache)" : "site not reachable"}</span>}
          <span className="block text-muted-foreground">{p.reason}{p.times > 1 ? ` · put back ${p.times - 1} time(s) after new uploads` : ""}</span>
          {p.flags?.length > 0 && <span className="block text-amber-700 dark:text-amber-300">{p.flags.join(" · ")}</span>}
        </li>
      ))}
    </ul>
  );
}

/** All websites that need the tag, in one go (same safe path, one website after another, slowed down when Google asks). */
function ApplyAllButton({ count }: { count: number }) {
  const { toast } = useToast(); const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function go() {
    if (!(await askConfirm({
      title: `Apply the tag on all ${count.toLocaleString()} website(s) that need it?`,
      description: "Every website from the newest check that has a page needing the tag is turned on: each page is backed up, written only if unchanged, read back and checked live; Tag Manager pages that already send the account's tag, iframe forms and pages without a thank-you page are left alone. It runs in the background (about an hour for a few hundred websites) and keeps them up to date afterwards. Undo works per website. Spends nothing, changes no campaign.",
      confirmLabel: "Apply on all",
    }))) return;
    setBusy(true);
    try { const r = await call<{ queued: number }>("/landing-tags/apply", { method: "POST", body: JSON.stringify({ all: true }) }); toast({ title: "Started", description: `${r.queued} website(s) queued. Progress: Overview → Automatic tagging.` }); void qc.invalidateQueries({ queryKey: ["landing-apply"] }); }
    catch (e) { toast({ title: "Not started", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  }
  return <Button size="sm" disabled={busy || !count} onClick={() => void go()}>{busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <CheckCircle2 className="mr-1 h-3 w-3" />}Apply automatically on all ({count.toLocaleString()})</Button>;
}

/** Landing pages overview: what automatic tagging did (one place: here and the button per website in Pages to fix). */
function AutoApplyCard() {
  const { data } = useApply();
  const [n, setN] = useState(30);
  const [open, setOpen] = useState<Set<string>>(new Set());
  if (!data || (!data.sites.length && !data.log.length)) return null;
  const rank = (m: Managed) => (m.status === "problem" ? 0 : m.status === "running" ? 1 : m.status === "queued" ? 2 : m.auto ? 3 : 4);
  const list = [...data.sites].sort((a, b) => rank(a) - rank(b) || a.website.localeCompare(b.website));
  const t = (s: string) => data.totals.find((x) => x.state === s)?.n ?? 0;
  return (
    <div className="space-y-2 rounded-xl border p-4 text-sm">
      <p className="font-medium">Automatic tagging</p>
      <p className="text-muted-foreground">{data.sites.filter((x) => x.auto).length} website(s) kept up to date · {t("applied")} page(s) carry our tag ({data.totals.find((x) => x.state === "applied")?.live_ok ?? 0} seen live) · {t("ok")} already fine · {t("skipped")} left alone · {t("failed")} failed. Checked every 2 hours; the tag is put back when a new upload removed it.</p>
      <div className="space-y-2">
        {list.slice(0, n).map((m) => (
          <details key={`${m.bucket}/${m.folder}`} className="rounded-lg border" onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; setOpen((x) => { const y = new Set(x); if (o) y.add(m.bucket); else y.delete(m.bucket); return y; }); }}>
            <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-2"><span className="font-medium">{m.website}{m.folder ? `/${m.folder}` : ""}</span><AutoApplyButton bucket={m.bucket} folder={m.folder} site={m.website} /><ChevronDown className="ml-auto h-4 w-4" /></summary>
            {open.has(m.bucket) && <div className="border-t p-2"><AppliedPages bucket={m.bucket} /></div>}
          </details>
        ))}
        {list.length > n && <Button size="sm" variant="ghost" onClick={() => setN(n + 100)}>Show more ({list.length - n} websites left)</Button>}
      </div>
      {data.log.length > 0 && <details><summary className="cursor-pointer text-xs text-muted-foreground">Record of changes ({data.log.length})</summary>
        <ul className="mt-1 max-h-60 space-y-0.5 overflow-auto text-xs">{data.log.map((l, i) => <li key={i}>{when(l.at)} · {l.action} · {l.bucket}{l.objectName ? `/${l.objectName}` : ""} · {l.detail} · {l.actor}</li>)}</ul></details>}
    </div>
  );
}

/** The code to paste into the page builder's Conversion section (from the account's real Google Ads tag). */
export function codeFor(p: Page): string {
      if (p.state !== "planned" || !p.plan) return "";
      const tags = p.accounts.map((a) => a.tag).filter(Boolean) as string[];
      const aws = [...new Set(tags.map((t) => t.split(/[/ ]/)[0]))];
      const sendTos = p.plan.event;
      if (!aws.length) return "";
      const loader = p.plan.base.length && !p.plan.base.some((b) => b.includes("already on the page")) ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${aws[0]}"></script>\n` : "";
      return `<!-- Conversion Start -->\n${loader}<script>\nwindow.dataLayer = window.dataLayer || [];\nfunction gtag(){dataLayer.push(arguments);}\ngtag('js', new Date());\n${p.plan.base.length ? aws.map((x) => `gtag('config', '${x}');`).join("\n") + "\n" : ""}${sendTos.map((x) => `gtag('event', 'conversion', {'send_to': '${x}'});`).join("\n")}\n</script>\n<!-- Conversion End -->`;
}

/** CSV of pages (with the code to paste into the page builder's Conversion section for pages that need the tag). */
export function downloadCsv(id: number, pages: Page[], suffix = "") {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    // Code for the page builder's "Conversion" section, made from the account's real tag (Google Ads tag_snippets).
    const code = codeFor;
    const rows = [["State", "Page", "Bucket", "File", "Created", "Last changed", "Reason", "Accounts", "Tags", "Changes", "Flags", "Code for the page builder (Conversion section)"],
      ...pages.map((p) => [STATE[p.state]?.[0] ?? p.state, p.url, p.bucket, p.name, p.created?.slice(0, 10), p.updated?.slice(0, 10), p.reason,
        p.accounts.map((a) => `${fmtId(a.id)}${a.why ? ` (${a.why})` : ""}`).join("; "), p.accounts.filter((a) => a.tag).map((a) => a.tag).join("; "),
        p.plan ? [...p.plan.base, ...p.plan.event.map((e) => `lead event ${e}`), `event: ${p.plan.where}`].join("; ") : "", p.flags.join("; "), code(p)])];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" })); a.download = `landing-tags-check-${id}${suffix}.csv`; a.click();
}

/** Landing pages → Setup: Google Cloud access, websites, run a check, past checks. Read only. */
export function LandingSetup() {
  const { toast } = useToast(); const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery<Overview>({ queryKey: ["landing-tags"], queryFn: () => call("/landing-tags"),
    refetchInterval: (q) => ((q.state.data as Overview | undefined)?.running ? 4000 : false) });
  const [sites, setSites] = useState<Site[] | null>(null);
  const [siteQ, setSiteQ] = useState("");
  const importAll = useMutation({
    mutationFn: () => call<{ added: number; total: number; notDomains: string[] }>("/landing-tags/sites/import", { method: "POST" }),
    onSuccess: (r) => { setSites(null); qc.invalidateQueries({ queryKey: ["landing-tags"] }); toast({ title: `${r.added} bucket(s) added · ${r.total} saved`, description: r.notDomains.length ? `Not added (name is not a website): ${r.notDomains.slice(0, 5).join(", ")}${r.notDomains.length > 5 ? "…" : ""}` : undefined }); },
    onError: (e: Error) => toast({ title: "Could not add the buckets", description: e.message, variant: "destructive" }),
  });
  const list = sites ?? data?.sites ?? [];
  const newest = useMemo(() => { const d = new Date(); d.setDate(d.getDate() - (data?.skipDays ?? 7)); return ymd(d); }, [data?.skipDays]);
  const [from, setFrom] = useState(() => { const d = new Date(); d.setMonth(d.getMonth() - 3); return ymd(d); });
  const [to, setTo] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => call("/landing-tags/sites", { method: "PUT", body: JSON.stringify({ sites: list }) }),
    onSuccess: () => { setSites(null); qc.invalidateQueries({ queryKey: ["landing-tags"] }); toast({ title: "Saved" }); },
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const scan = useMutation({
    mutationFn: () => call<{ id: number }>("/landing-tags/scans", { method: "POST", body: JSON.stringify({ from: `${from}T00:00:00`, to: `${to ?? newest}T23:59:59` }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["landing-tags"] }); toast({ title: "Scan started", description: "Read only: nothing on the pages is changed." }); },
    onError: (e: Error) => toast({ title: "Not started", description: e.message, variant: "destructive" }),
  });
  const test = useMutation({ mutationFn: () => call<{ results: { bucket: string; folder: string; ok: boolean; text: string }[] }>("/landing-tags/test", { method: "POST" }),
    onError: (e: Error) => toast({ title: "Test failed", description: e.message, variant: "destructive" }) });
  const pickKey = () => {
    const input = document.createElement("input"); input.type = "file"; input.accept = ".json,application/json";
    input.onchange = async () => {
      const f = input.files?.[0]; if (!f) return;
      if (f.size > 20000) { toast({ title: "Not a key file", description: "The file is too big for a service-account key.", variant: "destructive" }); return; }
      const key = await f.text();
      const password = await askText({ title: "Confirm with your password", description: `Saving the Google Cloud key from "${f.name}" on the server.`, secret: true, confirmLabel: "Save key" });
      if (!password) return;
      try { const r = await call<{ serviceAccount: string }>("/landing-tags/key", { method: "POST", body: JSON.stringify({ key, password }) });
        toast({ title: "Google Cloud connected", description: r.serviceAccount }); qc.invalidateQueries({ queryKey: ["landing-tags"] }); }
      catch (e) { toast({ title: "Key not saved", description: (e as Error).message, variant: "destructive" }); }
    };
    input.click();
  };
  const removeKey = async () => {
    if (!(await askConfirm({ title: "Remove the Google Cloud key?", description: "The panel can no longer read the buckets until a key is chosen again. Also delete the key in Google Cloud (Service account → Keys) if it is no longer needed.", confirmLabel: "Remove", tone: "danger" }))) return;
    const password = await askText({ title: "Confirm with your password", secret: true, confirmLabel: "Remove key" });
    if (!password) return;
    try { await call("/landing-tags/key", { method: "DELETE", body: JSON.stringify({ password }) }); toast({ title: "Key removed" }); qc.invalidateQueries({ queryKey: ["landing-tags"] }); }
    catch (e) { toast({ title: "Not removed", description: (e as Error).message, variant: "destructive" }); }
  };
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const k = data.key;
  const matching = list.map((s, i) => ({ s, i })).filter(({ s }) => !siteQ.trim() || `${s.bucket} ${s.website}`.includes(siteQ.trim().toLowerCase()));
  const shown = list.length > 25 ? [...matching.filter(({ s }) => !s.bucket), ...matching.filter(({ s }) => s.bucket).slice(0, 25)] : matching;
  const setupDone = k.connected && data.sites.length > 0;
  const edit = (i: number, f: keyof Site, v: string) => setSites(list.map((s, j) => (j === i ? { ...s, [f]: v } : s)));

  return (
    <div className="space-y-4">
      <details open className="group rounded-xl border">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-3 text-sm font-semibold">
          Setup
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-normal", k.connected ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300")}>{k.connected ? "✓ Google Cloud connected" : "1. Connect Google Cloud"}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-normal", data.sites.length ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300")}>{data.sites.length ? `✓ ${data.sites.length.toLocaleString()} websites` : "2. Add websites"}</span>
          <span className="ml-auto text-xs font-normal text-muted-foreground group-open:hidden">Show</span>
          <span className="ml-auto hidden text-xs font-normal text-muted-foreground group-open:inline">Hide</span>
        </summary>
        <div className="space-y-4 border-t p-3">
      <section className="space-y-3 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">1. Google Cloud access (read only)</h3>
        {k.connected ? <div className="space-y-2 text-sm">
          <p>Connected with <b>{k.serviceAccount}</b>{k.project ? ` (project ${k.project})` : ""}. The key is kept on the server only (never shown again).{k.problem && <span className="block text-amber-700 dark:text-amber-300">{k.problem}</span>}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={test.isPending || !data.sites.length} onClick={() => test.mutate()}>{test.isPending ? "Testing…" : "Test the buckets"}</Button>
            <Button size="sm" variant="outline" onClick={pickKey}><Upload className="mr-1 h-3 w-3" />Replace key</Button>
            <Button size="sm" variant="ghost" className="text-red-600 dark:text-red-300" onClick={removeKey}>Remove key</Button>
          </div>
          {!data.sites.length && <p className="text-xs text-muted-foreground">Add the buckets below, then test them.</p>}
          {test.data && <ul className="space-y-1 text-xs">{test.data.results.map((r) => <li key={r.bucket + r.folder} className={r.ok ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}>{r.ok ? "✓" : "✗"} {r.bucket}{r.folder ? `/${r.folder}` : ""}: {r.text}</li>)}</ul>}
        </div> : <div className="space-y-3 text-sm">
          <p>{k.problem ?? "Not connected yet."} Two ways to give the panel <b>read-only</b> access (it can list and read pages, never change or delete them):</p>
          <div className="rounded-lg border p-3">
            <p className="font-medium">Option A (easiest): Google Cloud Shell</p>
            <p className="text-xs text-muted-foreground">Add your buckets in step 2 first, so the commands name them. Then copy these lines into Cloud Shell; it downloads a key file to your computer.</p>
            <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] leading-relaxed [overflow-wrap:anywhere]">{data.commands}</pre>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => { void navigator.clipboard.writeText(data.commands); toast({ title: "Copied" }); }}><Copy className="mr-1 h-3 w-3" />Copy commands</Button>
          </div>
          <div className="rounded-lg border p-3">
            <p className="font-medium">Option B: by clicking in Google Cloud console</p>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">{k.steps.slice(0, 3).map((x, i) => <li key={i}>{x}</li>)}</ol>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={pickKey}><Upload className="mr-1 h-3 w-3" />Choose key file (.json)</Button>
            <span className="text-xs text-muted-foreground">The file goes straight to the server (stored readable only by the server, never shown again). Your password is asked. Never paste the key in a chat.</span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => refetch()}>Check again</Button>
        </div>}
      </section>

      <section className="space-y-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">2. Buckets and their websites</h3>
        <p className="text-xs text-muted-foreground">One row per bucket (or folder in a bucket) and the website it serves. A bucket named after its domain fills the website by itself. Scans only list the websites used in active Google Ads ads.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={!k.connected || importAll.isPending} onClick={() => importAll.mutate()}>{importAll.isPending ? <><Loader2 className="mr-1 h-3 w-3 animate-spin" />Reading buckets…</> : "Add all buckets from Google Cloud"}</Button>
          <span className="text-xs text-muted-foreground">{data.sites.length} saved</span>
          {list.length > 25 && <Input className="h-8 w-64" placeholder="Find a bucket or website" value={siteQ} onChange={(e) => setSiteQ(e.target.value)} aria-label="Find a bucket" />}
        </div>
        {shown.map(({ s, i }) => (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input className="h-8 w-56" placeholder="bucket name" value={s.bucket} onChange={(e) => edit(i, "bucket", e.target.value)} />
            <Input className="h-8 w-40" placeholder="folder (optional)" value={s.folder} onChange={(e) => edit(i, "folder", e.target.value)} />
            <Input className="h-8 w-56" placeholder="website, e.g. project.site" value={s.website} onChange={(e) => edit(i, "website", e.target.value)} />
            <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setSites(list.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        {list.length > 25 && <p className="text-xs text-muted-foreground">Showing {shown.length} of {matching.length}{siteQ ? " matching" : ""} (search to find others).</p>}
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setSites([...list, { bucket: "", folder: "", website: "" }])}><Plus className="mr-1 h-3 w-3" />Add bucket</Button>
          {sites && <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending}>Save</Button>}
        </div>
      </section>

        </div>
      </details>

      <section className="space-y-2 rounded-xl border p-3">
        <h3 className="text-sm font-semibold">Check the pages again</h3>
        <p className="text-xs text-muted-foreground">Reads the pages and your Google Ads accounts. Nothing is changed. Takes about 10–15 minutes; you can leave this page.</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          Pages created from <Input type="date" className="h-8 w-40" value={from} max={newest} onChange={(e) => setFrom(e.target.value)} />
          to <Input type="date" className="h-8 w-40" value={to ?? newest} max={newest} onChange={(e) => setTo(e.target.value)} />
          <Button size="sm" disabled={!k.connected || !data.sites.some((s) => s.website) || data.running || scan.isPending} onClick={() => scan.mutate()}>
            {data.running ? <><Loader2 className="mr-1 h-3 w-3 animate-spin" />Checking…</> : "Start check"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Pages made or changed in the last {data.skipDays} days are always left out (latest date: {newest}).</p>
      </section>

      {data.scans.length > 0 && <section className="space-y-2">
        <h3 className="text-sm font-semibold">Past checks</h3>
        <div className="overflow-hidden rounded-xl border">
          {data.scans.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-sm first:border-t-0">
              <span className="min-w-0 flex-1">Check #{s.id} · pages made {s.rangeFrom?.slice(0, 10)} to {s.rangeTo?.slice(0, 10)} · by {s.createdBy} on {when(s.createdAt)}
                {s.status === "running" && <span className="block text-xs text-muted-foreground"><Loader2 className="mr-1 inline h-3 w-3 animate-spin" />{s.progress}</span>}
                {s.error && <span className={cn("block text-xs", s.status === "failed" ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300")}>{s.error}</span>}
              </span>
              {s.counts && <span className="text-xs">{s.counts.total} pages: {s.counts.planned} would be tagged · {s.counts.already} already · {s.counts.skipped} skipped · {s.counts.failed} failed</span>}
              {s.status === "ready" && <Link href={`/landing-pages/all?check=${s.id}`} className="text-xs font-medium text-primary underline">See all pages</Link>}
            </div>
          ))}
        </div>
      </section>}

    </div>
  );
}

/** The newest check in plain words: how many pages need what, and what to do. */
export function ResultCard({ data }: { data: Overview }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const id = data.summaryScan!;
  const scan = data.scans.find((x) => x.id === id);
  const grp = (g: string) => data.summary.find((r) => r.g === g) ?? { n: 0, sites: 0 };
  const need = grp("need"), ok = grp("ok"), gtm = grp("gtm"), noConv = grp("noconv"), wa = grp("wa"), failed = grp("failed"), rest = grp("rest");
  const total = data.summary.reduce((a, r) => a + r.n, 0);
  const download = async (group: string, suffix: string) => {
    setBusy(true);
    try { const r = await call<{ pages: Page[] }>(`/landing-tags/scans/${id}/pages?group=${group}`); downloadCsv(id, r.pages, suffix); }
    catch (e) { toast({ title: "Could not download", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const Tile = ({ n, sites, title, text, tone, action }: { n: number; sites: number; title: string; text: string; tone: string; action?: React.ReactNode }) => (
    <div className={cn("flex flex-col gap-1 rounded-xl border p-3", tone)}>
      <div className="text-2xl font-semibold">{n.toLocaleString()}</div>
      <div className="text-sm font-medium">{title}</div>
      <div className="text-xs text-muted-foreground">{sites ? `${sites.toLocaleString()} website${sites === 1 ? "" : "s"} · ` : ""}{text}</div>
      {action && <div className="mt-auto pt-1">{action}</div>}
    </div>
  );
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4">
      <div>
        <h3 className="text-base font-semibold">Result of the last check</h3>
        <p className="text-xs text-muted-foreground">Check #{id}{scan?.finishedAt ? ` · ${when(scan.finishedAt)}` : ""} · {total.toLocaleString()} pages on websites used in live Google Ads ads. Nothing was changed.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile n={need.n} sites={need.sites} title="Need the lead tag" text="thank-you pages without the Google Ads lead tag" tone="border-blue-300 bg-blue-50/60 dark:border-blue-900 dark:bg-blue-950/30"
          action={need.n > 0 && <Button size="sm" disabled={busy} onClick={() => download("need", "-need-tag")}>{busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Download className="mr-1 h-3 w-3" />}Download list with code</Button>} />
        <Tile n={ok.n} sites={ok.sites} title="Already fine" text="the lead tag is already on the page" tone="border-emerald-300 bg-emerald-50/60 dark:border-emerald-900 dark:bg-emerald-950/30" />
        <Tile n={gtm.n} sites={gtm.sites} title="Use Tag Manager" text="add the tag inside Google Tag Manager, not on the page" tone=""
          action={gtm.n > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => download("gtm", "-tag-manager")}><Download className="mr-1 h-3 w-3" />List</Button>} />
        <Tile n={noConv.n} sites={noConv.sites} title="Account has no lead conversion" text="create a lead conversion in that Google Ads account first" tone=""
          action={noConv.n > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => download("noconv", "-no-conversion")}><Download className="mr-1 h-3 w-3" />List</Button>} />
      </div>
      <p className="text-xs text-muted-foreground">Not needed: {rest.n.toLocaleString()} pages (disclaimer / privacy / submit pages, pages no live ad uses, or changed in the last {data.skipDays} days){wa.n ? ` · ${wa.n} WhatsApp / call only` : ""}{failed.n ? ` · ${failed.n} could not be read` : ""}.</p>
      {need.n > 0 && (
        <div className="rounded-lg bg-muted/40 p-3 text-sm">
          <p className="font-medium">What to do for the {need.n.toLocaleString()} pages</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>Open <Link href="/landing-pages/fix" className="text-primary underline">Pages to fix</Link> (copy the code page by page), or click <b>Download list with code</b> for Excel / Google Sheets.</li>
            <li>In your page builder, open the website from the <b>Page</b> column and paste the last column (<b>Code for the page builder</b>) into its <b>Conversion</b> section. Then Publish.</li>
            <li>After {data.skipDays} days, run a new check (<Link href="/landing-pages/setup" className="text-primary underline">Setup → Start check</Link>): the fixed pages move to <b>Already fine</b>, and <Link href="/landing-pages/report" className="text-primary underline">Report</Link> shows what was fixed.</li>
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">Why in the page builder: it uploads the pages again on every Publish, so a tag added anywhere else would be lost.</p>
        </div>
      )}
    </section>
  );
}

/** Landing pages → All pages: every page of a check with its result and reason. */
export function LandingAll() {
  const ov = useLanding();
  const search = useSearch();
  const want = Number(new URLSearchParams(search).get("check")) || null;
  const ready = (ov.data?.scans ?? []).filter((x) => x.status === "ready");
  const id = want && ready.some((x) => x.id === want) ? want : ready[0]?.id ?? null;
  const { data } = useQuery<{ pages: Page[] }>({ queryKey: ["landing-tags-pages", id], queryFn: () => call(`/landing-tags/scans/${id}/pages`), enabled: !!id });
  const [f, setF] = useState<string>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(200);
  const pages = data?.pages ?? [];
  const cnt = (s: string) => pages.filter((p) => s === "all" || p.state === s).length;
  const shown = pages.filter((p) => (f === "all" || p.state === f) && (!q.trim() || `${p.url} ${p.reason} ${p.accounts.map((a) => a.id).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())));
  const csv = () => downloadCsv(id, shown);
  if (ov.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!id) return <NoCheck />;
  return (
    <div className="space-y-3">
        <CheckPicker ready={ready} id={id} path="/landing-pages/all" />
        {!data ? <p className="text-sm text-muted-foreground">Loading {ov.data?.scans.find((x) => x.id === id)?.counts?.total?.toLocaleString() ?? ""} pages…</p> : <>
          <div className="flex flex-wrap items-center gap-2">
            {(["all", "planned", "already", "skipped", "failed"] as const).map((s) => <Button key={s} size="sm" variant={f === s ? "default" : "outline"} onClick={() => { setF(s); setLimit(200); }}>{s === "all" ? "All" : STATE[s][0]} ({cnt(s).toLocaleString()})</Button>)}
            <Input className="h-8 max-w-xs" placeholder="Search page, reason or account" value={q} onChange={(e) => setQ(e.target.value)} />
            <Button size="sm" variant="ghost" onClick={csv}><Download className="mr-1 h-3 w-3" />CSV</Button>
          </div>
          <div className="overflow-hidden rounded-xl border">
            {shown.slice(0, limit).map((p) => (
              <details key={p.id} className="border-t px-3 py-2 text-sm first:border-t-0">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", STATE[p.state]?.[1])}>{STATE[p.state]?.[0] ?? p.state}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{p.url}</span>
                  <span className="w-full text-xs text-muted-foreground sm:w-auto">{p.reason}</span>
                </summary>
                <div className="mt-2 space-y-1 pl-2 text-xs">
                  <p>File: {p.bucket}/{p.name} · created {p.created?.slice(0, 10)} · last changed {p.updated?.slice(0, 10)}</p>
                  {p.accounts.length > 0 && <p>Accounts: {p.accounts.map((a) => <span key={a.id} className="mr-2">{fmtId(a.id)} {a.tag ? `→ ${a.tag}` : `(${a.why})`}</span>)}</p>}
                  {p.plan && <p>To add: {[...p.plan.base, ...p.plan.event.map((e) => `lead event ${e}`)].join(" · ") || "nothing"} · lead event: {p.plan.where}</p>}
                  {p.found && <p className="text-muted-foreground">Found on the page: {p.found.gtagIds?.length ? `Google tag ${p.found.gtagIds.join(", ")}` : "no Google tag"}{p.found.gtm ? " · Tag Manager" : ""} · {p.found.forms} form(s){p.found.whatsapp ? " · WhatsApp" : ""}{p.found.call ? " · call" : ""}</p>}
                  {p.flags.length > 0 && <ul className="list-disc pl-4 text-amber-700 dark:text-amber-300">{p.flags.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                </div>
              </details>
            ))}
          </div>
          {shown.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 300)}>Show more ({shown.length - limit} left)</Button>}
        </>}
    </div>
  );
}

/** Shared: the overview data (key, websites, checks, plain-words summary). */
export function useLanding() {
  return useQuery<Overview>({ queryKey: ["landing-tags"], queryFn: () => call("/landing-tags"),
    refetchInterval: (q) => ((q.state.data as Overview | undefined)?.running ? 4000 : false) });
}

function NoCheck() {
  return (
    <div className="rounded-xl border border-dashed p-6 text-center text-sm">
      <p className="font-medium">No finished check yet.</p>
      <p className="mt-1 text-muted-foreground">Go to <Link href="/landing-pages/setup" className="text-primary underline">Setup</Link>, connect Google Cloud, add the websites and click <b>Start check</b>.</p>
    </div>
  );
}

function CheckPicker({ ready, id, path }: { ready: Scan[]; id: number; path: string }) {
  if (ready.length < 2) return <p className="text-xs text-muted-foreground">Check #{id}{ready[0]?.finishedAt ? ` · finished ${when(ready[0].finishedAt)}` : ""}</p>;
  return (
    <label className="flex items-center gap-2 text-xs text-muted-foreground">Check
      <select className="h-8 rounded-md border bg-background px-2 text-sm text-foreground" value={id} onChange={(e) => { window.history.pushState(null, "", `${path}?check=${e.target.value}`); window.dispatchEvent(new PopStateEvent("popstate")); }}>
        {ready.map((x) => <option key={x.id} value={x.id}>#{x.id} · {when(x.finishedAt)}{x.counts ? ` · ${x.counts.total.toLocaleString()} pages` : ""}</option>)}
      </select>
    </label>
  );
}

/** Running check, in plain words (shown on every Landing pages page while it runs). */
export function RunningBanner({ data }: { data: Overview }) {
  const r = data.scans.find((x) => x.status === "running");
  if (!r) return null;
  return (
    <div className="flex items-center gap-2 rounded-xl border border-blue-300 bg-blue-50/60 p-3 text-sm dark:border-blue-900 dark:bg-blue-950/30">
      <Loader2 className="h-4 w-4 animate-spin" /><span><b>A check is running</b> (started {when(r.createdAt)} by {r.createdBy}). {r.progress ?? ""} You can leave this page; the result appears here when it is done.</span>
    </div>
  );
}

/** Landing pages → Overview. */
export function LandingOverview() {
  const { data, isLoading } = useLanding();
  if (isLoading || !data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const setupDone = data.key.connected && data.sites.length > 0;
  return (
    <div className="space-y-4">
      <RunningBanner data={data} />
      {!setupDone && (
        <div className="rounded-xl border border-amber-300 bg-amber-50/60 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/30">
          <p className="font-medium">Setup is not finished</p>
          <p className="mt-1">{!data.key.connected ? "Google Cloud is not connected." : "No websites are added yet."} <Link href="/landing-pages/setup" className="font-medium text-primary underline">Open Setup →</Link></p>
        </div>
      )}
      {data.summaryScan ? <ResultCard data={data} /> : setupDone && <NoCheck />}
      <AutoApplyCard />
      {(data.scans.find((x) => x.status === "failed" && x.id > (data.summaryScan ?? 0))) && (
        <p className="rounded-xl border border-red-300 p-3 text-sm text-red-800 dark:border-red-900 dark:text-red-300">The newest check did not finish: {data.scans.find((x) => x.status === "failed")?.error}. Start it again on <Link href="/landing-pages/setup" className="underline">Setup</Link>.</p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        {[["/landing-pages/fix", "Pages to fix", "The pages that need the tag, by website, with the code to copy."],
          ["/landing-pages/report", "Report", "Per Google Ads account and MCC, and what changed since the last check."],
          ["/landing-pages/all", "All pages", "Every page that was checked, with the reason for each."]].map(([h, t, d]) => (
          <Link key={h} href={h} className="rounded-xl border p-3 text-sm hover:bg-muted/40"><span className="font-medium">{t} →</span><span className="mt-1 block text-xs text-muted-foreground">{d}</span></Link>
        ))}
      </div>
    </div>
  );
}

/** Landing pages → Pages to fix: the pages that need the tag, grouped by website, with the code to copy. */
/** Owner (30 Dec 2026): one click makes the team's lead conversion in that account (measures only, spends nothing). */
function LeadConvButton({ accountId, site }: { accountId: string; site: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<null | { created?: boolean; existing?: string; name?: string; sendTo?: string | null; eventSnippet?: string | null; message?: string }>(null);
  async function make() {
    const guess = site.replace(/^www\./, "").split(".")[0].replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    const name = await askText({ title: `Lead conversion for account ${fmtId(accountId)}`, description: "Name it after the project (team rule), e.g. Bhumika Realty The Icon.", value: guess, confirmLabel: "Next", placeholder: "Project name" });
    if (!name?.trim()) return;
    if (!(await askConfirm({
      title: `Make "${name.trim()}" in ${fmtId(accountId)}?`,
      description: "This adds the team's lead conversion to this Google Ads account: Submit lead form, primary, value 1 in the account's currency, count One, 90 / 3 / 1 days, data-driven. It only measures leads; it spends nothing and changes no campaign. If the account already has a lead conversion, nothing new is made.",
      confirmLabel: "Make it",
    }))) return;
    setBusy(true);
    try {
      const r = await call<NonNullable<typeof res>>(`/landing-tags/accounts/${accountId}/lead-conversion`, { method: "POST", body: JSON.stringify({ name: name.trim() }) });
      setRes(r); toast({ title: r.created ? "Lead conversion made" : "Already there", description: r.message });
    } catch (e) { toast({ title: "Not made", description: (e as Error).message, variant: "destructive" }); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-1 rounded-lg bg-muted/30 p-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Account {fmtId(accountId)}</span>
        {!res?.created && !res?.existing && <Button size="sm" className="h-7" disabled={busy} onClick={() => void make()}>{busy ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Plus className="mr-1 h-3 w-3" />}Create lead conversion</Button>}
        {res?.created && <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" />Made: {res.name}</span>}
        {res?.existing && <span className="text-muted-foreground">Already has "{res.existing}"</span>}
      </div>
      {res?.eventSnippet && <>
        <p className="text-xs text-muted-foreground">Put this event snippet on the thank-you page (after the form is sent), then run a new check.</p>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] [overflow-wrap:anywhere]">{res.eventSnippet}</pre>
        <Button size="sm" variant="outline" className="h-7" onClick={() => { void navigator.clipboard.writeText(res.eventSnippet!); toast({ title: "Code copied" }); }}><Copy className="mr-1 h-3 w-3" />Copy code</Button>
      </>}
    </div>
  );
}

export function LandingFix() {
  const ov = useLanding();
  const { toast } = useToast();
  const search = useSearch();
  const want = Number(new URLSearchParams(search).get("check")) || null;
  const ready = (ov.data?.scans ?? []).filter((x) => x.status === "ready");
  const id = want && ready.some((x) => x.id === want) ? want : ready[0]?.id ?? null;
  const [group, setGroup] = useState<"need" | "gtm" | "noconv">("need");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(50);
  const [done, setDone] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem(`lt-done-${id}`) ?? "[]")); } catch { return new Set(); } });
  const { data } = useQuery<{ pages: Page[] }>({ queryKey: ["landing-tags-pages", id, group], queryFn: () => call(`/landing-tags/scans/${id}/pages?group=${group}`), enabled: !!id });
  const sites = useMemo(() => {
    const m = new Map<string, Page[]>();
    for (const p of data?.pages ?? []) { const k = p.url.replace(/^https?:\/\//, "").split("/")[0]; m.set(k, [...(m.get(k) ?? []), p]); }
    return [...m.entries()].filter(([k, ps]) => !q.trim() || `${k} ${ps.map((p) => p.accounts.map((a) => a.id).join(" ")).join(" ")}`.includes(q.trim().toLowerCase().replace(/-/g, "")))
      .sort((a, b) => b[1].length - a[1].length);
  }, [data, q]);
  // Owner (30 Dec): pick websites with checkboxes (select all / shift-click a range), then Apply / Undo on the selection.
  const apply = useApply();
  const managed = useMemo(() => new Map((apply.data?.sites ?? []).map((m) => [m.bucket, m])), [apply.data]);
  const [show, setShow] = useState<"all" | "todo" | "on" | "busy" | "problem">("all");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [lastIdx, setLastIdx] = useState<number | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);
  const stateOf = (bucket: string) => { const m = managed.get(bucket); return !m || !m.auto ? "todo" : m.status === "problem" ? "problem" : m.status === "queued" || m.status === "running" ? "busy" : "on"; };
  const shown = useMemo(() => (group !== "need" || show === "all" ? sites : sites.filter(([, ps]) => stateOf(ps[0].bucket) === show)), [sites, show, group, managed]);
  if (ov.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!id) return <NoCheck />;
  const toggle = (k: string) => { const n = new Set(done); if (n.has(k)) n.delete(k); else n.add(k); setDone(n); try { localStorage.setItem(`lt-done-${id}`, JSON.stringify([...n])); } catch { /* private mode */ } };
  const grp = (g: string) => ov.data?.summary.find((r) => r.g === g)?.n ?? 0;
  const bucketOf = (ps: Page[]) => ps[0].bucket;
  const shownBuckets = shown.map(([, ps]) => bucketOf(ps));
  const selShown = shownBuckets.filter((b) => sel.has(b));
  const allSel = shownBuckets.length > 0 && selShown.length === shownBuckets.length;
  const pick = (i: number, b: string, shift: boolean) => {
    const n = new Set(sel); const on = !n.has(b);
    if (shift && lastIdx !== null) { const [a, z] = [Math.min(lastIdx, i), Math.max(lastIdx, i)]; shownBuckets.slice(a, z + 1).forEach((x) => (on ? n.add(x) : n.delete(x))); }
    else if (on) n.add(b); else n.delete(b);
    setSel(n); setLastIdx(i);
  };
  const count = (st: string) => sites.filter(([, ps]) => stateOf(bucketOf(ps)) === st).length;
  async function applySelected() {
    const list = selShown.filter((b) => stateOf(b) !== "on" && stateOf(b) !== "busy");
    if (!list.length) { toast({ title: "Nothing to start", description: "The selected websites are already on." }); return; }
    if (!(await askConfirm({ title: `Apply the tag on ${list.length} selected website(s)?`, description: "Each page is backed up, written only if unchanged, read back and checked live; pages that are fine or cannot be tagged safely are left alone with the reason. Kept up to date afterwards (every 2 hours). Undo works per website. Spends nothing, changes no campaign.", confirmLabel: `Apply on ${list.length}` }))) return;
    setBulk("Starting…");
    try { const r = await call<{ queued: number }>("/landing-tags/apply", { method: "POST", body: JSON.stringify({ sites: list.map((bucket) => ({ bucket })) }) }); toast({ title: "Started", description: `${r.queued} website(s) queued; the status shows on each row.` }); setSel(new Set()); }
    catch (e) { toast({ title: "Not started", description: (e as Error).message, variant: "destructive" }); }
    finally { setBulk(null); void apply.refetch(); }
  }
  async function undoSelected() {
    const list = selShown.filter((b) => managed.get(b)?.auto);
    if (!list.length) { toast({ title: "Nothing to undo", description: "None of the selected websites is on." }); return; }
    if (!(await askConfirm({ title: `Undo the tag on ${list.length} selected website(s)?`, description: "Our tag part is taken off every page of these websites (the page builder's own code stays) and automatic upkeep stops for them.", confirmLabel: `Undo ${list.length}` }))) return;
    let ok = 0, bad = 0;
    for (const [i, b] of list.entries()) {
      setBulk(`Undoing ${i + 1} of ${list.length}…`);
      const m = managed.get(b)!;
      try { await call("/landing-tags/apply/undo", { method: "POST", body: JSON.stringify({ bucket: b, folder: m.folder }) }); ok++; } catch { bad++; }
    }
    setBulk(null); setSel(new Set()); void apply.refetch();
    toast({ title: "Undo finished", description: `${ok} website(s) undone${bad ? `, ${bad} failed (try again)` : ""}.`, variant: bad ? "destructive" : undefined });
  }
  const TEXT = {
    need: "Tick websites (or Select all; shift-click ticks a range) and press Apply on selected: the panel puts the tag on their pages and keeps it there. Undo takes it off again. Or open a website and copy the code into the page builder yourself.",
    gtm: "These pages use Google Tag Manager. Add the Google Ads conversion tag inside Tag Manager for that website, not on the page.",
    noconv: "The Google Ads account behind these pages has no lead conversion. Create one in Google Ads (Goals → Conversions → New → Website), then run a new check.",
  } as const;
  return (
    <div className="space-y-3">
      {ov.data && <RunningBanner data={ov.data} />}
      <CheckPicker ready={ready} id={id} path="/landing-pages/fix" />
      <div className="flex flex-wrap items-center gap-2">
        {([["need", "Need the tag"], ["gtm", "Use Tag Manager"], ["noconv", "No lead conversion"]] as const).map(([g, l]) => (
          <Button key={g} size="sm" variant={group === g ? "default" : "outline"} onClick={() => { setGroup(g); setLimit(50); }}>{l} ({(id === ov.data?.summaryScan ? grp(g) : "…").toLocaleString()})</Button>
        ))}
        <Input className="h-8 max-w-xs" placeholder="Find a website or account" value={q} onChange={(e) => setQ(e.target.value)} />
        {group === "need" && data && <ApplyAllButton count={sites.length} />}
        {data && <Button size="sm" variant="ghost" onClick={() => downloadCsv(id, data.pages, `-${group}`)}><Download className="mr-1 h-3 w-3" />Download all ({data.pages.length})</Button>}
      </div>
      <p className="rounded-lg bg-muted/40 p-3 text-sm">{TEXT[group]}</p>
      {group === "noconv" && (
        <div className="rounded-lg border p-3 text-sm">
          <p className="font-medium">Make the lead conversion (team steps, once per Google Ads account)</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>Google Ads → <b>Goals</b> → <b>+ Create conversion action</b> → <b>Conversions on a website</b>.</li>
            <li>Enter the website and <b>Scan</b>. "Your website is set up … using Google tag" must be ticked. Choose only <b>Conversions on a website</b> → Save and continue.</li>
            <li>Category <b>Submit lead form</b> → <b>Install an event snippet in your website code</b>.</li>
            <li>Conversion settings: <b>Primary action</b>; name = the <b>project name</b>; Value <b>Use the same value for each conversion</b> (1 in the account's currency); Count <b>One</b>; windows 90 days / 3 days / 1 day; attribution Data-driven.</li>
            <li>Done → Save and continue → <b>Finish</b>. Then put the event snippet on the thank-you page and run a new check here.</li>
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">Or open a website below and press <b>Create lead conversion</b> next to its account: the panel makes it with exactly these settings (named after the project you type) and gives back the code. It only measures leads; it spends nothing. An account that already has a lead conversion gets nothing new.</p>
        </div>
      )}
      {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : !sites.length ? <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{q ? "Nothing matches." : "Nothing here: well done."}</p> : <>
        {group === "need" ? <div className="sticky top-0 z-10 space-y-2 rounded-xl border bg-background/95 p-2 backdrop-blur">
          <div className="flex flex-wrap items-center gap-1">
            {([["all", "All", sites.length], ["todo", "Not on yet", count("todo")], ["on", "On", count("on")], ["busy", "Working", count("busy")], ["problem", "Problem", count("problem")]] as const).map(([k, l, n]) => (
              <Button key={k} size="sm" variant={show === k ? "secondary" : "ghost"} className="h-7" onClick={() => { setShow(k); setLastIdx(null); }}>{l} ({n.toLocaleString()})</Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="h-4 w-4" checked={allSel} ref={(el) => { if (el) el.indeterminate = selShown.length > 0 && !allSel; }}
                onChange={() => { const n = new Set(sel); shownBuckets.forEach((b) => (allSel ? n.delete(b) : n.add(b))); setSel(n); }} aria-label="Select all" />
              Select all {shownBuckets.length.toLocaleString()}
            </label>
            <span className="text-xs text-muted-foreground">{selShown.length ? `${selShown.length.toLocaleString()} selected` : "none selected"}</span>
            {selShown.length > 0 && <>
              <Button size="sm" className="h-7" disabled={!!bulk} onClick={() => void applySelected()}><CheckCircle2 className="mr-1 h-3 w-3" />Apply on selected ({selShown.filter((b) => stateOf(b) === "todo" || stateOf(b) === "problem").length})</Button>
              <Button size="sm" variant="outline" className="h-7" disabled={!!bulk} onClick={() => void undoSelected()}>Undo on selected ({selShown.filter((b) => managed.get(b)?.auto).length})</Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setSel(new Set())}>Clear</Button>
            </>}
            {bulk && <span className="inline-flex items-center gap-1 text-xs"><Loader2 className="h-3 w-3 animate-spin" />{bulk}</span>}
          </div>
        </div> : <p className="text-xs text-muted-foreground">{sites.length.toLocaleString()} website(s) · {done.size ? `${[...done].filter((k) => sites.some(([s]) => s === k)).length} ticked as done` : "none ticked yet"}</p>}
        {group === "need" && !shown.length && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">No website in this filter.</p>}
        <div className="space-y-2">
          {shown.slice(0, limit).map(([site, ps], idx) => (
            <details key={site} className={cn("group rounded-xl border", group === "need" ? sel.has(bucketOf(ps)) && "border-primary/60 bg-primary/5" : done.has(site) && "opacity-60")}>
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-3 text-sm">
                {group === "need"
                  ? <input type="checkbox" className="h-4 w-4" checked={sel.has(bucketOf(ps))} onChange={() => undefined} onClick={(e) => { e.stopPropagation(); pick(idx, bucketOf(ps), e.shiftKey); }} aria-label={`Select ${site}`} />
                  : <input type="checkbox" className="h-4 w-4" checked={done.has(site)} onChange={() => toggle(site)} onClick={(e) => e.stopPropagation()} aria-label={`Done: ${site}`} />}
                <span className="font-medium">{site}</span>
                {group === "need" && (() => { const st = stateOf(bucketOf(ps)); const m = managed.get(bucketOf(ps)); return (
                  <span className={cn("rounded px-1.5 py-0.5 text-[11px]", st === "on" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300" : st === "problem" ? "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300" : st === "busy" ? "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300" : "bg-muted text-muted-foreground")}>
                    {st === "busy" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}{st === "todo" ? "Not on yet" : MSTATE[m?.status ?? ""] ?? st}{st === "on" && m?.counts ? ` · ${m.counts.written ?? 0} written` : ""}
                  </span>); })()}
                <span className="text-xs text-muted-foreground">{ps.length} page{ps.length === 1 ? "" : "s"} · account {[...new Set(ps.flatMap((p) => p.accounts.map((a) => fmtId(a.id))))].join(", ")}</span>
                <ChevronDown className="ml-auto h-4 w-4 transition group-open:rotate-180" />
              </summary>
              <div className="space-y-3 border-t p-3">
                {group === "need" && ps[0] && <AutoApplyButton bucket={ps[0].bucket} site={site} />}
                {group === "noconv" && [...new Set(ps.flatMap((p) => p.accounts.map((a) => a.id)))].map((acc) => <LeadConvButton key={acc} accountId={acc} site={site} />)}
                {ps.map((p) => {
                  const code = group === "need" ? codeFor(p) : "";
                  return (
                    <div key={p.id} className="space-y-1 text-sm">
                      <a href={p.url} target="_blank" rel="noreferrer" className="break-all font-mono text-xs text-primary underline">{p.url}</a>
                      {group !== "need" && <p className="text-xs text-muted-foreground">{p.accounts.map((a) => `${fmtId(a.id)}${a.why ? `: ${a.why}` : ""}`).join(" · ")}</p>}
                      {code && <>
                        <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/50 p-2 font-mono text-[11px] [overflow-wrap:anywhere]">{code}</pre>
                        <Button size="sm" variant="outline" className="h-7" onClick={() => { void navigator.clipboard.writeText(code); toast({ title: "Code copied", description: "Paste it into the Conversion section of this page in the page builder." }); }}><Copy className="mr-1 h-3 w-3" />Copy code</Button>
                      </>}
                      {p.flags.length > 0 && <ul className="list-disc pl-4 text-xs text-amber-700 dark:text-amber-300">{p.flags.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                    </div>
                  );
                })}
              </div>
            </details>
          ))}
        </div>
        {shown.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 100)}>Show more ({shown.length - limit} websites left)</Button>}
      </>}
    </div>
  );
}

type Report = { id: number; finishedAt: string; byAccount: { accountId: string; name: string | null; managerId: string | null; managerName: string | null; need: number; ok: number; gtm: number; noconv: number; sites: number; needSites: number; why: string | null }[];
  compare: null | { previousId: number; previousAt: string; fixed: number; stillMissing: number; newMissing: number; fixedPages: string[]; newPages: string[] } };

/** Landing pages → Report: by account, by MCC, and what changed since the previous check. */
export function LandingReport() {
  const ov = useLanding();
  const search = useSearch();
  const want = Number(new URLSearchParams(search).get("check")) || null;
  const ready = (ov.data?.scans ?? []).filter((x) => x.status === "ready");
  const id = want && ready.some((x) => x.id === want) ? want : ready[0]?.id ?? null;
  const [view, setView] = useState<"account" | "mcc">("account");
  const [q, setQ] = useState("");
  const [onlyNeed, setOnlyNeed] = useState(true);
  const { data } = useQuery<Report>({ queryKey: ["landing-tags-report", id], queryFn: () => call(`/landing-tags/scans/${id}/report`), enabled: !!id });
  if (ov.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!id) return <NoCheck />;
  const acc = (data?.byAccount ?? []).filter((a) => (!onlyNeed || a.need || a.noconv || a.gtm) && (!q.trim() || `${a.name ?? ""} ${a.accountId} ${a.managerName ?? ""}`.toLowerCase().includes(q.trim().toLowerCase().replace(/-/g, ""))));
  const mccs = [...(data?.byAccount ?? []).reduce((m, a) => {
    const k = a.managerId ?? "-"; const x = m.get(k) ?? { id: k, name: a.managerName || (a.managerId ? fmtId(a.managerId) : "No MCC"), accounts: 0, need: 0, ok: 0, gtm: 0, noconv: 0, needAccounts: 0 };
    x.accounts++; x.need += a.need; x.ok += a.ok; x.gtm += a.gtm; x.noconv += a.noconv; if (a.need) x.needAccounts++; m.set(k, x); return m;
  }, new Map<string, { id: string; name: string; accounts: number; need: number; ok: number; gtm: number; noconv: number; needAccounts: number }>()).values()].sort((a, b) => b.need - a.need);
  const csv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = view === "account"
      ? [["Account", "Account name", "MCC", "Pages need the tag", "Websites need the tag", "Already fine", "Use Tag Manager", "No lead conversion", "Why"], ...acc.map((a) => [fmtId(a.accountId), a.name, a.managerName, a.need, a.needSites, a.ok, a.gtm, a.noconv, a.why])]
      : [["MCC", "Accounts", "Accounts with pages to fix", "Pages need the tag", "Already fine", "Use Tag Manager", "No lead conversion"], ...mccs.map((m) => [m.name, m.accounts, m.needAccounts, m.need, m.ok, m.gtm, m.noconv])];
    const el = document.createElement("a"); el.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" })); el.download = `landing-pages-report-${id}-by-${view}.csv`; el.click();
  };
  return (
    <div className="space-y-4">
      {ov.data && <RunningBanner data={ov.data} />}
      <CheckPicker ready={ready} id={id} path="/landing-pages/report" />
      <section className="space-y-2 rounded-xl border p-4">
        <h3 className="text-base font-semibold">Since the check before</h3>
        {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : !data.compare ? (
          <p className="text-sm text-muted-foreground">No earlier check made the same way to compare with. After the next check this shows how many pages were fixed, are still missing the tag, and are new.</p>
        ) : <>
          <p className="text-xs text-muted-foreground">Compared with check #{data.compare.previousId} ({when(data.compare.previousAt)}).</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/60 p-3 dark:border-emerald-900 dark:bg-emerald-950/30"><div className="text-2xl font-semibold">{data.compare.fixed.toLocaleString()}</div><div className="text-sm">Fixed (now have the tag)</div></div>
            <div className="rounded-xl border p-3"><div className="text-2xl font-semibold">{data.compare.stillMissing.toLocaleString()}</div><div className="text-sm">Still missing the tag</div></div>
            <div className="rounded-xl border border-blue-300 bg-blue-50/60 p-3 dark:border-blue-900 dark:bg-blue-950/30"><div className="text-2xl font-semibold">{data.compare.newMissing.toLocaleString()}</div><div className="text-sm">New pages missing the tag</div></div>
          </div>
          {(data.compare.fixedPages.length > 0 || data.compare.newPages.length > 0) && (
            <details className="text-xs"><summary className="cursor-pointer text-primary">Show the pages</summary>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <div><p className="font-medium">Fixed</p><ul className="max-h-60 overflow-auto font-mono">{data.compare.fixedPages.map((u) => <li key={u} className="break-all">{u}</li>)}</ul></div>
                <div><p className="font-medium">New</p><ul className="max-h-60 overflow-auto font-mono">{data.compare.newPages.map((u) => <li key={u} className="break-all">{u}</li>)}</ul></div>
              </div>
            </details>
          )}
        </>}
      </section>
      <section className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={view === "account" ? "default" : "outline"} onClick={() => setView("account")}>By Google Ads account</Button>
          <Button size="sm" variant={view === "mcc" ? "default" : "outline"} onClick={() => setView("mcc")}>By MCC</Button>
          {view === "account" && <>
            <Input className="h-8 max-w-xs" placeholder="Find an account or MCC" value={q} onChange={(e) => setQ(e.target.value)} />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={onlyNeed} onChange={(e) => setOnlyNeed(e.target.checked)} />Only accounts with something to do</label>
          </>}
          <Button size="sm" variant="ghost" className="ml-auto" disabled={!data} onClick={csv}><Download className="mr-1 h-3 w-3" />CSV</Button>
        </div>
        <p className="text-xs text-muted-foreground">A page used by two accounts counts for both. Numbers are pages of websites used in live Google Ads ads.</p>
        {!data ? <p className="text-sm text-muted-foreground">Loading…</p> : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground"><tr>
                {(view === "account" ? ["Account", "MCC", "Need the tag", "Already fine", "Tag Manager", "No lead conversion"] : ["MCC", "Accounts", "Accounts to fix", "Need the tag", "Already fine", "Tag Manager", "No lead conversion"]).map((h) => <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>)}
              </tr></thead>
              <tbody>
                {view === "account" ? acc.slice(0, 500).map((a) => (
                  <tr key={a.accountId} className="border-t">
                    <td className="px-3 py-2"><span className="font-mono text-xs">{fmtId(a.accountId)}</span>{a.name && a.name.replace(/-/g, "") !== a.accountId && <span className="block text-xs text-muted-foreground">{a.name}</span>}</td>
                    <td className="px-3 py-2 text-xs">{a.managerName ?? "—"}</td>
                    <td className="px-3 py-2">{a.need ? <Link href={`/landing-pages/fix?check=${id}`} className="font-semibold text-blue-700 underline dark:text-blue-300">{a.need} ({a.needSites} site{a.needSites === 1 ? "" : "s"})</Link> : "0"}</td>
                    <td className="px-3 py-2">{a.ok}</td><td className="px-3 py-2">{a.gtm}</td>
                    <td className="px-3 py-2">{a.noconv ? <span className="text-amber-700 dark:text-amber-300" title={a.why ?? ""}>{a.noconv}</span> : 0}</td>
                  </tr>
                )) : mccs.map((m) => (
                  <tr key={m.id} className="border-t"><td className="px-3 py-2 font-medium">{m.name}</td><td className="px-3 py-2">{m.accounts}</td><td className="px-3 py-2">{m.needAccounts}</td><td className="px-3 py-2 font-semibold">{m.need}</td><td className="px-3 py-2">{m.ok}</td><td className="px-3 py-2">{m.gtm}</td><td className="px-3 py-2">{m.noconv}</td></tr>
                ))}
              </tbody>
            </table>
            {view === "account" && acc.length > 500 && <p className="p-2 text-xs text-muted-foreground">First 500 of {acc.length} shown; the CSV has all.</p>}
          </div>
        )}
      </section>
    </div>
  );
}

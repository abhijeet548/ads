import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Copy, Download, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { askConfirm, askText } from "@/components/ask";

type Site = { bucket: string; folder: string; website: string };
type Scan = { id: number; status: string; rangeFrom: string; rangeTo: string; progress: string | null; counts: null | Record<string, number>; error: string | null; createdBy: string | null; createdAt: string; finishedAt: string | null };
type Overview = { key: { connected: boolean; serviceAccount?: string; project?: string; problem?: string; steps: string[] }; sites: Site[]; scans: Scan[]; running: boolean; skipDays: number; maxPages: number; writeEnabled: boolean; commands: string; summary: { g: string; n: number; sites: number }[]; summaryScan: number | null };
type Page = { id: number; bucket: string; name: string; url: string; created: string; updated: string; state: string; reason: string;
  plan: null | { base: string[]; event: string[]; where: string }; found: any; accounts: { id: string; tag?: string; why?: string }[]; flags: string[] };

const STATE: Record<string, [string, string]> = {
  planned: ["Would be tagged", "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300"],
  already: ["Already tagged", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"],
  skipped: ["Skipped", "bg-muted text-muted-foreground"],
  failed: ["Failed", "bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300"],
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

/** CSV of pages (with the code to paste into the page builder's Conversion section for pages that need the tag). */
export function downloadCsv(id: number, pages: Page[], suffix = "") {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    // Code for the page builder's "Conversion" section, made from the account's real tag (Google Ads tag_snippets).
    const code = (p: Page) => {
      if (p.state !== "planned" || !p.plan) return "";
      const tags = p.accounts.map((a) => a.tag).filter(Boolean) as string[];
      const aws = [...new Set(tags.map((t) => t.split(/[/ ]/)[0]))];
      const sendTos = p.plan.event;
      if (!aws.length) return "";
      const loader = p.plan.base.length && !p.plan.base.some((b) => b.includes("already on the page")) ? `<script async src="https://www.googletagmanager.com/gtag/js?id=${aws[0]}"></script>\n` : "";
      return `<!-- Conversion Start -->\n${loader}<script>\nwindow.dataLayer = window.dataLayer || [];\nfunction gtag(){dataLayer.push(arguments);}\ngtag('js', new Date());\n${p.plan.base.length ? aws.map((x) => `gtag('config', '${x}');`).join("\n") + "\n" : ""}${sendTos.map((x) => `gtag('event', 'conversion', {'send_to': '${x}'});`).join("\n")}\n</script>\n<!-- Conversion End -->`;
    };
    const rows = [["State", "Page", "Bucket", "File", "Created", "Last changed", "Reason", "Accounts", "Tags", "Changes", "Flags", "Code for the page builder (Conversion section)"],
      ...pages.map((p) => [STATE[p.state]?.[0] ?? p.state, p.url, p.bucket, p.name, p.created?.slice(0, 10), p.updated?.slice(0, 10), p.reason,
        p.accounts.map((a) => `${fmtId(a.id)}${a.why ? ` (${a.why})` : ""}`).join("; "), p.accounts.filter((a) => a.tag).map((a) => a.tag).join("; "),
        p.plan ? [...p.plan.base, ...p.plan.event.map((e) => `lead event ${e}`), `event: ${p.plan.where}`].join("; ") : "", p.flags.join("; "), code(p)])];
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv" })); a.download = `landing-tags-check-${id}${suffix}.csv`; a.click();
}

/** Account status → Landing page tags (admin only). Phase 1: read-only scan + preview; nothing is written. */
export function LandingTags() {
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
  const [open, setOpen] = useState<number | null>(null);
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
      {data.summaryScan && <ResultCard data={data} />}

      <details open={!setupDone} className="group rounded-xl border">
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
              {s.status === "ready" && <Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(s.id)}>See all pages</Button>}
            </div>
          ))}
        </div>
      </section>}

      {open !== null && <Preview id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** The newest check in plain words: how many pages need what, and what to do. */
function ResultCard({ data }: { data: Overview }) {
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
            <li>Click <b>Download list with code</b>. It opens in Excel / Google Sheets: one row per page.</li>
            <li>In your page builder, open the website from the <b>Page</b> column and paste the last column (<b>Code for the page builder</b>) into its <b>Conversion</b> section. Then Publish.</li>
            <li>After {data.skipDays} days, click <b>Start check</b> below: the fixed pages move to <b>Already fine</b>.</li>
          </ol>
          <p className="mt-2 text-xs text-muted-foreground">Why in the page builder: it uploads the pages again on every Publish, so a tag added anywhere else would be lost.</p>
        </div>
      )}
    </section>
  );
}

function Preview({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useQuery<{ pages: Page[] }>({ queryKey: ["landing-tags-pages", id], queryFn: () => call(`/landing-tags/scans/${id}/pages`) });
  const [f, setF] = useState<string>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(200);
  const pages = data?.pages ?? [];
  const cnt = (s: string) => pages.filter((p) => s === "all" || p.state === s).length;
  const shown = pages.filter((p) => (f === "all" || p.state === f) && (!q.trim() || `${p.url} ${p.reason} ${p.accounts.map((a) => a.id).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())));
  const csv = () => downloadCsv(id, shown);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>All pages of check #{id}</DialogTitle>
          <DialogDescription>What would happen to each page, with the reason. Nothing has been changed.</DialogDescription>
        </DialogHeader>
        {!data ? <p className="text-sm">Loading…</p> : <>
          <div className="flex flex-wrap items-center gap-2">
            {(["all", "planned", "already", "skipped", "failed"] as const).map((s) => <Button key={s} size="sm" variant={f === s ? "default" : "outline"} onClick={() => { setF(s); setLimit(200); }}>{s === "all" ? "All" : STATE[s][0]} ({cnt(s)})</Button>)}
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
                  {p.plan && <p>Would add: {[...p.plan.base, ...p.plan.event.map((e) => `lead event ${e}`)].join(" · ") || "nothing"} · lead event: {p.plan.where}</p>}
                  {p.found && <p className="text-muted-foreground">Found on the page: {p.found.gtagIds?.length ? `Google tag ${p.found.gtagIds.join(", ")}` : "no Google tag"}{p.found.gtm ? " · Tag Manager" : ""} · {p.found.forms} form(s){p.found.whatsapp ? " · WhatsApp" : ""}{p.found.call ? " · call" : ""}</p>}
                  {p.flags.length > 0 && <ul className="list-disc pl-4 text-amber-700 dark:text-amber-300">{p.flags.map((x, i) => <li key={i}>{x}</li>)}</ul>}
                </div>
              </details>
            ))}
          </div>
          {shown.length > limit && <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 300)}>Show more ({shown.length - limit} left)</Button>}
        </>}
      </DialogContent>
    </Dialog>
  );
}

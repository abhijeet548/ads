import { useMemo, useRef, useState } from "react";
import { useMyAccess } from "@/components/my-access";
import { Pager, usePaged } from "@/components/pager";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, ExternalLink, Eye, FileText, Film, Loader2, MessageSquare, Pencil, Search, Tag, Trash2, Upload } from "lucide-react";
import { Link } from "wouter";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { askConfirm, askText } from "@/components/ask";

/** A file uploaded in the panel chat. Photos and videos get a public link that the ad platforms download. */
export interface MediaFile {
  fileId: string; name: string; mime: string; size: number; url?: string; project?: string; createdAt?: string; mine?: boolean;
  /** Library context (from GET /files). */
  by?: string; from?: "chat" | "library" | "landing" | "made"; chatId?: string; chatTitle?: string;
  /** Campaigns that use the file, and (panel-made files) the campaign it was made for. */
  usedIn?: CampaignUse[]; madeFor?: CampaignUse[];
}
export interface CampaignUse { id: string; name: string; status: string; platform?: string; accountId?: string; accountName?: string }
const fmtAcc = (id?: string) => (id && /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id ?? "");
const accLabel = (u: CampaignUse) => [u.accountName && u.accountName.replace(/-/g, "") !== u.accountId ? u.accountName : null, fmtAcc(u.accountId)].filter(Boolean).join(" · ");
const FROM_LABEL = { all: "All sources", library: "Uploaded", chat: "From a chat", landing: "From the landing page", made: "Made by the panel" } as const;
type From = keyof typeof FROM_LABEL;
const campaignsOf = (f: MediaFile) => [...new Map([...(f.usedIn ?? []), ...(f.madeFor ?? [])].map((u) => [u.id, u])).values()];

const MB = 1024 * 1024;
export const MEDIA_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,video/mp4,video/quicktime,video/webm";
export const CHAT_ACCEPT = `${MEDIA_ACCEPT},application/pdf,.csv,.tsv,.txt,.md,.json,.xlsx,.xls`;
export const isMedia = (mime: string) => mime.startsWith("image/") || mime.startsWith("video/");
export const isVideo = (mime: string) => mime.startsWith("video/");
export const fmtSize = (n: number) => (n >= MB ? `${(n / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Size check before sending, with a plain message. Returns the problem, or null when the file is fine. */
export function fileProblem(f: File): string | null {
  const video = f.type.startsWith("video/");
  const max = video ? 95 * MB : 25 * MB;
  if (f.size > max) return `${f.name} is ${fmtSize(f.size)}. Max ${video ? "95 MB for a video" : "25 MB for a photo or document"}.`;
  if (!f.size) return `${f.name} is empty.`;
  return null;
}

export async function uploadFile(f: File, opts: { project?: string; sessionId?: string } = {}): Promise<MediaFile> {
  const problem = fileProblem(f);
  if (problem) throw new Error(problem);
  const headers: Record<string, string> = { "Content-Type": f.type || "application/octet-stream", "X-File-Name": encodeURIComponent(f.name) };
  if (opts.project?.trim()) headers["X-File-Project"] = encodeURIComponent(opts.project.trim());
  if (opts.sessionId) headers["X-Session-Id"] = opts.sessionId;
  const res = await fetch("/api/assistant/files", { method: "POST", credentials: "include", headers, body: f });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? (res.status === 413 ? `${f.name} is too big.` : res.statusText));
  return body.file as MediaFile;
}

export async function setFileProject(fileId: string, project: string) {
  const res = await fetch(`/api/assistant/files/${fileId}`, { method: "PATCH", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project }) });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? res.statusText);
}

export function useTeamFiles() {
  return useQuery({
    queryKey: ["uploads"],
    queryFn: async () => {
      const res = await fetch("/api/assistant/files", { credentials: "include" });
      if (!res.ok) throw new Error("Could not load files");
      return (await res.json()) as { files: MediaFile[] };
    },
  });
}

/** Project names already used by the team, newest first (for suggestions). */
export function useRecentProjects(): string[] {
  const { data } = useTeamFiles();
  return useMemo(() => [...new Set((data?.files ?? []).map((f) => f.project).filter(Boolean) as string[])].slice(0, 30), [data]);
}

export function MediaThumb({ f, className = "h-28 w-full" }: { f: Pick<MediaFile, "url" | "mime" | "name">; className?: string }) {
  if (f.url && isVideo(f.mime)) return <video src={f.url} className={`${className} rounded bg-black object-cover`} muted playsInline preload="metadata" controls />;
  if (f.url) return <img src={f.url} alt={f.name} className={`${className} rounded object-cover`} loading="lazy" />;
  return <div className={`${className} flex items-center justify-center rounded bg-muted/60`}><FileText className="h-6 w-6 text-muted-foreground" /></div>;
}

export function ProjectBadge({ project }: { project?: string }) {
  return project
    ? <span className="inline-flex max-w-full items-center gap-1 truncate rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary"><Tag className="h-3 w-3 shrink-0" />{project}</span>
    : <span className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"><Tag className="h-3 w-3" />No project</span>;
}

type Kind = "all" | "photo" | "video" | "doc" | "noproject";
const kindOf = (f: MediaFile): Exclude<Kind, "all" | "noproject"> => (f.mime.startsWith("image/") ? "photo" : f.mime.startsWith("video/") ? "video" : "doc");
const when = (d?: string) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

/**
 * The team's photos, videos and files, grouped by the project they are for.
 * A photo or video can be used in a campaign only when its project matches that campaign (checked by the server too).
 * Every file says who uploaded it, where (a chat or here) and which campaigns use it.
 */
export function MediaLibrary({ initialQuery = "" }: { initialQuery?: string }) {
  const myAccess = useMyAccess();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useTeamFiles();
  const projects = useRecentProjects();
  const [q, setQ] = useState(initialQuery);
  const [kind, setKind] = useState<Kind>("all");
  const [from, setFrom] = useState<From>("all");
  const [account, setAccount] = useState("");
  const [use, setUse] = useState<"all" | "used" | "unused">("all");
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const [open, setOpen] = useState<MediaFile | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["uploads"] });
  const del = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/assistant/files/${id}`, { method: "DELETE", credentials: "include" }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText); },
    onSuccess: () => { refresh(); setOpen(null); toast({ title: "File deleted" }); }, onError: (e: Error) => toast({ title: "Not deleted", description: e.message, variant: "destructive" }),
  });

  async function upload(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    if (files.some((f) => isMedia(f.type)) && !project.trim()) { toast({ title: "First type the project name", description: "So these photos are only ever used in that project's ads.", variant: "destructive" }); return; }
    let ok = 0;
    for (const f of files) {
      setBusy((n) => n + 1);
      try { await uploadFile(f, { project }); ok++; }
      catch (e) { toast({ title: "Upload failed", description: (e as Error).message, variant: "destructive" }); }
      finally { setBusy((n) => n - 1); }
    }
    if (ok) toast({ title: `${ok} file${ok > 1 ? "s" : ""} added${project.trim() ? ` to ${project.trim()}` : ""}`, description: project.trim() ? `In the chat, say: "use my ${project.trim()} photos".` : undefined });
    refresh();
  }
  async function changeProject(f: MediaFile) {
    const v = await askText({ title: "Which project is this file for?", value: f.project ?? "", confirmLabel: "Save", placeholder: "e.g. Bollineni Zion" });
    if (v === null || v === undefined) return;
    try { await setFileProject(f.fileId, v); refresh(); setOpen((o) => (o && o.fileId === f.fileId ? { ...o, project: v } : o)); toast({ title: "Project saved" }); }
    catch (e) { toast({ title: "Not saved", description: (e as Error).message, variant: "destructive" }); }
  }
  async function remove(f: MediaFile) {
    const used = f.usedIn ?? [];
    if (await askConfirm({
      title: `Delete ${f.name}?`,
      description: used.length
        ? `It is used in ${used.length} campaign${used.length > 1 ? "s" : ""} (${used.slice(0, 3).map((u) => u.name).join(", ")}${used.length > 3 ? "…" : ""}). Ads that use it may stop showing this ${kindOf(f) === "video" ? "video" : "photo"}.`
        : "It is not used in any campaign. This can't be undone.",
      confirmLabel: "Delete", tone: "danger",
    })) del.mutate(f.fileId);
  }

  const all = data?.files ?? [];
  const needle = q.trim().toLowerCase();
  const counts = { all: all.length, photo: all.filter((f) => kindOf(f) === "photo").length, video: all.filter((f) => kindOf(f) === "video").length, doc: all.filter((f) => kindOf(f) === "doc").length, noproject: all.filter((f) => isMedia(f.mime) && !f.project).length };
  const accounts = [...new Map(all.flatMap((f) => campaignsOf(f)).filter((u) => u.accountId).map((u) => [u.accountId!, accLabel(u)])).entries()].sort((x, y) => x[1].localeCompare(y[1]));
  const fromCounts = Object.fromEntries((Object.keys(FROM_LABEL) as From[]).map((k) => [k, k === "all" ? all.length : all.filter((f) => (f.from ?? "library") === k).length])) as Record<From, number>;
  const files = all.filter((f) => (kind === "all" || (kind === "noproject" ? isMedia(f.mime) && !f.project : kindOf(f) === kind))
    && (from === "all" || (f.from ?? "library") === from)
    && (!account || campaignsOf(f).some((u) => u.accountId === account))
    && (use === "all" || (use === "used" ? (f.usedIn?.length ?? 0) > 0 : (f.usedIn?.length ?? 0) === 0))
    && (!needle || f.name.toLowerCase().includes(needle) || (f.project ?? "").toLowerCase().includes(needle) || (f.chatTitle ?? "").toLowerCase().includes(needle)
      || campaignsOf(f).some((u) => `${u.name} ${u.accountName ?? ""} ${u.accountId ?? ""} ${fmtAcc(u.accountId)}`.toLowerCase().includes(needle))));
  // Page through files grouped by project (no-project files last), 40 a page.
  const sorted = [...files].sort((x, y) => (x.project ? 0 : 1) - (y.project ? 0 : 1) || (x.project ?? "").localeCompare(y.project ?? ""));
  const paged = usePaged(sorted, 40, `${needle}|${kind}|${from}|${account}|${use}`);
  const groups = new Map<string, MediaFile[]>();
  for (const f of paged.shown) { const k = f.project ?? ""; groups.set(k, [...(groups.get(k) ?? []), f]); }
  const KINDS: [Kind, string][] = [["all", "All"], ["photo", "Photos"], ["video", "Videos"], ["doc", "Documents"], ["noproject", "Needs a project"]];

  return (
    <div className="space-y-4"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}>
      <div className={`space-y-3 rounded-xl border-2 border-dashed p-4 ${drag ? "border-primary bg-primary/5" : "border-border"}`}>
        <ol className="grid gap-2 text-sm sm:grid-cols-3">
          {[["1", "Type the project name", "e.g. Bollineni Zion. Photos are only ever used for that project."], ["2", "Choose or drop files", "Photos, videos, PDFs, Excel. Files you attach in a chat land here too."], ["3", "Use them in the chat", `Say "use my <project> photos" and the AI picks them.`]].map(([n, h, b]) => (
            <li key={n} className="flex gap-2"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span><span className="min-w-0"><span className="block font-medium">{h}</span><span className="block text-xs text-muted-foreground">{b}</span></span></li>
          ))}
        </ol>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input list="media-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder="Project these are for, e.g. Bollineni Zion" className="sm:flex-1" aria-label="Project name" />
          <datalist id="media-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          <Button onClick={() => input.current?.click()} disabled={busy > 0}>
            {busy > 0 ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}{busy > 0 ? `Uploading ${busy}…` : "Choose files"}
          </Button>
          <input ref={input} type="file" multiple accept={CHAT_ACCEPT} className="hidden" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        </div>
        <p className="text-xs text-muted-foreground">Or drop files on this box. Photos: JPG, PNG, WebP up to 25 MB{myAccess.can("google_ads") ? " (no text on them for Google)" : ""}. Videos: MP4, MOV, WebM up to 95 MB{myAccess.can("meta_ads") ? ", used in Meta ads" : ""}{myAccess.can("google_ads") ? " (Google video ads need a YouTube link)" : ""}.</p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by project, campaign, account, file name or chat" className="pl-8" aria-label="Search files" />
        </div>
        <div className="flex flex-wrap gap-1">
          {KINDS.map(([k, l]) => (counts[k] || k === "all") ? (
            <Button key={k} size="sm" variant={kind === k ? "default" : "outline"} onClick={() => setKind(k)}
              className={k === "noproject" && kind !== k ? "border-amber-400 text-amber-800 dark:text-amber-300" : undefined}>{l} <span className="ml-1 opacity-70">{counts[k]}</span></Button>
          ) : null)}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select className="h-8 rounded-md border bg-background px-2" value={from} onChange={(e) => setFrom(e.target.value as From)} aria-label="Where the file came from">
          {(Object.keys(FROM_LABEL) as From[]).filter((k) => k === "all" || fromCounts[k]).map((k) => <option key={k} value={k}>{FROM_LABEL[k]} ({fromCounts[k]})</option>)}
        </select>
        <select className="h-8 max-w-[18rem] rounded-md border bg-background px-2" value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Ad account">
          <option value="">All ad accounts</option>
          {accounts.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
        </select>
        <select className="h-8 rounded-md border bg-background px-2" value={use} onChange={(e) => setUse(e.target.value as "all" | "used" | "unused")} aria-label="Used in a campaign">
          <option value="all">Used or not</option><option value="used">Used in a campaign</option><option value="unused">Not used yet</option>
        </select>
        {(from !== "all" || account || use !== "all") && <Button size="sm" variant="ghost" onClick={() => { setFrom("all"); setAccount(""); setUse("all"); }}>Clear filters</Button>}
      </div>

      {counts.noproject > 0 && kind !== "noproject" && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {counts.noproject} photo{counts.noproject > 1 ? "s/videos have" : "/video has"} no project yet, so the AI won't use {counts.noproject > 1 ? "them" : "it"} in ads. <button className="font-medium underline" onClick={() => setKind("noproject")}>Show them</button> and press <b>Project</b> on each.
        </p>
      )}

      {isLoading && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading…</p>}
      {!isLoading && files.length === 0 && <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{needle || kind !== "all" ? "Nothing matches." : "No files yet. Upload above, or attach photos in a chat: they show up here too."}</p>}

      {[...groups.entries()].map(([name, list]) => (
        <section key={name || "-"} className="space-y-2">
          <div className="flex min-w-0 items-center gap-2">
            <ProjectBadge project={name || undefined} />
            <span className="text-xs text-muted-foreground">{list.length} file{list.length > 1 ? "s" : ""}{!name && " · not used in ads until you set the project"}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {list.map((f) => (
              <div key={f.fileId} className="min-w-0 space-y-1.5 rounded-lg border bg-card p-2 text-xs">
                <button className="block w-full" onClick={() => setOpen(f)} title="Open"><MediaThumb f={f} className="pointer-events-none h-28 w-full" /></button>
                <button className="flex w-full min-w-0 items-center gap-1 text-left font-medium hover:underline" onClick={() => setOpen(f)}>
                  {isVideo(f.mime) ? <Film className="h-3 w-3 shrink-0 text-muted-foreground" /> : kindOf(f) === "doc" ? <FileText className="h-3 w-3 shrink-0 text-muted-foreground" /> : null}
                  <span className="truncate" title={f.name}>{f.name}</span>
                </button>
                <div className="truncate text-muted-foreground" title={`${f.by ?? ""} · ${when(f.createdAt)}`}>{f.by ?? "—"} · {when(f.createdAt)}</div>
                <div className="flex min-w-0 flex-wrap gap-1">
                  {f.from === "made" && <span className="inline-flex items-center gap-1 rounded bg-violet-100 px-1.5 py-0.5 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300" title="Made by the panel's creative engine">Made by panel</span>}
                  {f.from === "landing" && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300" title="Taken from the project's landing page">Landing page</span>}
                  {campaignsOf(f)[0] && <span className="block w-full truncate text-muted-foreground" title={campaignsOf(f).map((u) => `${u.name} (${accLabel(u)})`).join("\n")}>{campaignsOf(f)[0].name}{accLabel(campaignsOf(f)[0]) ? ` · ${accLabel(campaignsOf(f)[0])}` : ""}{campaignsOf(f).length > 1 ? ` +${campaignsOf(f).length - 1}` : ""}</span>}
                  {f.from === "chat" && <span className="inline-flex max-w-full items-center gap-1 truncate rounded bg-muted px-1.5 py-0.5" title={f.chatTitle ? `From the chat "${f.chatTitle}"` : "Attached in a chat"}><MessageSquare className="h-3 w-3 shrink-0" /><span className="truncate">{f.chatTitle ? f.chatTitle : "From a chat"}</span></span>}
                  {isMedia(f.mime) && ((f.usedIn?.length ?? 0) > 0
                    ? <span className="inline-flex items-center gap-1 rounded bg-emerald-100 px-1.5 py-0.5 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"><CheckCircle2 className="h-3 w-3" />In {f.usedIn!.length} campaign{f.usedIn!.length > 1 ? "s" : ""}</span>
                    : <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">Not used yet</span>)}
                </div>
                <Button size="sm" className="h-8 w-full px-2" title="See it large with all details" onClick={() => setOpen(f)}><Eye className="mr-1 h-3.5 w-3.5 shrink-0" />Preview</Button>
                <div className="flex gap-1">
                  {f.url && <Button size="sm" variant="outline" className="h-8 min-w-0 flex-1 px-1.5" title="Copy the link" onClick={() => { void navigator.clipboard?.writeText(f.url!); toast({ title: "Link copied" }); }}><Copy className="mr-1 hidden h-3 w-3 shrink-0 sm:inline" />Link</Button>}
                  {f.mine && <Button size="sm" variant="outline" className="h-8 min-w-0 flex-1 px-1.5" title="Set the project" onClick={() => void changeProject(f)}><Pencil className="mr-1 hidden h-3 w-3 shrink-0 sm:inline" />Project</Button>}
                  {f.mine && <Button size="sm" variant="ghost" className="tap relative h-8 shrink-0 px-1.5 text-red-600 dark:text-red-300" title="Delete" aria-label={`Delete ${f.name}`} onClick={() => void remove(f)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <Pager {...paged} label="files" />

      <Dialog open={!!open} onOpenChange={(o) => { if (!o) setOpen(null); }}>
        <DialogContent className="sm:max-w-2xl">
          {open && <>
            <DialogHeader>
              <DialogTitle className="pr-6">{open.name}</DialogTitle>
              <DialogDescription>{kindOf(open) === "photo" ? "Photo" : kindOf(open) === "video" ? "Video" : "Document"} · {fmtSize(open.size)} · {open.from === "made" ? "made" : "added"} by {open.by ?? "—"} on {when(open.createdAt)}</DialogDescription>
            </DialogHeader>
            {isMedia(open.mime) && open.url
              ? (isVideo(open.mime) ? <video src={open.url} controls playsInline className="max-h-[50dvh] w-full rounded-lg bg-black" /> : <img src={open.url} alt={open.name} className="max-h-[50dvh] w-full rounded-lg bg-muted object-contain" />)
              : <div className="flex h-32 items-center justify-center rounded-lg bg-muted"><FileText className="h-10 w-10 text-muted-foreground" /></div>}
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
              <dt className="text-muted-foreground">Project</dt><dd className="min-w-0"><ProjectBadge project={open.project} />{isMedia(open.mime) && !open.project && <span className="ml-2 text-xs text-amber-700 dark:text-amber-300">Not used in ads until it has a project.</span>}</dd>
              <dt className="text-muted-foreground">Where it came from</dt>
              <dd className="min-w-0">{open.from === "chat" ? (open.chatId ? <Link href={`/chat?c=${open.chatId}`} className="inline-flex items-center gap-1 text-primary underline"><MessageSquare className="h-3.5 w-3.5 shrink-0" />{open.chatTitle}</Link> : "Attached in a chat") : open.from === "landing" ? "Taken by the engine from the project's landing page (cropped to Google's shape)" : open.from === "made" ? "Made by the panel's creative engine (designed from the project's photos, logo and facts)" : "Uploaded here in the Library"}</dd>
              {(open.madeFor?.length ?? 0) > 0 && <>
                <dt className="text-muted-foreground">Made for</dt>
                <dd className="min-w-0"><ul className="space-y-0.5">{open.madeFor!.map((u) => <li key={u.id}><Link href={`/factory?run=${u.id}`} className="text-primary underline">{u.name}</Link>{accLabel(u) && <span className="text-muted-foreground"> · {accLabel(u)}</span>}</li>)}</ul></dd>
              </>}
              {isMedia(open.mime) && <>
                <dt className="text-muted-foreground">Used in</dt>
                <dd className="min-w-0">{(open.usedIn?.length ?? 0) === 0 ? "No campaign yet." : (
                  <ul className="space-y-0.5">{open.usedIn!.map((u) => <li key={u.id}><Link href={`/factory?run=${u.id}`} className="text-primary underline">{u.name}</Link>{accLabel(u) && <span className="text-muted-foreground"> · {accLabel(u)}</span>}<span className="text-xs text-muted-foreground"> · {u.status.replace(/_/g, " ")}</span></li>)}</ul>)}</dd>
              </>}
              {open.url && <><dt className="text-muted-foreground">Link</dt><dd className="min-w-0 break-all font-mono text-xs">{open.url}</dd></>}
            </dl>
            <div className="flex flex-wrap gap-2">
              {open.url && <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(open.url!); toast({ title: "Link copied" }); }}><Copy className="mr-1 h-4 w-4" />Copy link</Button>}
              {open.url && <Button variant="outline" asChild><a href={open.url} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-4 w-4" />Open full size</a></Button>}
              {open.mine && <Button variant="outline" onClick={() => void changeProject(open)}><Pencil className="mr-1 h-4 w-4" />Change project</Button>}
              {open.mine && <Button variant="ghost" className="text-red-600 dark:text-red-300" onClick={() => void remove(open)}><Trash2 className="mr-1 h-4 w-4" />Delete</Button>}
              {!open.mine && <span className="self-center text-xs text-muted-foreground">Only {open.by ?? "the uploader"} can change or delete this file.</span>}
            </div>
          </>}
        </DialogContent>
      </Dialog>
    </div>
  );
}

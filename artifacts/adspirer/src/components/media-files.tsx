import { useMemo, useRef, useState } from "react";
import { useMyAccess } from "@/components/my-access";
import { Pager, usePaged } from "@/components/pager";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, FileText, Film, Loader2, Pencil, Search, Tag, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { askConfirm, askText } from "@/components/ask";

/** A file uploaded in the panel chat. Photos and videos get a public link that the ad platforms download. */
export interface MediaFile { fileId: string; name: string; mime: string; size: number; url?: string; project?: string; createdAt?: string; mine?: boolean }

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

/**
 * The team's photos, videos and files, grouped by the project they are for.
 * A photo or video can be used in a campaign only when its project matches that campaign (checked by the server too).
 */
export function MediaLibrary({ initialQuery = "" }: { initialQuery?: string }) {
  const myAccess = useMyAccess();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, isLoading } = useTeamFiles();
  const projects = useRecentProjects();
  const [q, setQ] = useState(initialQuery);
  const [project, setProject] = useState("");
  const [busy, setBusy] = useState(0);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["uploads"] });
  const del = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/assistant/files/${id}`, { method: "DELETE", credentials: "include" }); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText); },
    onSuccess: refresh, onError: (e: Error) => toast({ title: "Not deleted", description: e.message, variant: "destructive" }),
  });

  async function upload(list: FileList | File[] | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    if (files.some((f) => isMedia(f.type)) && !project.trim()) { toast({ title: "Which project are these for?", description: "Type the project name first, so its photos never end up in another project's ads.", variant: "destructive" }); return; }
    for (const f of files) {
      setBusy((n) => n + 1);
      try { await uploadFile(f, { project }); }
      catch (e) { toast({ title: "Upload failed", description: (e as Error).message, variant: "destructive" }); }
      finally { setBusy((n) => n - 1); }
    }
    refresh();
  }

  const needle = q.trim().toLowerCase();
  const files = (data?.files ?? []).filter((f) => !needle || f.name.toLowerCase().includes(needle) || (f.project ?? "").toLowerCase().includes(needle));
  // Page through files grouped by project (no-project files last), 40 a page.
  const sorted = [...files].sort((x, y) => (x.project ? 0 : 1) - (y.project ? 0 : 1) || (x.project ?? "").localeCompare(y.project ?? ""));
  const paged = usePaged(sorted, 40, needle);
  const groups = new Map<string, MediaFile[]>();
  for (const f of paged.shown) { const k = f.project ?? ""; groups.set(k, [...(groups.get(k) ?? []), f]); }

  return (
    <div className="space-y-4"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(e.dataTransfer.files); }}>
      <div className={`space-y-2 rounded-lg border-2 border-dashed p-3 ${drag ? "border-primary bg-primary/5" : "border-border"}`}>
        <div className="text-sm font-medium">Add photos or videos</div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input list="media-projects" value={project} onChange={(e) => setProject(e.target.value)} placeholder="Project these are for, e.g. Bollineni Zion" className="sm:flex-1" />
          <datalist id="media-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
          <Button onClick={() => input.current?.click()} disabled={busy > 0}>
            {busy > 0 ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Choose files
          </Button>
          <input ref={input} type="file" multiple accept={CHAT_ACCEPT} className="hidden" onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
        </div>
        <p className="text-xs text-muted-foreground">Or drop files here. Photos: JPG, PNG, WebP (max 25 MB, no text on them for Google). Videos: MP4, MOV, WebM up to 95 MB{myAccess.can("meta_ads") ? ", used in Meta ads" : ""}{myAccess.can("google_ads") ? " (Google video ads need a YouTube link)" : ""}.</p>
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by project or file name" className="pl-8" />
      </div>

      {isLoading && <p className="text-sm text-muted-foreground"><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />Loading…</p>}
      {!isLoading && files.length === 0 && <p className="text-sm text-muted-foreground">{needle ? "Nothing matches." : "No files yet. Photos and videos you attach in chat show up here too."}</p>}

      {[...groups.entries()].map(([name, list]) => (
        <section key={name || "-"} className="space-y-2">
          <div className="flex items-center gap-2">
            <ProjectBadge project={name || undefined} />
            <span className="text-xs text-muted-foreground">{list.length} file{list.length > 1 ? "s" : ""}{!name && " · not used in ads until you set the project"}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {list.map((f) => (
              <div key={f.fileId} className="min-w-0 space-y-1 rounded-lg border bg-card p-2 text-xs">
                <MediaThumb f={f} />
                <div className="flex items-center gap-1">
                  {isVideo(f.mime) && <Film className="h-3 w-3 shrink-0 text-muted-foreground" />}
                  <span className="truncate" title={f.name}>{f.name}</span>
                </div>
                <div className="text-muted-foreground">{fmtSize(f.size)}</div>
                <div className="flex gap-1">
                  {f.url && <Button size="sm" variant="outline" className="h-7 flex-1 px-2" title="Copy link" onClick={() => { void navigator.clipboard?.writeText(f.url!); toast({ title: "Link copied" }); }}><Copy className="mr-1 h-3 w-3" />Link</Button>}
                  {f.mine && <Button size="sm" variant="ghost" className="h-7 px-2" title="Change project" onClick={async () => {
                    const v = await askText({ title: "Which project is this file for?", value: f.project ?? "", confirmLabel: "Save", placeholder: "e.g. Bollineni Zion" });
                    if (v === null || v === undefined) return;
                    try { await setFileProject(f.fileId, v); refresh(); toast({ title: "Project saved" }); } catch (e) { toast({ title: "Not saved", description: (e as Error).message, variant: "destructive" }); }
                  }}><Pencil className="h-3 w-3" /></Button>}
                  {f.mine && <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600 dark:text-red-300" title="Delete" onClick={async () => {
                    if (await askConfirm({ title: `Delete ${f.name}?`, description: "Ads already using this file may stop showing it.", confirmLabel: "Delete", tone: "danger" })) del.mutate(f.fileId);
                  }}><Trash2 className="h-3 w-3" /></Button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
      <Pager {...paged} label="files" />
    </div>
  );
}

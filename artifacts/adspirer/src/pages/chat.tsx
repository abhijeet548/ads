import { askConfirm, askText } from "@/components/ask";
import { useMyAccess } from "@/components/my-access";
import { takeAsk } from "@/lib/ask";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Copy, Menu, Bot, Film, FileText, Image as ImageIcon, Loader2, Paperclip, Pencil, Plus, Send, Trash2, X, CheckCircle2, AlertTriangle, Wrench, MessageCircleQuestion } from "lucide-react";
import { VoiceButton } from "@/components/voice";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { BulkPanel, ScopeBar, ScopePicker, type ChatScope } from "@/components/chat-scope";
import { CHAT_ACCEPT, MediaThumb, ProjectBadge, fileProblem, isMedia, isVideo, setFileProject, uploadFile, useRecentProjects } from "@/components/media-files";
import { Input } from "@/components/ui/input";
import { BuildProgress, dur, type RunProgress } from "@/components/factory-plain";

// ───────────── API ─────────────
async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/assistant${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

interface Session { id: string; title: string; updatedAt: string; busy?: boolean; ask?: string | null; askAt?: string | null }
interface Attachment { fileId: string; name: string; mime: string; size: number; url?: string; project?: string }
interface Message { id: number; role: "user" | "assistant"; text: string; attachments: Attachment[] | null; meta: any; createdAt: string }
interface Pending { key: string; name: string; mime: string; file?: Attachment; error?: string }

const SUGGESTIONS = [
  "Create a Google Search campaign for my project in Pune, ₹1500/day",
  "How are my Meta campaigns doing in the last 7 days?",
  "I'm attaching an Excel of projects: create one Meta Leads campaign per row",
  "Optimize my live Google campaign: what should we change?",
];

const isTouch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

function fmtSize(n: number) { return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`; }

export default function ChatPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [active, setActive] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false); // phones: chat list as a slide-over
  // Deep link from search: /chat?c=<id> opens that chat.
  const search = useSearch();
  useEffect(() => { const c = new URLSearchParams(search).get("c"); if (c) setActive(c); }, [search]);
  const { data: me } = useQuery({ queryKey: ["assistant-me"], queryFn: () => api("/me") });
  const { data: status } = useQuery({ queryKey: ["assistant-status"], queryFn: () => api<{ apiChat: boolean; engines?: { gemini: number; claude: number }; connectorUrl: string; brainWaiting: number }>("/status"), refetchInterval: 60000 });
  const guide = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("guide");
  const { data: list } = useQuery({ queryKey: ["chat-sessions"], queryFn: () => api<{ sessions: Session[] }>("/sessions"), refetchInterval: 15000 });
  // Chats that wait for an answer (the reply asks something, or a campaign from the chat needs input) go to the top,
  // newest question first; the rest keep their order (last used first).
  const sessions = useMemo((): Session[] => {
    const all = list?.sessions ?? [];
    const asking = all.filter((s) => s.ask).sort((a, b) => new Date(b.askAt ?? b.updatedAt).getTime() - new Date(a.askAt ?? a.updatedAt).getTime());
    return [...asking, ...all.filter((s) => !s.ask)];
  }, [list]);
  const askingCount = sessions.filter((s) => s.ask).length;

  useEffect(() => { if (!active && sessions.length && !ask) setActive(sessions[0].id); }, [sessions, active]);

  const create = useMutation({
    mutationFn: () => api<{ session: Session }>("/sessions", { method: "POST", body: "{}" }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["chat-sessions"] }); setActive(r.session.id); setListOpen(false); },
  });
  // "Ask the AI" from another page: open a new chat with the question typed in.
  const [ask] = useState(() => takeAsk());
  const [askFor, setAskFor] = useState<string | null>(null);
  useEffect(() => { if (ask && status?.apiChat) create.mutateAsync().then((r) => setAskFor(r.session.id)).catch(() => {}); }, [ask, status?.apiChat]);
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api(`/sessions/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["chat-sessions"] }),
  });
  const [toDelete, setToDelete] = useState<Session | null>(null);
  // Unfinished campaign work of the chat being deleted (shown in the popup; it moves to Discarded).
  const { data: delData } = useQuery({ queryKey: ["chat-unfinished", toDelete?.id], enabled: !!toDelete, queryFn: () => api<{ runs: { id: string; name: string; status: string }[]; built: number }>(`/sessions/${toDelete!.id}/unfinished`) });
  const delUnfinished = toDelete ? (delData?.runs ?? []) : [];
  const delBuilt = toDelete ? (delData?.built ?? 0) : 0;
  const filesNote = " Photos and files from this chat stay in the Library.";
  const builtNote0 = delBuilt ? ` ${delBuilt} campaign${delBuilt > 1 ? "s" : ""} from this chat ${delBuilt > 1 ? "are" : "is"} already built: ${delBuilt > 1 ? "they stay" : "it stays"} exactly as ${delBuilt > 1 ? "they are" : "it is"} (Campaigns page and ad account).` : " Campaigns already built are not touched.";
  const builtNote = builtNote0 + filesNote;
  // Long chat lists: search + 30 at a time ("Show more").
  const [chatQ, setChatQ] = useState("");
  const [chatLimit, setChatLimit] = useState(30);
  const filteredSessions = chatQ.trim() ? sessions.filter((s) => s.title.toLowerCase().includes(chatQ.trim().toLowerCase())) : sessions;
  const deleteChat = async (id: string, password: string) => {
    const r = await api<{ discarded?: number }>(`/sessions/${id}`, { method: "DELETE", body: JSON.stringify({ password }) });
    if (active === id) setActive(null);
    qc.invalidateQueries({ queryKey: ["chat-sessions"] });
    qc.invalidateQueries({ queryKey: ["agentic-runs"] });
    toast({ title: "Chat deleted", description: r.discarded ? `${r.discarded} unfinished campaign${r.discarded > 1 ? "s" : ""} moved to Campaigns → Discarded.` : undefined });
  };

  // No Claude API key: chat runs in the Claude app on the subscription; this page becomes the guide + uploads.
  if (!status) return null;
  if (!status.apiChat || guide) return <ClaudeMode connectorUrl={status.connectorUrl} brainWaiting={status.brainWaiting} apiChat={status.apiChat} />;

  return (
    // Fill the layout's main area edge to edge (it has padding + its own scroll).
    <div className="relative -m-4 flex h-[calc(100dvh-4rem)] sm:-m-6 lg:-m-8">
      {listOpen && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setListOpen(false)} />}
      {/* Sessions: fixed column on tablets/desktops, slide-over on phones */}
      <aside className={`${listOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-40 w-72 max-w-[85vw] flex-col border-r bg-card shadow-xl md:bg-muted/40 md:static md:z-auto md:flex md:w-64 md:shadow-none`}>
        <div className="p-3">
          <Button className="w-full" onClick={() => create.mutate()} disabled={create.isPending}><Plus className="mr-1 h-4 w-4" /> New chat</Button>
        </div>
        {sessions.length > 8 && (
          <div className="px-3 pb-2">
            <Input value={chatQ} onChange={(e) => { setChatQ(e.target.value); setChatLimit(30); }} placeholder="Search chats" className="h-8 text-sm" aria-label="Search chats" />
          </div>
        )}
        {askingCount > 0 && (
          <div className="mx-3 mb-2 flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
            <MessageCircleQuestion className="h-3.5 w-3.5 shrink-0" />
            {askingCount === 1 ? "1 chat is waiting for your answer" : `${askingCount} chats are waiting for your answer`}
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {sessions.length === 0 && <p className="px-2 text-xs text-muted-foreground">No chats yet.</p>}
          {chatQ && filteredSessions.length === 0 && <p className="px-2 text-xs text-muted-foreground">No chat matches.</p>}
          {filteredSessions.slice(0, chatLimit).map((s) => (
            <div key={s.id} onClick={() => { setActive(s.id); setListOpen(false); }} title={s.ask ? `Waiting for your answer: ${s.ask}` : undefined}
              className={`group mb-0.5 flex cursor-pointer items-center gap-1 rounded px-2 py-2 text-sm ${s.ask ? "border-l-4 border-amber-500 bg-amber-50/80 dark:bg-amber-950/40" : ""} ${active === s.id ? "bg-card shadow-sm" : s.ask ? "hover:bg-amber-100/80 dark:hover:bg-amber-900/40" : "hover:bg-muted"}`}>
              {s.busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" /> : s.ask ? <MessageCircleQuestion className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" /> : null}
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${s.ask ? "font-medium" : ""}`}>{s.title}</span>
                {s.ask && <span className="block truncate text-xs text-amber-800 dark:text-amber-300">{s.ask}</span>}
              </span>
              <button title="Rename" className="rounded p-1 hover:bg-muted md:hidden md:group-hover:block" onClick={(e) => {
                e.stopPropagation(); void askText({ title: "Rename chat", value: s.title, confirmLabel: "Rename" }).then((t) => { if (t) rename.mutate({ id: s.id, title: t }); });
              }}><Pencil className="h-3.5 w-3.5" /></button>
              <button title="Delete" className="rounded p-1 hover:bg-red-50 md:hidden md:group-hover:block dark:hover:bg-red-950/60" onClick={(e) => {
                e.stopPropagation(); setToDelete(s);
              }}><Trash2 className="h-3.5 w-3.5 text-red-600 dark:text-red-300" /></button>
            </div>
          ))}
          {filteredSessions.length > chatLimit && (
            <Button variant="ghost" size="sm" className="mt-1 w-full text-xs" onClick={() => setChatLimit((n) => n + 30)}>
              Show more ({filteredSessions.length - chatLimit} older)
            </Button>
          )}
        </div>
        {me && (
          <div className="border-t p-3 text-xs text-muted-foreground">
            Signed in as <b>{me.name ?? me.email}</b> <Badge variant="secondary" className="ml-1">{me.role}</Badge>
            {!me.canApprove && <div className="mt-1">You can create and change campaigns; the owner or a reviewer applies changes. New campaigns are switched on in your ad account.</div>}
            <MyClaude />
            <Link href="/library" className="mt-2 flex w-full items-center gap-1.5 rounded-md border bg-background px-2 py-1.5 text-left text-xs font-medium text-foreground hover:bg-muted"><ImageIcon className="h-3.5 w-3.5" />Library: photos, videos & files</Link>
          </div>
        )}
      </aside>


      <ConfirmDialog open={!!toDelete} onOpenChange={(o) => { if (!o) setToDelete(null); }}
        title="Delete this chat?" confirmLabel={delUnfinished.length ? `Delete chat and discard ${delUnfinished.length}` : "Delete chat"} requirePassword
        description={delUnfinished.length
          ? `The conversation is removed for good. ${delUnfinished.length} campaign${delUnfinished.length > 1 ? "s" : ""} from this chat ${delUnfinished.length > 1 ? "are" : "is"} not built yet: ${delUnfinished.length > 1 ? "they" : "it"} will stop and move to Campaigns → Discarded (you can restore from there).${builtNote}`
          : `The conversation and its messages are removed for good.${builtNote}`}
        details={toDelete && <div className="min-w-0"><div className="line-clamp-3 font-medium">{toDelete.title}</div><div className="text-xs text-muted-foreground">Last used {new Date(toDelete.updatedAt).toLocaleString()}</div>
          {delUnfinished.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-amber-800 dark:text-amber-300">{delUnfinished.slice(0, 6).map((r) => <li key={r.id}>{r.name} <span className="text-muted-foreground">(not built yet)</span></li>)}{delUnfinished.length > 6 && <li>… and {delUnfinished.length - 6} more</li>}</ul>}</div>}
        onConfirm={(pw) => deleteChat(toDelete!.id, pw)} />

      {/* Conversation */}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Button variant="outline" size="sm" onClick={() => setListOpen(true)}><Menu className="mr-1 h-4 w-4" />Chats</Button>
          <span className="flex-1 truncate text-sm font-medium">{sessions.find((s) => s.id === active)?.title ?? "Ads Assistant"}</span>
          <Button size="sm" variant="ghost" onClick={() => create.mutate()} title="New chat"><Plus className="h-4 w-4" /></Button>
        </div>
        {active ? <Conversation key={active} sessionId={active} initialText={active === askFor ? ask ?? undefined : undefined} /> : (
          <Empty onStart={() => create.mutate()} />
        )}
      </main>
    </div>
  );
}

function Empty({ onStart }: { onStart: () => void }) {
  const myAccess = useMyAccess();
  return (
    <div className="m-auto max-w-lg p-6 text-center">
      <Bot className="mx-auto mb-3 h-10 w-10 text-slate-400" />
      <h2 className="text-xl font-semibold">Ads Assistant</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Create, change and optimize {myAccess.platformsText} campaigns by chatting. Attach images, PDFs, Excel or CSV.
        Everything is built PAUSED; you switch new campaigns on yourself in your ad account.
      </p>
      <Button className="mt-4" onClick={onStart}><Plus className="mr-1 h-4 w-4" /> Start a chat</Button>
    </div>
  );
}

function Conversation({ sessionId, initialText }: { sessionId: string; initialText?: string }) {
  const qc = useQueryClient();
  const myAccess = useMyAccess();
  const { toast } = useToast();
  const [text, setText] = useState("");
  useEffect(() => { if (initialText) setText(initialText); }, [initialText]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const [msgLimit, setMsgLimit] = useState(150);
  const { data } = useQuery({
    queryKey: ["chat-messages", sessionId, msgLimit],
    queryFn: () => api<{ session: { scope?: ChatScope | null }; messages: Message[]; hasMore?: boolean; busy: boolean; progress: { step: string }[] }>(`/sessions/${sessionId}/messages?limit=${msgLimit}`),
    placeholderData: (prev) => prev,
    refetchInterval: (q) => (q.state.data?.busy ? 1500 : false),
  });
  const messages = data?.messages ?? [];
  const latestDraftId = Math.max(0, ...messages.filter((m) => m.meta?.drafts).map((m) => m.id));
  const busy = data?.busy ?? false;
  const step = data?.progress?.[data.progress.length - 1]?.step;

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, busy]);
  useEffect(() => { if (!busy) qc.invalidateQueries({ queryKey: ["chat-sessions"] }); }, [busy, qc]);

  // Which project the attached photos/videos are for (remembered per chat), so they never go into another project's ads.
  const projectKey = `drx_chat_project_${sessionId}`;
  const [project, setProject] = useState(() => localStorage.getItem(projectKey) ?? "");
  const [notForAds, setNotForAds] = useState(false);
  const recentProjects = useRecentProjects();

  async function upload(f: File) {
    const key = `${f.name}-${f.size}-${Math.random()}`;
    const problem = fileProblem(f);
    if (problem) { toast({ title: "Can't attach this file", description: problem, variant: "destructive" }); return; }
    setPending((p) => [...p, { key, name: f.name, mime: f.type }]);
    try {
      const file = await uploadFile(f, { sessionId, project: notForAds ? "" : project });
      setPending((p) => p.map((x) => (x.key === key ? { ...x, file } : x)));
    } catch (e) {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, error: (e as Error).message } : x)));
    }
  }
  const addFiles = (files: FileList | File[] | null) => { Array.from(files ?? []).forEach(upload); };

  const uploading = pending.some((p) => !p.file && !p.error);
  const mediaPending = pending.filter((p) => p.file && isMedia(p.file.mime));
  const needProject = mediaPending.length > 0 && !notForAds && !project.trim();
  const send = useMutation({
    mutationFn: async () => {
      // Tag the photos/videos with the project chosen above (or leave them untagged = never used in ads).
      const tag = notForAds ? "" : project.trim();
      await Promise.all(mediaPending.filter((p) => (p.file!.project ?? "") !== tag).map((p) => setFileProject(p.file!.fileId, tag)));
      if (tag) localStorage.setItem(projectKey, tag);
      const note = mediaPending.length ? (tag ? `\n\n(Attached ${mediaPending.length} photo/video file(s) for project: ${tag})` : `\n\n(Attached ${mediaPending.length} photo/video file(s) only to show you, NOT for ads)`) : "";
      return api(`/sessions/${sessionId}/messages`, {
        method: "POST", body: JSON.stringify({ text: text + note, fileIds: pending.flatMap((p) => (p.file ? [p.file.fileId] : [])) }),
      });
    },
    onSuccess: () => { setText(""); setPending([]); setNotForAds(false); if (box.current) box.current.style.height = "auto"; qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); qc.invalidateQueries({ queryKey: ["uploads"] }); qc.invalidateQueries({ queryKey: ["chat-unfinished", sessionId] }); },
    onError: (e: Error) => toast({ title: "Not sent", description: e.message, variant: "destructive" }),
  });
  const cont = useMutation({
    mutationFn: () => api(`/sessions/${sessionId}/continue`, { method: "POST", body: "{}" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }),
    onError: (e: Error) => toast({ title: "Could not continue", description: e.message, variant: "destructive" }),
  });
  const scope = data?.session?.scope ?? null;
  const needScope = !!data && (!scope || (scope.mode === "accounts" && !scope.accounts?.length));
  // The chat is waiting for the user: its last reply ends with a question (see ASK_RULE on the server).
  const lastMsg = messages[messages.length - 1];
  const waiting = !busy && !!lastMsg && lastMsg.role === "assistant" && !lastMsg.meta?.error && !!splitAsk(lastMsg.text).ask;
  useEffect(() => {
    if (!waiting) return;
    const strip = (t: string) => t.replace(/^● Your answer needed · /, "");
    const was = strip(document.title);
    document.title = `● Your answer needed · ${was}`;
    return () => { document.title = strip(document.title); };
  }, [waiting]);
  const canSend = !needScope && !busy && !send.isPending && !uploading && !needProject && (text.trim().length > 0 || pending.some((p) => p.file));

  if (needScope) {
    return (
      <div className="flex-1 overflow-y-auto">
        {messages.length > 0 && <p className="mx-auto max-w-3xl px-6 pt-4 text-xs text-muted-foreground">This chat started before account selection. Choose its accounts once to continue; your messages stay.</p>}
        <ScopePicker sessionId={sessionId} onDone={() => qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] })} />
      </div>
    );
  }

  return (
    <div className="relative flex h-full flex-col"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
      {drag && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-blue-400 bg-blue-50/70 text-sm font-medium dark:bg-blue-950/40">Drop files to attach</div>}

      {scope && <ScopeBar sessionId={sessionId} scope={scope} />}
      {scope?.mode === "bulk" && <BulkPanel sessionId={sessionId} onAskFix={(t) => { setText(t); box.current?.focus(); }} />}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
          {messages.length === 0 && !busy && (
            <div className="space-y-2 text-center">
              <p className="text-sm text-muted-foreground">Try one of these, or type anything:</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.filter((s) => myAccess.can(/Meta/.test(s) ? "meta_ads" : "google_ads")).map((s) => (
                  <button key={s} onClick={() => setText(s)} className="rounded border bg-card p-3 text-left text-sm hover:bg-muted/50">{s}</button>
                ))}
              </div>
            </div>
          )}
          {data?.hasMore && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" className="text-xs" onClick={() => setMsgLimit((n) => n + 150)}>Show earlier messages</Button>
            </div>
          )}
          {messages.map((m, i) => <MessageView key={m.id} m={m} prev={messages[i - 1]} sessionId={sessionId} latestDraftId={latestDraftId} waiting={waiting && i === messages.length - 1} />)}
          <ChatBuildProgress sessionId={sessionId} />
          {!busy && messages.length > 0 && messages[messages.length - 1].role === "assistant" && messages[messages.length - 1].meta?.error && (
            <div className="flex flex-wrap items-center gap-2 pl-10">
              <Button size="sm" onClick={() => cont.mutate()} disabled={cont.isPending}>
                {cont.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}Continue where it stopped
              </Button>
              <span className="text-xs text-muted-foreground">Fixed the problem (new token, key added, limit reset)? Your chat and work are saved, so it picks up from here.</span>
            </div>
          )}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {step ?? "Working…"}<ThinkingFor since={messages[messages.length - 1]?.role === "user" ? messages[messages.length - 1].createdAt : undefined} /></div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-3xl">
          {pending.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pending.map((p) => (
                <div key={p.key} className={`flex items-center gap-1 rounded border px-2 py-1 text-xs ${p.error ? "border-red-300 bg-red-50 dark:border-red-900/60 dark:bg-red-950/40" : "bg-muted/50"}`}>
                  {p.file?.url && isVideo(p.file.mime) ? <Film className="h-4 w-4" />
                    : p.file?.url ? <img src={p.file.url} alt="" className="h-8 w-8 rounded object-cover" />
                    : p.mime.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5" /> : p.mime.startsWith("video/") ? <Film className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                  <span className="max-w-[160px] truncate" title={p.error ?? p.name}>{p.name}</span>
                  {!p.file && !p.error && <Loader2 className="h-3 w-3 animate-spin" />}
                  {p.error && <span className="max-w-[220px] truncate text-red-700 dark:text-red-300" title={p.error}>{p.error}</span>}
                  <button title="Remove" aria-label={`Remove ${p.name}`} onClick={() => {
                    setPending((x) => x.filter((y) => y.key !== p.key));
                    // Not sent yet: remove the upload too, so it doesn't sit untagged in the Library.
                    if (p.file) void fetch(`/api/assistant/files/${p.file.fileId}`, { method: "DELETE", credentials: "include" });
                  }}><X className="h-3 w-3" /></button>
                </div>
              ))}
            </div>
          )}
          {mediaPending.length > 0 && (
            <div className={`mb-2 rounded-lg border p-2 text-xs ${needProject ? "border-amber-300 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/30" : "bg-muted/40"}`}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label htmlFor="chat-project" className="shrink-0 font-medium">{mediaPending.length === 1 ? "This photo/video is" : `These ${mediaPending.length} photos/videos are`} for project:</label>
                <Input id="chat-project" list="chat-projects" value={project} disabled={notForAds} onChange={(e) => setProject(e.target.value)} placeholder="e.g. Bollineni Zion" className="h-8 text-sm sm:flex-1" />
                <datalist id="chat-projects">{recentProjects.map((x) => <option key={x} value={x} />)}</datalist>
              </div>
              <label className="mt-1.5 flex items-center gap-1.5 text-muted-foreground">
                <input type="checkbox" checked={notForAds} onChange={(e) => setNotForAds(e.target.checked)} />
                Only to show the assistant (a screenshot etc.), not for ads
              </label>
              {needProject && <p className="mt-1 text-amber-800 dark:text-amber-300">Type the project name so these files are never used in another project's campaign.</p>}
            </div>
          )}
          <div className="flex items-end gap-2">
            <Button variant="outline" size="icon" title="Attach photos, videos (max 95 MB), PDF, Excel, CSV or text" aria-label="Attach files" onClick={() => fileInput.current?.click()}><Paperclip className="h-4 w-4" /></Button>
            <input ref={fileInput} type="file" multiple accept={CHAT_ACCEPT} className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <VoiceButton text={text} setText={(v) => { setText(v); if (box.current) { box.current.style.height = "auto"; box.current.style.height = `${Math.min(box.current.scrollHeight, 192)}px`; } }} />
            <Textarea
              ref={box} value={text} rows={1} placeholder={waiting ? "Type your answer here…" : isTouch ? "Message the Ads Assistant…" : "Message the Ads Assistant… (Shift+Enter for a new line)"}
              className={`max-h-48 min-h-[42px] resize-none ${waiting ? "border-amber-400 ring-2 ring-amber-300 dark:border-amber-600 dark:ring-amber-700" : ""}`}
              onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 192)}px`; }}
              onPaste={(e) => { const imgs = Array.from(e.clipboardData.files); if (imgs.length) { e.preventDefault(); addFiles(imgs); } }}
              // Desktop: Enter sends, Shift+Enter new line. Phones/tablets: Enter is a new line; the button sends.
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !isTouch) { e.preventDefault(); if (canSend) send.mutate(); } }}
            />
            <Button size="icon" onClick={() => send.mutate()} disabled={!canSend} title="Send">
              {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Type or press the mic to speak. New campaigns are always built PAUSED. You switch them on yourself in your ad account.</p>
        </div>
      </div>
    </div>
  );
}

/** "10:42 am" today; "18 Dec, 10:42 am" on other days. Full date and time on hover. */
/** "· 25 sec" counter while the AI is answering. */
function ThinkingFor({ since }: { since?: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  if (!since) return null;
  const sec = (Date.now() - new Date(since).getTime()) / 1000;
  return sec >= 2 ? <span className="tabular-nums">· {dur(sec)}</span> : null;
}

/** Campaigns sent from this chat: a progress bar while each builds, then "Built in X" and a link to check it. */
function ChatBuildProgress({ sessionId }: { sessionId: string }) {
  const { data } = useQuery({
    queryKey: ["chat-unfinished", sessionId],
    queryFn: () => api<{ runs: { id: string }[]; builds?: { id: string; name: string; status: string; progress: RunProgress | null; reason?: string }[] }>(`/sessions/${sessionId}/unfinished`),
    refetchInterval: (q) => ((q.state.data?.runs?.length ?? 0) > 0 ? 8000 : 30000),
  });
  const builds = (data?.builds ?? []).filter((b) => b.progress || b.status === "needs_input");
  if (!builds.length) return null;
  return (
    <div className="ml-10 space-y-2 rounded-xl border bg-card p-3">
      <div className="text-xs font-medium text-muted-foreground">Campaigns from this chat (built PAUSED)</div>
      {builds.map((b) => (
        <div key={b.id} className="space-y-1">
          <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate font-medium" title={b.name}>{b.name}</span>
            <Link href={`/factory?run=${b.id}`} className="shrink-0 text-xs text-primary underline">{(b.progress?.percent ?? 0) >= 100 ? "Check it" : "Open"}</Link>
          </div>
          {b.status === "needs_input"
            ? <div className="rounded-md border-2 border-amber-400 bg-amber-50 p-2 text-sm dark:border-amber-600 dark:bg-amber-950/40">
                <div className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300"><MessageCircleQuestion className="h-4 w-4" />Waiting for you</div>
                {b.reason && <p className="text-foreground">{b.reason}</p>}
                <p className="mt-1 text-[11px] text-amber-800/80 dark:text-amber-300/80">Answer here in the chat, or open it to fix it.</p>
              </div>
            : <BuildProgress p={b.progress} compact />}
        </div>
      ))}
    </div>
  );
}

function msgTime(iso: string): { short: string; full: string } {
  const d = new Date(iso); const today = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return { short: today ? t : `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${t}`, full: d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" }) };
}

/** Splits off the closing question of a reply (last paragraph ending with "?"), so the chat can highlight it. */
function splitAsk(text: string): { body: string; ask: string | null } {
  const t = (text ?? "").trimEnd();
  const parts = t.split(/\n{2,}/);
  const last = parts[parts.length - 1] ?? "";
  // A question mark in the closing paragraph (links don't count) = the reply waits for the user.
  const plain = last.replace(/\(?https?:\/\/\S+/g, "").replace(/`[^`]*`/g, "");
  if (/[?？]/.test(plain) && last.length < 1500) return { body: parts.slice(0, -1).join("\n\n"), ask: last };
  return { body: t, ask: null };
}

function MessageView({ m, sessionId, latestDraftId, prev, waiting }: { m: Message; sessionId: string; latestDraftId: number; prev?: Message; waiting?: boolean }) {
  const [preview, setPreview] = useState<Attachment | null>(null);
  const tm = msgTime(m.createdAt);
  // How long the AI took: from the question just before this reply.
  const took = m.role === "assistant" && prev?.role === "user" ? (new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime()) / 1000 : null;
  if (m.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <Dialog open={!!preview} onOpenChange={(o) => { if (!o) setPreview(null); }}>
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate pr-6">{preview?.name}</DialogTitle>
              <DialogDescription asChild><div><ProjectBadge project={preview?.project} /></div></DialogDescription>
            </DialogHeader>
            {preview?.url && (isVideo(preview.mime)
              ? <video src={preview.url} controls autoPlay playsInline className="max-h-[70dvh] w-full rounded bg-black" />
              : <img src={preview.url} alt={preview.name} className="max-h-[70dvh] w-full rounded object-contain" />)}
          </DialogContent>
        </Dialog>
        {(m.attachments ?? []).length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {m.attachments!.map((a) => a.url
              ? <button type="button" key={a.fileId} onClick={() => setPreview(a)} className="space-y-1 text-left" title={`${a.name} — click to view`}>
                  <MediaThumb f={a} className="h-24 w-[180px] border" />
                  <ProjectBadge project={a.project} />
                </button>
              : <a key={a.fileId} href={`/api/assistant/files/${a.fileId}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded border bg-card px-2 py-1 text-xs"><FileText className="h-3.5 w-3.5" />{a.name} · {fmtSize(a.size)}</a>)}
          </div>
        )}
        {m.text && <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-primary px-4 py-2 text-sm text-primary-foreground shadow-sm">{m.text}</div>}
        <time dateTime={m.createdAt} title={`Sent ${tm.full}`} className="text-[11px] text-muted-foreground">You · {tm.short}</time>
      </div>
    );
  }
  const meta = m.meta ?? {};
  const tools: { name: string; detail?: string; ok: boolean }[] = meta.tools ?? [];
  return (
    <div className="flex gap-3">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-950/40"><Bot className="h-4 w-4 text-blue-700 dark:text-blue-300" /></div>
      <div className="min-w-0 flex-1 space-y-2">
        {tools.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer"><Wrench className="mr-1 inline h-3 w-3" />Checked {tools.length} thing{tools.length > 1 ? "s" : ""}</summary>
            <ul className="mt-1 space-y-0.5 pl-4">
              {tools.map((t, i) => <li key={i}>{t.ok ? "✓" : "✗"} {t.name}{t.detail ? `: ${t.detail}` : ""}</li>)}
            </ul>
          </details>
        )}
        <div className="flex flex-wrap gap-x-1 text-[11px] text-muted-foreground">
          <time dateTime={m.createdAt} title={`Replied ${tm.full}`}>{tm.short}</time>
          {took !== null && took >= 1 && <span title="Time from your message to this reply">· replied in {dur(took)}</span>}
          {meta.provider && <span>· {meta.provider === "gemini" ? "Gemini (backup)" : meta.provider === "claude-code" ? (meta.via === "team-key" ? "Claude Code (team key)" : "Claude Code (your Claude plan)") : "Claude"}</span>}
        </div>
        {(() => {
          const prose = `prose prose-sm max-w-none dark:prose-invert text-foreground prose-p:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-headings:text-foreground prose-a:text-primary prose-code:text-foreground ${meta.error ? "text-red-700 dark:text-red-300" : ""}`;
          const md = (t: string) => <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>{t}</ReactMarkdown>;
          const { body, ask } = waiting ? splitAsk(m.text) : { body: m.text, ask: null };
          return (<>
            {body && <div className={prose}>{md(body)}</div>}
            {ask && (
              <div role="status" className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 shadow-sm dark:border-amber-600 dark:bg-amber-950/40">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300"><MessageCircleQuestion className="h-4 w-4" />Your answer needed</div>
                <div className={prose}>{md(ask)}</div>
                <div className="mt-1 text-[11px] text-amber-800/80 dark:text-amber-300/80">Reply in the box below; nothing moves on until you answer.</div>
              </div>
            )}
          </>);
        })()}
        {meta.drafts && <DraftCard draft={meta.drafts} submitted={meta.submitted} sessionId={sessionId} messageId={m.id} replaced={!meta.submitted && m.id < latestDraftId} />}
      </div>
    </div>
  );
}

function fmtAccount(id?: string): string {
  if (!id) return "?";
  return /^\d{10}$/.test(id) ? `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}` : id;
}

function opLine(o: any): string {
  if (o.type === "create") {
    const b = o.brief ?? {};
    return `Create ${b.campaignType ?? "?"} · ${b.businessName ?? ""} ${b.product ? `— ${b.product}` : ""} · ${b.locations?.join?.(", ") ?? ""} · ${b.dailyBudget ?? "?"} ${b.currency ?? ""}/day · account ${fmtAccount(b.adAccountId)}`;
  }
  if (o.type === "edit") return `Edit run ${o.runId.slice(0, 8)}: ${o.instruction}`;
  if (o.type === "optimize") return `Optimize run ${o.runId.slice(0, 8)}`;
  return `Import campaigns from ${o.platform}${o.adAccountId ? ` ${o.adAccountId}` : ""}`;
}

function DraftCard({ draft, submitted, sessionId, messageId, replaced }: { draft: any; submitted?: any; sessionId: string; messageId: number; replaced?: boolean }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const issues: { index: number; errors: string[] }[] = draft.issues ?? [];
  const submit = useMutation({
    mutationFn: () => api(`/sessions/${sessionId}/messages/${messageId}/submit`, { method: "POST", body: "{}" }),
    onSuccess: () => { toast({ title: "Submitted — building PAUSED", description: "Follow progress on the Campaigns page." }); qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); qc.invalidateQueries({ queryKey: ["chat-unfinished", sessionId] }); },
    onError: (e: Error) => toast({ title: "Not submitted", description: e.message, variant: "destructive" }),
  });
  const results: any[] = submitted?.results ?? [];
  const allIncomplete = draft.operations.length > 0 && issues.length >= draft.operations.length;
  return (
    <div className="rounded-lg border bg-card p-3 text-sm">
      <div className="mb-1 font-medium">Draft: {draft.summary}</div>
      <ol className="mb-2 list-decimal space-y-1 pl-5 text-xs">
        {draft.operations.map((o: any, i: number) => {
          const iss = issues.find((x) => x.index === i);
          const r = results.find((x) => x.index === i);
          return (
            <li key={i}>
              {opLine(o)}
              {iss && <div className="text-red-700 dark:text-red-300"><AlertTriangle className="mr-1 inline h-3 w-3" />Missing: {iss.errors.join("; ")}</div>}
              {r && <span className={r.ok ? "ml-1 text-green-700 dark:text-green-300" : "ml-1 text-red-700 dark:text-red-300"}>{r.ok ? "✓ queued" : `✗ ${(r.errors ?? []).join("; ")}`}</span>}
            </li>
          );
        })}
      </ol>
      {replaced ? (
        <div className="text-xs text-muted-foreground">Replaced by a newer draft below.</div>
      ) : submitted ? (
        <div className="flex items-center gap-2 text-xs text-green-700 dark:text-green-300">
          <CheckCircle2 className="h-4 w-4" /> Submitted by {submitted.by} · <Link href="/factory" className="underline">Open Campaigns</Link>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={async () => { if (await askConfirm({ title: `Submit ${draft.operations.length} item(s)?`, description: "New campaigns are built PAUSED: you switch them on yourself in your ad account. Changes to live campaigns wait for your OK on the Campaigns page.", confirmLabel: "Submit" })) submit.mutate(); }} disabled={submit.isPending || allIncomplete} title={allIncomplete ? "Answer the questions above first" : undefined}>
            {submit.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null} Submit
          </Button>
          {issues.length > 0 && <span className="text-xs text-red-700 dark:text-red-300">Some briefs are incomplete. Answer the questions above first, or submit the complete ones.</span>}
        </div>
      )}
    </div>
  );
}

// ───────────── Subscription mode (no API key): chat happens in the Claude app ─────────────

function CopyBox({ value, label }: { value: string; label?: string }) {
  const { toast } = useToast();
  return (
    <div className="flex items-stretch gap-2">
      <code className="flex-1 truncate rounded border bg-muted/50 px-2 py-1.5 text-xs">{value}</code>
      <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(value); toast({ title: `${label ?? "Text"} copied` }); }}><Copy className="mr-1 h-3.5 w-3.5" />Copy</Button>
    </div>
  );
}

const CLAUDE_PROMPTS = [
  "Create a Google Search campaign for <project> in <city>, ₹1500/day. Use my uploaded <project> images.",
  "I'm attaching an Excel of projects: create one Meta Leads campaign per row.",
  "How are my campaigns doing in the last 7 days? Give me a simple summary.",
  "Optimize my live campaign <name>.",
  "Process factory tasks.",
];
const PROJECT_INSTRUCTIONS = `You are our ads assistant. Always use the Digital Rubix connector tools. Create, edit and optimize campaigns only through the Campaign Factory (factory_submit_operations), then keep processing factory_next_brain_tasks until none remain. Everything is built PAUSED; I switch new campaigns on myself in the ad account (edits and optimisations are applied after approval in the panel). Ask one simple question at a time with a suggested answer. Use images uploaded in the panel (factory_list_uploads). Reply in Hinglish if I write Hinglish.`;

export function ClaudeMode({ connectorUrl, brainWaiting, apiChat }: { connectorUrl: string; brainWaiting: number; apiChat?: boolean }) {
  const myAccess = useMyAccess();
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm dark:border-blue-900/60 dark:bg-blue-950/40">
        {apiChat
          ? <>The chat inside this panel is on. <a className="font-medium underline" href="/chat">Back to the panel chat</a>. This page shows the other way: chatting from the Claude app.</>
          : <><b>Want the chat inside this panel?</b> Connect your own Claude Pro/Max plan here: <MyClaude /> Or the owner adds a free Gemini key in <a className="underline" href="/factory">Campaigns → Settings → AI keys</a>. Until then, use the Claude app as shown below.</>}
      </div>
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Bot className="h-6 w-6" /> Chat with Claude</h1>
        <p className="text-sm text-muted-foreground">
          Your team chats in the <b>Claude app</b> (claude.ai, desktop or phone) on your Claude subscription, with our connector.
          Claude can see your ad accounts, plan campaigns and send them to Campaigns. Everything is built PAUSED; you switch new campaigns on yourself in your ad account.
        </p>
      </div>

      {brainWaiting > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-violet-300 bg-violet-50 p-3 text-sm sm:flex-row sm:items-center sm:justify-between dark:border-violet-900/60 dark:bg-violet-950/40">
          <span><b>{brainWaiting} AI step(s)</b> are waiting for Claude. Open Claude and say: <i>"Process factory tasks"</i>.</span>
          <a href="https://claude.ai/new" target="_blank" rel="noreferrer"><Button size="sm">Open Claude</Button></a>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-lg border bg-card p-4">
          <div className="font-medium">1. Connect Claude (once per person)</div>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>Open <a className="underline" href="https://claude.ai/settings/connectors" target="_blank" rel="noreferrer">claude.ai → Settings → Connectors</a>.</li>
            <li>Click <b>Add custom connector</b>. Name: <b>Digital Rubix</b>. URL:</li>
          </ol>
          <CopyBox value={connectorUrl} label="Connector URL" />
          <ol start={3} className="list-decimal space-y-1 pl-5 text-sm">
            <li>Leave the advanced fields empty. Click <b>Connect</b>, then log in with your <b>panel email and password</b>.</li>
            <li>In a chat, turn the connector on (the tools / + menu).</li>
          </ol>
          <p className="text-xs text-muted-foreground">Claude Team plan: the owner can add the connector once for everyone (Admin settings → Connectors); each person still logs in. Works in the Claude phone and desktop apps too.</p>
        </div>

        <div className="space-y-2 rounded-lg border bg-card p-4">
          <div className="font-medium">2. Optional: a Claude Project for the team</div>
          <p className="text-sm">In Claude, create a Project <b>"Digital Rubix Ads"</b> and paste these instructions, so every chat starts right:</p>
          <CopyBox value={PROJECT_INSTRUCTIONS} label="Instructions" />
          <div className="pt-2 font-medium">3. Things you can say</div>
          <ul className="space-y-1">
            {CLAUDE_PROMPTS.filter((p) => myAccess.can(/Meta/.test(p) ? "meta_ads" : "google_ads")).map((p) => <li key={p}><CopyBox value={p} label="Prompt" /></li>)}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <a href="https://claude.ai/new" target="_blank" rel="noreferrer"><Button><Bot className="mr-1 h-4 w-4" />Open Claude</Button></a>
          </div>
        </div>
      </div>

      <Uploads />
    </div>
  );
}

function Uploads() {
  return (
    <div className="space-y-3 rounded-lg border bg-card p-4">
      <div>
        <div className="font-medium">4. Photos and videos for ads</div>
        <p className="text-sm text-muted-foreground">Ad platforms need links to your files. Upload them in the Library with the project they are for; then tell Claude "use my uploaded &lt;project&gt; photos". A file is only ever used for its own project.</p>
        <Button size="sm" variant="outline" className="mt-2" onClick={() => { window.history.pushState(null, "", "/library"); window.dispatchEvent(new PopStateEvent("popstate")); }}>Open the Library</Button>
      </div>
    </div>
  );
}

// ───────────── My Claude: connect the person's OWN Claude subscription ─────────────

export function MyClaude() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState("");
  const { data } = useQuery({ queryKey: ["claude-link"], queryFn: () => api<{ available: boolean; linked: boolean; hint?: string; serverLogin: boolean; lastError?: string }>("/claude-link") });
  const { data: status } = useQuery({ queryKey: ["assistant-status"], queryFn: () => api<{ engines?: { gemini: number; claude: number; claudeCode: number } }>("/status") });
  const save = useMutation({
    mutationFn: () => api("/claude-link", { method: "PUT", body: JSON.stringify({ token }) }),
    onSuccess: () => { setToken(""); setOpen(false); toast({ title: "Your Claude is connected", description: "Your chats now run on your own Claude plan." }); qc.invalidateQueries({ queryKey: ["claude-link"] }); qc.invalidateQueries({ queryKey: ["assistant-status"] }); },
    onError: (e: Error) => toast({ title: "Not connected", description: e.message, variant: "destructive" }),
  });
  const del = useMutation({
    mutationFn: () => api("/claude-link", { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["claude-link"] }); qc.invalidateQueries({ queryKey: ["assistant-status"] }); },
  });
  if (!data?.available) return null;
  return (
    <>
      <div className="mt-2 space-y-1 rounded border bg-card p-2 text-xs">
        <div className="font-medium text-foreground">Your chat runs on</div>
        <button className="flex w-full items-center justify-between gap-2 text-left hover:underline" onClick={() => setOpen(true)} title="Connect or change your own Claude plan">
          <span>1. Your Claude (My Claude)</span>
          {data.linked && data.lastError ? <span className="font-semibold text-amber-700 dark:text-amber-400">expired · update →</span> : data.linked || data.serverLogin ? <span className="text-emerald-700 dark:text-emerald-400">✓ on</span> : <span className="text-amber-700 dark:text-amber-400">connect →</span>}
        </button>
        <div className="flex justify-between"><span>2. Team Claude keys</span><span className={status?.engines?.claude ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}>{status?.engines?.claude ? `✓ ${status.engines.claude}` : "none"}</span></div>
        <div className="flex justify-between"><span>3. Gemini (backup)</span><span className={status?.engines?.gemini ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}>{status?.engines?.gemini ? `✓ ${status.engines.gemini}` : "none"}</span></div>
        <div className="text-[10px] text-muted-foreground">The first one that works answers. Team keys and Gemini are added by the workspace owner in Campaigns → Settings → AI keys.</div>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{data.linked ? "Update your Claude plan token" : "Connect your own Claude plan"}</DialogTitle>
            <DialogDescription>Your chats here will run on <b>your</b> Claude Pro / Max subscription (no API bill). It is used only for you, never for teammates or other customers.</DialogDescription>
          </DialogHeader>
          {data.linked && (
            <div className="flex items-center justify-between rounded border border-emerald-200 bg-emerald-50 p-2 text-sm dark:border-emerald-900/60 dark:bg-emerald-950/40">
              <span>Connected ({data.hint})</span>
              <Button size="sm" variant="ghost" className="text-red-600 dark:text-red-300" onClick={() => del.mutate()}>Disconnect</Button>
            </div>
          )}
          {data.linked && <p className="text-xs text-muted-foreground">Token expired or logged out? Make a new one with the steps below and click <b>Update token</b>. It replaces the old one, and your chats carry on.</p>}
          <ol className="list-decimal space-y-2 pl-5 text-sm">
            <li>On your own computer, install Claude Code (one time): see <a className="underline" href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer">code.claude.com → Setup</a>.</li>
            <li>Open a terminal and run: <CopyBox value="claude setup-token" label="Command" /></li>
            <li>Log in with <b>your</b> Claude account in the browser window that opens.</li>
            <li>Copy the token it prints (starts with <code>sk-ant-oat</code>) and paste it here:</li>
          </ol>
          <input type="password" autoComplete="off" className="w-full rounded border px-2 py-1.5 text-sm" placeholder="sk-ant-oat…" value={token} onChange={(e) => setToken(e.target.value)} />
          <p className="text-xs text-muted-foreground">Kept encrypted. Checked with one tiny message before saving (takes ~20 s). Do not share your token with anyone, and do not paste it in a chat.</p>
          <DialogFooter>
            <Button onClick={() => save.mutate()} disabled={!token.trim() || save.isPending}>{save.isPending ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" />Checking…</> : data.linked ? "Update token" : "Connect"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

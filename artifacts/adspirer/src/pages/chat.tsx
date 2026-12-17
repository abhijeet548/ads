import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Menu, Bot, FileText, Image as ImageIcon, Loader2, Paperclip, Pencil, Plus, Send, Trash2, X, CheckCircle2, AlertTriangle, Wrench } from "lucide-react";

// ───────────── API ─────────────
async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/assistant${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

interface Session { id: string; title: string; updatedAt: string; busy?: boolean }
interface Attachment { fileId: string; name: string; mime: string; size: number; url?: string }
interface Message { id: number; role: "user" | "assistant"; text: string; attachments: Attachment[] | null; meta: any; createdAt: string }
interface Pending { key: string; name: string; mime: string; file?: Attachment; error?: string }

const SUGGESTIONS = [
  "Create a Google Search campaign for my project in Pune, ₹1500/day",
  "How are my Meta campaigns doing in the last 7 days?",
  "I'm attaching an Excel of projects: create one Meta Leads campaign per row",
  "Optimize my live Google campaign: what should we change?",
];
const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,application/pdf,.csv,.tsv,.txt,.md,.json,.xlsx";

const isTouch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

function fmtSize(n: number) { return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`; }

export default function ChatPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [active, setActive] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false); // phones: chat list as a slide-over
  const { data: me } = useQuery({ queryKey: ["assistant-me"], queryFn: () => api("/me") });
  const { data: list } = useQuery({ queryKey: ["chat-sessions"], queryFn: () => api<{ sessions: Session[] }>("/sessions"), refetchInterval: 15000 });
  const sessions = list?.sessions ?? [];

  useEffect(() => { if (!active && sessions.length) setActive(sessions[0].id); }, [sessions, active]);

  const create = useMutation({
    mutationFn: () => api<{ session: Session }>("/sessions", { method: "POST", body: "{}" }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["chat-sessions"] }); setActive(r.session.id); setListOpen(false); },
  });
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => api(`/sessions/${id}`, { method: "PATCH", body: JSON.stringify({ title }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["chat-sessions"] }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/sessions/${id}`, { method: "DELETE" }),
    onSuccess: (_r, id) => { if (active === id) setActive(null); qc.invalidateQueries({ queryKey: ["chat-sessions"] }); },
    onError: (e: Error) => toast({ title: "Not deleted", description: e.message, variant: "destructive" }),
  });

  return (
    // Fill the layout's main area edge to edge (it has padding + its own scroll).
    <div className="relative -m-4 flex h-[calc(100dvh-4rem)] sm:-m-6 lg:-m-8">
      {listOpen && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setListOpen(false)} />}
      {/* Sessions: fixed column on tablets/desktops, slide-over on phones */}
      <aside className={`${listOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-40 w-72 max-w-[85vw] flex-col border-r bg-slate-50 shadow-xl md:static md:z-auto md:flex md:w-64 md:shadow-none`}>
        <div className="p-3">
          <Button className="w-full" onClick={() => create.mutate()} disabled={create.isPending}><Plus className="mr-1 h-4 w-4" /> New chat</Button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {sessions.length === 0 && <p className="px-2 text-xs text-muted-foreground">No chats yet.</p>}
          {sessions.map((s) => (
            <div key={s.id} onClick={() => { setActive(s.id); setListOpen(false); }}
              className={`group mb-0.5 flex cursor-pointer items-center gap-1 rounded px-2 py-2 text-sm ${active === s.id ? "bg-white shadow-sm" : "hover:bg-white/70"}`}>
              {s.busy ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" /> : null}
              <span className="flex-1 truncate">{s.title}</span>
              <button title="Rename" className="rounded p-1 hover:bg-slate-100 md:hidden md:group-hover:block" onClick={(e) => {
                e.stopPropagation(); const t = prompt("Rename chat", s.title); if (t?.trim()) rename.mutate({ id: s.id, title: t.trim() });
              }}><Pencil className="h-3.5 w-3.5" /></button>
              <button title="Delete" className="rounded p-1 hover:bg-red-50 md:hidden md:group-hover:block" onClick={(e) => {
                e.stopPropagation(); if (confirm(`Delete "${s.title}"? This cannot be undone.`)) remove.mutate(s.id);
              }}><Trash2 className="h-3.5 w-3.5 text-red-600" /></button>
            </div>
          ))}
        </div>
        {me && (
          <div className="border-t p-3 text-xs text-muted-foreground">
            Signed in as <b>{me.name ?? me.email}</b> <Badge variant="secondary" className="ml-1">{me.role}</Badge>
            {!me.canApprove && <div className="mt-1">You can create and change campaigns; the owner or a reviewer approves go-live.</div>}
          </div>
        )}
      </aside>

      {/* Conversation */}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2 md:hidden">
          <Button variant="outline" size="sm" onClick={() => setListOpen(true)}><Menu className="mr-1 h-4 w-4" />Chats</Button>
          <span className="flex-1 truncate text-sm font-medium">{sessions.find((s) => s.id === active)?.title ?? "Ads Assistant"}</span>
          <Button size="sm" variant="ghost" onClick={() => create.mutate()} title="New chat"><Plus className="h-4 w-4" /></Button>
        </div>
        {active ? <Conversation key={active} sessionId={active} /> : (
          <Empty onStart={() => create.mutate()} />
        )}
      </main>
    </div>
  );
}

function Empty({ onStart }: { onStart: () => void }) {
  return (
    <div className="m-auto max-w-lg p-6 text-center">
      <Bot className="mx-auto mb-3 h-10 w-10 text-slate-400" />
      <h2 className="text-xl font-semibold">Ads Assistant</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Create, change and optimize Google and Meta campaigns by chatting. Attach images, PDFs, Excel or CSV.
        Everything is built PAUSED; nothing spends money until it is approved.
      </p>
      <Button className="mt-4" onClick={onStart}><Plus className="mr-1 h-4 w-4" /> Start a chat</Button>
    </div>
  );
}

function Conversation({ sessionId }: { sessionId: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [pending, setPending] = useState<Pending[]>([]);
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const { data } = useQuery({
    queryKey: ["chat-messages", sessionId],
    queryFn: () => api<{ messages: Message[]; busy: boolean; progress: { step: string }[] }>(`/sessions/${sessionId}/messages`),
    refetchInterval: (q) => (q.state.data?.busy ? 1500 : false),
  });
  const messages = data?.messages ?? [];
  const latestDraftId = Math.max(0, ...messages.filter((m) => m.meta?.drafts).map((m) => m.id));
  const busy = data?.busy ?? false;
  const step = data?.progress?.[data.progress.length - 1]?.step;

  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, busy]);
  useEffect(() => { if (!busy) qc.invalidateQueries({ queryKey: ["chat-sessions"] }); }, [busy, qc]);

  async function upload(f: File) {
    const key = `${f.name}-${f.size}-${Math.random()}`;
    if (f.size > 25 * 1024 * 1024) { toast({ title: `${f.name} is over 25 MB`, variant: "destructive" }); return; }
    setPending((p) => [...p, { key, name: f.name, mime: f.type }]);
    try {
      const res = await fetch("/api/assistant/files", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": f.type || "application/octet-stream", "X-File-Name": encodeURIComponent(f.name) }, body: f,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? res.statusText);
      setPending((p) => p.map((x) => (x.key === key ? { ...x, file: body.file } : x)));
    } catch (e) {
      setPending((p) => p.map((x) => (x.key === key ? { ...x, error: (e as Error).message } : x)));
    }
  }
  const addFiles = (files: FileList | File[] | null) => { Array.from(files ?? []).forEach(upload); };

  const uploading = pending.some((p) => !p.file && !p.error);
  const send = useMutation({
    mutationFn: () => api(`/sessions/${sessionId}/messages`, {
      method: "POST", body: JSON.stringify({ text, fileIds: pending.flatMap((p) => (p.file ? [p.file.fileId] : [])) }),
    }),
    onSuccess: () => { setText(""); setPending([]); if (box.current) box.current.style.height = "auto"; qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); },
    onError: (e: Error) => toast({ title: "Not sent", description: e.message, variant: "destructive" }),
  });
  const canSend = !busy && !send.isPending && !uploading && (text.trim().length > 0 || pending.some((p) => p.file));

  return (
    <div className="relative flex h-full flex-col"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}>
      {drag && <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center border-2 border-dashed border-blue-400 bg-blue-50/70 text-sm font-medium">Drop files to attach</div>}

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
          {messages.length === 0 && !busy && (
            <div className="space-y-2 text-center">
              <p className="text-sm text-muted-foreground">Try one of these, or type anything:</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => setText(s)} className="rounded border bg-white p-3 text-left text-sm hover:bg-slate-50">{s}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => <MessageView key={m.id} m={m} sessionId={sessionId} latestDraftId={latestDraftId} />)}
          {busy && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {step ?? "Working…"}</div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      {/* Composer */}
      <div className="border-t bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-3xl">
          {pending.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-2">
              {pending.map((p) => (
                <div key={p.key} className={`flex items-center gap-1 rounded border px-2 py-1 text-xs ${p.error ? "border-red-300 bg-red-50" : "bg-slate-50"}`}>
                  {p.file?.url ? <img src={p.file.url} alt="" className="h-6 w-6 rounded object-cover" /> : p.mime.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                  <span className="max-w-[160px] truncate">{p.name}</span>
                  {!p.file && !p.error && <Loader2 className="h-3 w-3 animate-spin" />}
                  {p.error && <span className="text-red-700">failed</span>}
                  <button onClick={() => setPending((x) => x.filter((y) => y.key !== p.key))}><X className="h-3 w-3" /></button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-end gap-2">
            <Button variant="outline" size="icon" title="Attach files (images, PDF, Excel, CSV, text)" onClick={() => fileInput.current?.click()}><Paperclip className="h-4 w-4" /></Button>
            <input ref={fileInput} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
            <Textarea
              ref={box} value={text} rows={1} placeholder={isTouch ? "Message the Ads Assistant…" : "Message the Ads Assistant… (Shift+Enter for a new line)"}
              className="max-h-48 min-h-[42px] resize-none"
              onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 192)}px`; }}
              onPaste={(e) => { const imgs = Array.from(e.clipboardData.files); if (imgs.length) { e.preventDefault(); addFiles(imgs); } }}
              // Desktop: Enter sends, Shift+Enter new line. Phones/tablets: Enter is a new line; the button sends.
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !isTouch) { e.preventDefault(); if (canSend) send.mutate(); } }}
            />
            <Button size="icon" onClick={() => send.mutate()} disabled={!canSend} title="Send">
              {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">The assistant prepares work; you click Submit. Campaigns are built PAUSED and need approval before they spend.</p>
        </div>
      </div>
    </div>
  );
}

function MessageView({ m, sessionId, latestDraftId }: { m: Message; sessionId: string; latestDraftId: number }) {
  if (m.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        {(m.attachments ?? []).length > 0 && (
          <div className="flex flex-wrap justify-end gap-2">
            {m.attachments!.map((a) => a.url
              ? <a key={a.fileId} href={a.url} target="_blank" rel="noreferrer"><img src={a.url} alt={a.name} className="h-24 max-w-[180px] rounded border object-cover" /></a>
              : <a key={a.fileId} href={`/api/assistant/files/${a.fileId}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded border bg-white px-2 py-1 text-xs"><FileText className="h-3.5 w-3.5" />{a.name} · {fmtSize(a.size)}</a>)}
          </div>
        )}
        {m.text && <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-slate-900 px-4 py-2 text-sm text-white">{m.text}</div>}
      </div>
    );
  }
  const meta = m.meta ?? {};
  const tools: { name: string; detail?: string; ok: boolean }[] = meta.tools ?? [];
  return (
    <div className="flex gap-3">
      <div className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100"><Bot className="h-4 w-4 text-blue-700" /></div>
      <div className="min-w-0 flex-1 space-y-2">
        {tools.length > 0 && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer"><Wrench className="mr-1 inline h-3 w-3" />Checked {tools.length} thing{tools.length > 1 ? "s" : ""}</summary>
            <ul className="mt-1 space-y-0.5 pl-4">
              {tools.map((t, i) => <li key={i}>{t.ok ? "✓" : "✗"} {t.name}{t.detail ? `: ${t.detail}` : ""}</li>)}
            </ul>
          </details>
        )}
        <div className={`prose prose-sm max-w-none ${meta.error ? "text-red-700" : ""}`}>
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: (p) => <a {...p} target="_blank" rel="noreferrer" /> }}>{m.text}</ReactMarkdown>
        </div>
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
    onSuccess: () => { toast({ title: "Submitted — building PAUSED", description: "Follow progress in Campaign Factory." }); qc.invalidateQueries({ queryKey: ["chat-messages", sessionId] }); },
    onError: (e: Error) => toast({ title: "Not submitted", description: e.message, variant: "destructive" }),
  });
  const results: any[] = submitted?.results ?? [];
  const allIncomplete = draft.operations.length > 0 && issues.length >= draft.operations.length;
  return (
    <div className="rounded-lg border bg-white p-3 text-sm">
      <div className="mb-1 font-medium">Draft: {draft.summary}</div>
      <ol className="mb-2 list-decimal space-y-1 pl-5 text-xs">
        {draft.operations.map((o: any, i: number) => {
          const iss = issues.find((x) => x.index === i);
          const r = results.find((x) => x.index === i);
          return (
            <li key={i}>
              {opLine(o)}
              {iss && <div className="text-red-700"><AlertTriangle className="mr-1 inline h-3 w-3" />Missing: {iss.errors.join("; ")}</div>}
              {r && <span className={r.ok ? "ml-1 text-green-700" : "ml-1 text-red-700"}>{r.ok ? "✓ queued" : `✗ ${(r.errors ?? []).join("; ")}`}</span>}
            </li>
          );
        })}
      </ol>
      {replaced ? (
        <div className="text-xs text-muted-foreground">Replaced by a newer draft below.</div>
      ) : submitted ? (
        <div className="flex items-center gap-2 text-xs text-green-700">
          <CheckCircle2 className="h-4 w-4" /> Submitted by {submitted.by} · <Link href="/factory" className="underline">Open Campaign Factory</Link>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => { if (confirm(`Submit ${draft.operations.length} operation(s)? They are built PAUSED and wait for approval.`)) submit.mutate(); }} disabled={submit.isPending || allIncomplete} title={allIncomplete ? "Answer the questions above first" : undefined}>
            {submit.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null} Submit
          </Button>
          {issues.length > 0 && <span className="text-xs text-red-700">Some briefs are incomplete. Answer the questions above first, or submit the complete ones.</span>}
        </div>
      )}
    </div>
  );
}

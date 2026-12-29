import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronLeft, ChevronRight, Bot, MousePointerClick, ShieldAlert, Download } from "lucide-react";

interface Row { id: number; actorId: string | null; actorEmail: string | null; kind: "action" | "tool" | "denied"; action: string; target: string | null; ok: number; via: string | null; ip: string | null; createdAt: string }
interface Resp { rows: Row[]; total: number; limit: number; offset: number; people: { id: string; email: string; name: string | null }[] }

const KIND: Record<string, { label: string; icon: ReactNode }> = {
  action: { label: "Change in the panel", icon: <MousePointerClick className="h-3.5 w-3.5" /> },
  tool: { label: "AI action on an ad account", icon: <Bot className="h-3.5 w-3.5" /> },
  denied: { label: "Refused (no access)", icon: <ShieldAlert className="h-3.5 w-3.5" /> },
};
const VIA: Record<string, string> = { panel: "Panel", chat: "Panel chat", claude: "Claude app" };

/** Who did what (server-paged, 50 a page). Owner sees the whole team; a member only their own lines. */
export function ActivityLog() {
  const [actor, setActor] = useState("all");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [topic, setTopic] = useState<"" | "team">("");
  const [offset, setOffset] = useState(0);
  const limit = 50;
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (actor !== "all") params.set("actor", actor);
  if (kind !== "all") params.set("kind", kind);
  if (q.trim()) params.set("q", q.trim());
  if (from) params.set("from", new Date(`${from}T00:00:00`).toISOString());
  if (to) params.set("to", new Date(`${to}T23:59:59`).toISOString());
  if (topic) params.set("topic", topic);
  const { data, isLoading } = useQuery<Resp>({
    queryKey: ["team-activity", actor, kind, q.trim(), from, to, topic, offset],
    queryFn: async () => { const r = await fetch(`/api/assistant/team/activity?${params}`, { credentials: "include" }); if (!r.ok) throw new Error("activity"); return r.json(); },
    refetchInterval: 30000, placeholderData: (p) => p,
  });
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const reset = () => setOffset(0);
  const name = (r: Row) => data?.people.find((p) => p.id === r.actorId)?.name || r.actorEmail || "—";

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div>
          <CardTitle className="text-base">Activity log</CardTitle>
          <CardDescription>Who did what: every change in the panel, every AI action on an ad account (panel chat and Claude app), and every action refused for lack of access. Passwords and keys are never stored.</CardDescription>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_2fr]">
          <Select value={actor} onValueChange={(v) => { setActor(v); reset(); }}>
            <SelectTrigger aria-label="Person"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {(data?.people ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name || p.email}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={kind} onValueChange={(v) => { setKind(v); reset(); }}>
            <SelectTrigger aria-label="Type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {Object.entries(KIND).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input value={q} onChange={(e) => { setQ(e.target.value); reset(); }} placeholder="Search (e.g. campaign, chat, tool name, email)" aria-label="Search activity" />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">From</span>
          <Input type="date" className="h-8 w-40" value={from} onChange={(e) => { setFrom(e.target.value); reset(); }} aria-label="From date" />
          <span className="text-muted-foreground">to</span>
          <Input type="date" className="h-8 w-40" value={to} onChange={(e) => { setTo(e.target.value); reset(); }} aria-label="To date" />
          <Button size="sm" variant={topic === "team" ? "default" : "outline"} onClick={() => { setTopic(topic === "team" ? "" : "team"); reset(); }}>Team &amp; access changes</Button>
          {(from || to || topic || q || actor !== "all" || kind !== "all") && <Button size="sm" variant="ghost" onClick={() => { setFrom(""); setTo(""); setTopic(""); setQ(""); setActor("all"); setKind("all"); reset(); }}>Clear filters</Button>}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { const p = new URLSearchParams(params); p.delete("limit"); p.delete("offset"); p.set("format", "csv"); window.location.href = `/api/assistant/team/activity?${p}`; }}><Download className="mr-1 h-3 w-3" />CSV</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {!isLoading && rows.length === 0 && <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nothing recorded{q || actor !== "all" || kind !== "all" || from || to || topic ? " for this filter" : " yet"}.</p>}
        <ul className="divide-y rounded-lg border">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-1 p-3 text-sm sm:flex-row sm:items-start sm:gap-3">
              <span className="w-36 shrink-0 text-xs text-muted-foreground">{new Date(r.createdAt).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium">{name(r)}</span>
                  <span className={r.ok ? "" : "text-red-700 dark:text-red-300"}>{r.action}</span>
                  {!r.ok && r.kind !== "denied" && <Badge variant="outline" className="text-red-700 dark:text-red-300">failed</Badge>}
                </div>
                {r.target && <div className="break-words text-xs text-muted-foreground">{r.target}</div>}
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                <Badge variant="secondary" className={`gap-1 ${r.kind === "denied" ? "text-red-700 dark:text-red-300" : ""}`}>{KIND[r.kind]?.icon}{KIND[r.kind]?.label ?? r.kind}</Badge>
                {r.via && <span>{VIA[r.via] ?? r.via}</span>}
                {r.ip && <code className="hidden md:inline">{r.ip}</code>}
              </div>
            </li>
          ))}
        </ul>
        {total > limit && (
          <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
            <span>{offset + 1}–{Math.min(total, offset + limit)} of {total} entries</span>
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
              <span>Page {Math.floor(offset / limit) + 1} of {Math.ceil(total / limit)}</span>
              <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </nav>
        )}
      </CardContent>
    </Card>
  );
}

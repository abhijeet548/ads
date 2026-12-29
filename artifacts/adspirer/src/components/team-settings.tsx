import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import { RotateCcw, Save, ShieldCheck } from "lucide-react";

interface Item {
  id: string; label: string; help?: string; kind: "number" | "text" | "list" | "toggle" | "choice";
  unit?: string; choices?: string[]; min?: number; max?: number; value: unknown; defaultValue: unknown; changed: boolean;
}
interface Data { groups: { name: string; items: Item[] }[]; changedCount: number; updatedAt: string | null; canEdit: boolean }

async function call<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/agentic${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const asText = (v: unknown) => (Array.isArray(v) ? v.join("\n") : String(v ?? ""));

/** Campaigns → Settings → Team settings: every changeable setting in plain words; save / reset need the admin password. */
export function TeamSettings() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<Data>({ queryKey: ["team-settings"], queryFn: () => call("/team-settings") });
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | { kind: "save" } | { kind: "reset"; ids?: string[]; label: string }>(null);
  const [password, setPassword] = useState("");

  const items = useMemo(() => new Map((data?.groups ?? []).flatMap((g) => g.items).map((i) => [i.id, i])), [data]);
  // Only real changes: a draft equal to the saved value is not a change.
  const pending = Object.entries(draft).filter(([id, v]) => {
    const it = items.get(id);
    if (!it) return false;
    const val = it.kind === "list" ? String(v).split("\n").map((x) => x.trim()).filter(Boolean) : it.kind === "number" ? Number(v) : v;
    return !same(val, it.value);
  });

  const done = (msg: string) => (r: any) => {
    setAsk(null); setPassword(""); setDraft({});
    qc.setQueryData(["team-settings"], { ...r, canEdit: data?.canEdit });
    qc.invalidateQueries({ queryKey: ["team-settings"] }); qc.invalidateQueries({ queryKey: ["playbooks"] });
    toast({ title: msg, description: r.errors?.length ? r.errors.join(" · ") : "New campaigns use it from now on. Campaigns already started keep their settings." });
  };
  const save = useMutation({
    mutationFn: () => call("/team-settings", { method: "PUT", body: JSON.stringify({ password, values: Object.fromEntries(pending) }) }),
    onSuccess: done("Settings saved"),
    onError: (e: Error) => toast({ title: "Not saved", description: e.message, variant: "destructive" }),
  });
  const reset = useMutation({
    mutationFn: (ids?: string[]) => call("/team-settings/reset", { method: "POST", body: JSON.stringify({ password, ids }) }),
    onSuccess: done("Back to the best settings"),
    onError: (e: Error) => toast({ title: "Not reset", description: e.message, variant: "destructive" }),
  });

  if (isLoading || !data) return <p className="p-4 text-sm text-muted-foreground">Loading settings…</p>;
  const edit = data.canEdit;

  const field = (it: Item) => {
    const v = draft[it.id] ?? (it.kind === "list" ? asText(it.value) : it.value);
    const set = (x: unknown) => setDraft((d) => ({ ...d, [it.id]: x }));
    if (it.kind === "toggle") return <Switch checked={!!v} onCheckedChange={set} disabled={!edit} />;
    if (it.kind === "choice") return (
      <Select value={String(v)} onValueChange={set} disabled={!edit}>
        <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
        <SelectContent>{(it.choices ?? []).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
      </Select>
    );
    if (it.kind === "number") return (
      <div className="flex items-center gap-2">
        {it.unit?.startsWith("₹") && <span className="text-sm">₹</span>}
        <Input type="number" className="w-32" value={String(v)} min={it.min} max={it.max} onChange={(e) => set(e.target.value)} disabled={!edit} />
        {it.unit && <span className="text-sm text-muted-foreground">{it.unit.replace(/^₹\s*/, "")}</span>}
      </div>
    );
    if (it.kind === "text") return <Input className="max-w-md" value={String(v)} onChange={(e) => set(e.target.value)} disabled={!edit} />;
    const lines = String(v).split("\n").filter((x) => x.trim()).length;
    return (
      <div>
        <Textarea className="min-h-[120px] text-sm" value={String(v)} onChange={(e) => set(e.target.value)} disabled={!edit} />
        <p className="mt-1 text-xs text-muted-foreground">{lines} line(s). One per line: add a new line to add, delete a line to remove.</p>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4" />Team settings</CardTitle>
          <CardDescription>
            Everything the team can change for new campaigns: negative keywords, places, bids, budgets, audiences, buttons and the process notes per campaign type (these are the campaign playbooks in simple form). Today's settings are the tested best ones; <b>Reset everything to best</b> brings them back at any time.
            Business facts, brand voice and client preferences are not here: they live in <Link href="/skills" className="text-primary underline">AI rules &amp; memory</Link>.
            Saving or resetting asks for the admin password. {data.changedCount ? <>{data.changedCount} setting(s) changed from the best{data.updatedAt ? `, last on ${new Date(data.updatedAt).toLocaleString()}` : ""}.</> : "Nothing changed: all settings are the best ones."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {edit ? <>
            <Button onClick={() => setAsk({ kind: "save" })} disabled={!pending.length}><Save className="mr-1 h-4 w-4" />Save changes{pending.length ? ` (${pending.length})` : ""}</Button>
            {pending.length > 0 && <Button variant="ghost" onClick={() => setDraft({})}>Undo unsaved edits</Button>}
            <Button variant="outline" onClick={() => setAsk({ kind: "reset", label: "all settings" })} disabled={!data.changedCount}><RotateCcw className="mr-1 h-4 w-4" />Reset everything to best</Button>
          </> : <p className="text-sm text-muted-foreground">Only the admin can change these. You can read them.</p>}
        </CardContent>
      </Card>

      {data.groups.map((g) => {
        const changed = g.items.filter((i) => i.changed).length;
        const isOpen = open === g.name;
        return (
          <Card key={g.name}>
            <button className="w-full text-left" onClick={() => setOpen(isOpen ? null : g.name)}>
              <CardHeader className="py-3">
                <CardTitle className="flex items-center justify-between text-base">
                  <span>{g.name}</span>
                  <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
                    {changed > 0 && <Badge variant="secondary">{changed} changed</Badge>}{g.items.length} setting(s) {isOpen ? "▲" : "▼"}
                  </span>
                </CardTitle>
              </CardHeader>
            </button>
            {isOpen && (
              <CardContent className="space-y-5">
                {g.items.map((it) => (
                  <div key={it.id} className="space-y-1 border-t pt-3 first:border-t-0 first:pt-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{it.label}</span>
                      {it.changed && <Badge variant="outline">changed</Badge>}
                      {draft[it.id] !== undefined && pending.some(([id]) => id === it.id) && <Badge>not saved</Badge>}
                      {edit && it.changed && <button className="text-xs text-primary underline" onClick={() => setAsk({ kind: "reset", ids: [it.id], label: `"${it.label}"` })}>back to best</button>}
                    </div>
                    {it.help && <p className="text-xs text-muted-foreground">{it.help}</p>}
                    {field(it)}
                    {it.changed && it.kind !== "list" && <p className="text-xs text-muted-foreground">Best: {it.kind === "toggle" ? (it.defaultValue ? "on" : "off") : asText(it.defaultValue)}</p>}
                  </div>
                ))}
              </CardContent>
            )}
          </Card>
        );
      })}

      <Dialog open={!!ask} onOpenChange={(o) => { if (!o) { setAsk(null); setPassword(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{ask?.kind === "save" ? `Save ${pending.length} change(s)?` : `Reset ${ask?.kind === "reset" ? ask.label : ""} to the best settings?`}</DialogTitle>
            <DialogDescription>
              {ask?.kind === "save" ? "New campaigns will use them. Campaigns already started keep their settings." : "Your changes are removed and the tested best settings apply again to new campaigns."} Type the admin password to confirm.
            </DialogDescription>
          </DialogHeader>
          <Input type="password" autoFocus placeholder="Admin password" value={password} onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && password) (ask?.kind === "save" ? save.mutate() : reset.mutate(ask?.kind === "reset" ? ask.ids : undefined)); }} />
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setAsk(null); setPassword(""); }}>Cancel</Button>
            <Button disabled={!password || save.isPending || reset.isPending} onClick={() => (ask?.kind === "save" ? save.mutate() : reset.mutate(ask?.kind === "reset" ? ask.ids : undefined))}>
              {ask?.kind === "save" ? "Save" : "Reset"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

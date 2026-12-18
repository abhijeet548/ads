import { askConfirm, askText } from "@/components/ask";
import { Pager, usePaged } from "@/components/pager";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { Users } from "lucide-react";

async function api<T = any>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`/api/assistant${url}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? res.statusText);
  return body as T;
}

function device(ua: string | null): string {
  if (!ua) return "—";
  if (/Claude|anthropic|python|node|axios/i.test(ua)) return "Claude connector";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "";
  return [br, os].filter(Boolean).join(" · ") || ua.slice(0, 40);
}
const METHOD: Record<string, string> = { password: "Password", google: "Google", facebook: "Facebook", linkedin: "LinkedIn", claude_connector: "Claude connector", signup: "Sign-up" };

function LoginActivity() {
  const { data } = useQuery({ queryKey: ["team-logins"], queryFn: () => api<{ events: any[] }>("/team/logins"), refetchInterval: 60000 });
  const events = data?.events ?? [];
  const paged = usePaged(events, 20);
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Login activity</CardTitle>
        <CardDescription>Panel logins (including failed attempts) and Claude connector connections for you and your team, with IP address.</CardDescription></CardHeader>
      <CardContent className="p-0">
        <Table>
          <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Who</TableHead><TableHead>How</TableHead><TableHead>Result</TableHead><TableHead>IP</TableHead><TableHead>Device</TableHead></TableRow></TableHeader>
          <TableBody>
            {events.length === 0 && <TableRow><TableCell colSpan={6} className="text-sm text-muted-foreground">No logins recorded yet.</TableCell></TableRow>}
            {paged.shown.map((e, i) => (
              <TableRow key={i}>
                <TableCell className="whitespace-nowrap text-xs">{new Date(e.at).toLocaleString()}</TableCell>
                <TableCell className="text-xs">{e.email || "—"}</TableCell>
                <TableCell className="text-xs">{METHOD[e.method] ?? e.method}</TableCell>
                <TableCell className="text-xs">{e.success ? <span className="text-green-700 dark:text-green-400">OK</span> : <span className="text-red-700 dark:text-red-300">Failed{e.detail ? ` (${e.detail})` : ""}</span>}</TableCell>
                <TableCell className="font-mono text-xs">{e.ip ?? "—"}</TableCell>
                <TableCell className="text-xs">{device(e.device)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="px-4 pb-3"><Pager {...paged} label="logins" /></div>
      </CardContent>
    </Card>
  );
}

interface Member { id: string; email: string; name: string | null; role: string; createdAt: string }

export default function TeamPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery({ queryKey: ["team"], queryFn: () => api<{ members: Member[]; owner: boolean }>("/team") });
  const [form, setForm] = useState({ name: "", email: "", role: "member", password: "" });
  const done = (title: string) => { toast({ title }); qc.invalidateQueries({ queryKey: ["team"] }); };
  const fail = (e: Error) => toast({ title: "Failed", description: e.message, variant: "destructive" });

  const add = useMutation({ mutationFn: () => api("/team", { method: "POST", body: JSON.stringify(form) }), onSuccess: () => { setForm({ name: "", email: "", role: "member", password: "" }); done("Team member added"); }, onError: fail });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/team/${id}`, { method: "PATCH", body: JSON.stringify(body) }), onSuccess: () => done("Saved"), onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => api(`/team/${id}`, { method: "DELETE" }), onSuccess: () => done("Removed"), onError: fail });

  if (data && !data.owner) {
    return <div className="p-6 text-sm text-muted-foreground">You are a member of a team. Only the account owner manages team members.</div>;
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Users className="h-6 w-6" /> Team</h1>
        <p className="text-sm text-muted-foreground">
          Team members log in to this panel and use the Ads Assistant and Campaigns on <b>your</b> connected Google and Meta
          accounts. They need no Claude account. <b>Members</b> create and change campaigns (always built PAUSED); <b>Reviewers</b> can also approve go-live.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Add a team member</CardTitle>
          <CardDescription>Set a temporary password (10+ characters) and give it to them in person or on a call. They can change it in Account Settings.</CardDescription></CardHeader>
        <CardContent className="grid gap-2 md:grid-cols-5">
          <Input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input placeholder="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="member">Member</SelectItem><SelectItem value="reviewer">Reviewer (can approve go-live)</SelectItem></SelectContent>
          </Select>
          <Input placeholder="Temporary password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          <Button onClick={() => add.mutate()} disabled={add.isPending || !form.email || form.password.length < 10}>Add</Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Added</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(data?.members ?? []).length === 0 && <TableRow><TableCell colSpan={5} className="text-sm text-muted-foreground">No team members yet.</TableCell></TableRow>}
              {(data?.members ?? []).map((m) => (
                <TableRow key={m.id}>
                  <TableCell>{m.name ?? "—"}</TableCell>
                  <TableCell>{m.email}</TableCell>
                  <TableCell>
                    <Select value={m.role ?? "member"} onValueChange={(v) => update.mutate({ id: m.id, body: { role: v } })}>
                      <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="member">Member</SelectItem><SelectItem value="reviewer">Reviewer</SelectItem></SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-xs">{new Date(m.createdAt).toLocaleDateString()}</TableCell>
                  <TableCell className="space-x-1 text-right">
                    <Button size="sm" variant="outline" onClick={async () => { const p = await askText({ title: "New temporary password", description: `For ${m.email}. At least 10 characters; tell it to them privately.`, secret: true, confirmLabel: "Set password" }); if (p) update.mutate({ id: m.id, body: { password: p } }); }}>Reset password</Button>
                    <Button size="sm" variant="ghost" className="text-red-600 dark:text-red-300" onClick={async () => { if (await askConfirm({ title: `Remove ${m.email}?`, description: "They will no longer be able to log in. Their chats stay in your workspace.", confirmLabel: "Remove", tone: "danger" })) remove.mutate(m.id); }}>Remove</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {data?.members?.length ? <Badge variant="secondary">{data.members.length} member(s)</Badge> : null}
      <LoginActivity />
    </div>
  );
}

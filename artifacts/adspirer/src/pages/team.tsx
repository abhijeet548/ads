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
import { ShieldCheck, Users } from "lucide-react";
import { AccessBadges, AccessPicker, accessText, type AccessSpec, type AccessValue } from "@/components/team-access";
import { ActivityLog } from "@/components/activity-log";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";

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

interface Member { id: string; email: string; name: string | null; role: string; access: AccessSpec | null; permissions: Record<string, boolean> | null; perms: string[]; serverAdmin: boolean; you: boolean; createdAt: string }
interface PermDef { key: string; group: string; label: string; help?: string }
interface RoleDef { id: string; label: string; text: string; defaults: string[] }
interface TeamResp { members: Member[]; owner: boolean; canManage: boolean; canManageAdmins?: boolean; platforms: { id: string; name: string }[]; permissions: PermDef[]; roles: RoleDef[] }

/** Switch single permissions on / off for one person, on top of their role (server: lib/permissions.ts). */
function PermissionsDialog({ m, data, onClose, onSave }: { m: Member; data: TeamResp; onClose: () => void; onSave: (p: Record<string, boolean>) => void }) {
  const role = data.roles.find((r) => r.id === m.role);
  const def = new Set(role?.defaults ?? []);
  const [on, setOn] = useState<Set<string>>(() => new Set(data.permissions.filter((p) => (m.permissions?.[p.key] ?? def.has(p.key))).map((p) => p.key)));
  const groups = [...new Set(data.permissions.map((p) => p.group))];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Permissions for {m.name || m.email}</DialogTitle>
          <DialogDescription>Role: <b>{role?.label}</b>. Switches that differ from the role are marked "changed". Checked on the server for every page, button, chat and Claude-app action; saved in the activity log.</DialogDescription>
        </DialogHeader>
        {groups.map((g) => (
          <section key={g} className="space-y-2">
            <h4 className="text-xs font-semibold uppercase text-muted-foreground">{g}</h4>
            {data.permissions.filter((p) => p.group === g).map((p) => (
              <label key={p.key} className="flex items-start justify-between gap-3 rounded-lg border p-2 text-sm">
                <span><span className="font-medium">{p.label}</span>{on.has(p.key) !== def.has(p.key) && <Badge variant="outline" className="ml-2 text-[10px]">changed</Badge>}{p.help && <span className="block text-xs text-muted-foreground">{p.help}</span>}</span>
                <Switch checked={on.has(p.key)} onCheckedChange={(v) => { const n = new Set(on); if (v) n.add(p.key); else n.delete(p.key); setOn(n); }} aria-label={p.label} />
              </label>
            ))}
          </section>
        ))}
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => setOn(new Set(def))}>Back to the role's defaults</Button>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => onSave(Object.fromEntries(data.permissions.map((p) => [p.key, on.has(p.key)])))}>Save permissions</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function TeamPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data } = useQuery({ queryKey: ["team"], queryFn: () => api<TeamResp>("/team") });
  const [permFor, setPermFor] = useState<Member | null>(null);
  const roleChoices = (data?.roles ?? []).filter((r) => r.id !== "admin" || data?.canManageAdmins);
  const [form, setForm] = useState({ name: "", email: "", role: "member", password: "" });
  // Access is chosen while adding the person (nothing by default, so no one gets everything by accident).
  const [access, setAccess] = useState<AccessValue>({ platforms: ["google_ads"], accounts: {} });
  const [editing, setEditing] = useState<{ m: Member; value: AccessValue } | null>(null);
  const platforms = data?.platforms ?? [];
  const accessOk = (v: AccessValue) => v === "all" || v.platforms.length > 0;
  const done = (title: string) => { toast({ title }); qc.invalidateQueries({ queryKey: ["team"] }); };
  const fail = (e: Error) => toast({ title: "Failed", description: e.message, variant: "destructive" });

  const add = useMutation({ mutationFn: () => api("/team", { method: "POST", body: JSON.stringify({ ...form, access }) }), onSuccess: () => { setForm({ name: "", email: "", role: "member", password: "" }); setAccess({ platforms: ["google_ads"], accounts: {} }); done("Team member added"); }, onError: fail });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`/team/${id}`, { method: "PATCH", body: JSON.stringify(body) }), onSuccess: () => done("Saved"), onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => api(`/team/${id}`, { method: "DELETE" }), onSuccess: () => done("Removed"), onError: fail });

  if (data && !data.canManage) {
    return <div className="p-6 text-sm text-muted-foreground">You are part of a team. The owner or an admin manages team members, roles and permissions.</div>;
  }
  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Users className="h-6 w-6" /> Team</h1>
        <p className="text-sm text-muted-foreground">
          Team members log in to this panel and use the Ads Assistant and Campaigns on <b>your</b> connected Google and Meta
          accounts. They need no Claude account. Each person has a <b>role</b>, optional <b>permission switches</b>, and only the ad platforms and accounts you choose. Campaigns are always built PAUSED; switching on is done in Google / Meta.
        </p>
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Add a team member</CardTitle>
          <CardDescription>Set a temporary password (10+ characters) and give it to them in person or on a call. They can change it in Account Settings.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 md:grid-cols-4">
            <Input placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Name" />
            <Input placeholder="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} aria-label="Email" />
            <Select value={form.role} onValueChange={(v) => setForm({ ...form, role: v })}>
              <SelectTrigger aria-label="Role"><SelectValue /></SelectTrigger>
              <SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent>
            </Select>
            <Input placeholder="Temporary password" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-label="Temporary password" />
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium"><ShieldCheck className="h-4 w-4 text-primary" />Access: what this person may use</div>
            <AccessPicker value={access} onChange={setAccess} platforms={platforms} />
          </div>
          <Button onClick={() => add.mutate()} disabled={add.isPending || !form.email || form.password.length < 10 || !accessOk(access)}>Add team member</Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead><TableHead>Access</TableHead><TableHead>Added</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {(data?.members ?? []).length === 0 && <TableRow><TableCell colSpan={6} className="text-sm text-muted-foreground">No team members yet.</TableCell></TableRow>}
              {(data?.members ?? []).map((m) => (
                <TableRow key={m.id}>
                  <TableCell>{m.name ?? "—"}</TableCell>
                  <TableCell>{m.email}</TableCell>
                  <TableCell>
                    {m.you || (m.role === "admin" && !data?.canManageAdmins) ? <Badge variant="secondary">{data?.roles.find((r) => r.id === m.role)?.label ?? m.role}{m.you ? " (you)" : ""}</Badge> : (
                    <Select value={m.role ?? "member"} onValueChange={(v) => update.mutate({ id: m.id, body: { role: v } })}>
                      <SelectTrigger className="h-8 w-36"><SelectValue /></SelectTrigger>
                      <SelectContent>{roleChoices.map((r) => <SelectItem key={r.id} value={r.id}>{r.label}</SelectItem>)}</SelectContent>
                    </Select>)}
                    {m.permissions && <Badge variant="outline" className="ml-1 text-[10px]">custom</Badge>}
                    {m.serverAdmin && <Badge variant="outline" className="ml-1 text-[10px]">server admin</Badge>}
                  </TableCell>
                  <TableCell title={accessText(m.access)}><AccessBadges access={m.access} /></TableCell>
                  <TableCell className="text-xs">{new Date(m.createdAt).toLocaleDateString()}</TableCell>
                  <TableCell className="space-x-1 whitespace-nowrap text-right">
                    {!(m.you || (m.role === "admin" && !data?.canManageAdmins)) && <>
                    <Button size="sm" variant="outline" onClick={() => setPermFor(m)}>Permissions</Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing({ m, value: m.access ?? "all" })}>Access</Button>
                    <Button size="sm" variant="outline" onClick={async () => { const p = await askText({ title: "New temporary password", description: `For ${m.email}. At least 10 characters; tell it to them privately.`, secret: true, confirmLabel: "Set password" }); if (p) update.mutate({ id: m.id, body: { password: p } }); }}>Reset password</Button>
                    <Button size="sm" variant="ghost" className="text-red-600 dark:text-red-300" onClick={async () => { if (await askConfirm({ title: `Remove ${m.email}?`, description: "They will no longer be able to log in. Their chats stay in your workspace.", confirmLabel: "Remove", tone: "danger" })) remove.mutate(m.id); }}>Remove</Button></>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {data?.members?.length ? <Badge variant="secondary">{data.members.length} member(s)</Badge> : null}
      <Card>
        <CardHeader><CardTitle className="text-base">Roles</CardTitle><CardDescription>What each role can do by default. "Permissions" on a person switches single items on or off.</CardDescription></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <Table>
            <TableHeader><TableRow><TableHead>Permission</TableHead>{(data?.roles ?? []).map((r) => <TableHead key={r.id} className="text-center">{r.label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {(data?.permissions ?? []).map((p) => (
                <TableRow key={p.key}><TableCell className="text-sm">{p.label}</TableCell>{(data?.roles ?? []).map((r) => <TableCell key={r.id} className="text-center">{r.defaults.includes(p.key) ? "✓" : "—"}</TableCell>)}</TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="p-3 text-xs text-muted-foreground">Owner: everything, always. Only the owner adds, changes or removes admins. Nobody changes their own role, permissions or access.</p>
        </CardContent>
      </Card>
      <ActivityLog />
      <LoginActivity />
      {permFor && data && <PermissionsDialog m={permFor} data={data} onClose={() => setPermFor(null)} onSave={(p) => { update.mutate({ id: permFor.id, body: { permissions: p } }); setPermFor(null); }} />}
      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Access for {editing?.m.name || editing?.m.email}</DialogTitle>
            <DialogDescription>Which ad platforms and accounts this person may use. Checked on the server for every chat, campaign and Claude-app action; takes effect within 30 seconds.</DialogDescription>
          </DialogHeader>
          {editing && <AccessPicker value={editing.value} onChange={(v) => setEditing({ ...editing, value: v })} platforms={platforms} />}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button disabled={!editing || !accessOk(editing.value) || update.isPending} onClick={() => { if (editing) { update.mutate({ id: editing.m.id, body: { access: editing.value } }); setEditing(null); } }}>Save access</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

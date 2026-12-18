import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel,
  AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  Users, Activity, Zap, DollarSign, Globe, TrendingUp,
  Trash2, Search, ChevronLeft, ChevronRight, Server, CheckCircle, XCircle, Clock,
  CreditCard, Bell, Settings, Mail, AlertTriangle, Info, CheckCircle2, Send, ToggleLeft, ToggleRight, RotateCcw,
  Key, ExternalLink, Copy, Link2, ShieldCheck, Eye, EyeOff, Save, BookOpen, ChevronDown, ChevronUp, AlertCircle, Image, FileVideo, Layers, BarChart3,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/confirm-dialog";

/** Plain names shown on screen (the internal tab ids and URLs stay the same). */
const TAB_LABEL: Record<string, string> = {
  "Payment Settings": "Payment setup", Integrations: "Keys & integrations", "Looker Templates": "Report templates",
  "Tool Calls": "Activity log", "MCP Tools": "AI tools list", "Campaign Log": "Campaign log", "Asset Library": "Images & files",
  "Token Expiry": "Login expiry",
};
const TABS = ["Overview", "Users", "Payments", "Payment Settings", "Integrations", "Looker Templates", "Alerts", "Tool Calls", "MCP Tools", "Campaign Log", "Asset Library", "Token Expiry"] as const;
type Tab = typeof TABS[number];

const PLATFORM_ICONS: Record<string, string> = {
  google_ads: "🟡", meta_ads: "🔵", linkedin_ads: "🔷", tiktok_ads: "⬛",
  amazon_ads: "🛒", chatgpt_ads: "🟢", microsoft_ads: "🪟", utilities: "🔧",
};
const PLATFORM_LABELS: Record<string, string> = {
  google_ads: "Google Ads", meta_ads: "Meta Ads", linkedin_ads: "LinkedIn Ads",
  tiktok_ads: "TikTok Ads", amazon_ads: "Amazon Ads", chatgpt_ads: "ChatGPT Ads",
  microsoft_ads: "Microsoft Ads", utilities: "Utilities",
};
const PLAN_COLORS: Record<string, string> = {
  free: "bg-slate-500/20 text-slate-400",
  plus: "bg-blue-500/20 text-blue-400",
  pro: "bg-purple-500/20 text-purple-400",
  max: "bg-amber-500/20 text-amber-400",
};
const ALERT_STYLES: Record<string, { icon: any; color: string }> = {
  info: { icon: Info, color: "bg-blue-500/10 text-blue-600 border-blue-200" },
  warning: { icon: AlertTriangle, color: "bg-amber-500/10 text-amber-600 border-amber-200" },
  success: { icon: CheckCircle2, color: "bg-green-500/10 text-green-600 border-green-200" },
  error: { icon: XCircle, color: "bg-red-500/10 text-red-600 border-red-200" },
};
const STATUS_ICONS: Record<string, React.ReactNode> = {
  success: <CheckCircle className="w-3.5 h-3.5 text-green-500" />,
  error: <XCircle className="w-3.5 h-3.5 text-red-500" />,
  rate_limited: <Clock className="w-3.5 h-3.5 text-amber-500" />,
};

function apiFetch(path: string, opts?: RequestInit) {
  return fetch(path, { credentials: "include", headers: { "Content-Type": "application/json", ...(opts?.headers ?? {}) }, ...opts });
}

function KpiCard({ icon: Icon, label, value, sub, color }: { icon: any; label: string; value: string | number; sub?: string; color?: string }) {
  return (
    <Card className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-2xs hover:shadow-xs transition-shadow">
      <CardContent className="p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{label}</p>
            <p className="text-2xl sm:text-3xl font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight mt-1.5">{value}</p>
            {sub && <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">{sub}</p>}
          </div>
          <div className={cn("p-2.5 rounded-xl shrink-0 shadow-2xs", color ?? "bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400")}>
            <Icon className="w-5 h-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ApiHealthWidget() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "api-health"],
    queryFn: () => apiFetch("/api/admin/api-health").then((r) => r.json()),
    refetchInterval: 60000,
  });

  if (isLoading) return null;

  const health: any[] = data?.health ?? [];
  if (health.length === 0) return null;

  const statusColor = (status: string) => {
    if (status === "healthy") return "text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200/60 dark:border-emerald-800";
    if (status === "degraded") return "text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border-rose-200/60 dark:border-rose-800";
    return "text-zinc-500 dark:text-zinc-400 bg-zinc-100 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700";
  };

  const statusDot = (status: string) => {
    if (status === "healthy") return "bg-emerald-500";
    if (status === "degraded") return "bg-rose-500";
    return "bg-zinc-400 dark:bg-zinc-600";
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-600" />
          API Health (last hour)
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {health.map((h) => (
            <div key={h.platform} className={cn("rounded-lg border p-3 text-xs", statusColor(h.status))}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="font-medium flex items-center gap-1.5">
                  <span>{PLATFORM_ICONS[h.platform] ?? "📊"}</span>
                  {h.name}
                </span>
                <span className={cn("w-2 h-2 rounded-full", statusDot(h.status))} />
              </div>
              {h.status === "unconfigured" ? (
                <p className="text-[10px] opacity-70">Not configured</p>
              ) : (
                <p className="text-[10px] opacity-70">{h.recentErrors}/{h.recentTotal} errors · {h.errorRate}% err rate</p>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function OverviewTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "stats"],
    queryFn: () => apiFetch("/api/admin/stats").then((r) => r.json()),
    refetchInterval: 30000,
  });

  if (isLoading) return <div className="text-center py-12 text-muted-foreground">Loading stats…</div>;

  const o = data?.overview ?? {};

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard icon={Users} label="Total Users" value={o.totalUsers ?? 0} sub={`+${o.newUsersThisMonth ?? 0} this month`} color="bg-blue-500/10" />
        <KpiCard icon={Zap} label="AI actions today" value={o.toolCallsToday ?? 0} sub={`${o.toolCallsThisMonth ?? 0} this month`} color="bg-purple-500/10" />
        <KpiCard icon={Globe} label="Connected Accounts" value={o.totalConnections ?? 0} sub="across all platforms" color="bg-green-500/10" />
        <KpiCard icon={DollarSign} label="Est. monthly revenue" value={`$${o.estimatedMrr ?? 0}`} sub="from current plans (USD pricing)" color="bg-amber-500/10" />
      </div>

      <ApiHealthWidget />

      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Users by Plan</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(data?.planBreakdown ?? []).map((row: any) => (
              <div key={row.plan} className="flex items-center justify-between">
                <Badge className={cn("capitalize text-xs", PLAN_COLORS[row.plan])}>{row.plan}</Badge>
                <div className="flex items-center gap-3">
                  <div className="h-1.5 w-24 bg-muted rounded-full overflow-hidden">
                    <div className="h-full bg-primary rounded-full" style={{ width: `${Math.min(100, (row.count / (o.totalUsers || 1)) * 100)}%` }} />
                  </div>
                  <span className="text-sm font-medium w-8 text-right">{row.count}</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Platform Connections</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(data?.platformBreakdown ?? []).map((row: any) => (
              <div key={row.platform} className="flex items-center justify-between">
                <span className="text-sm flex items-center gap-2">
                  <span>{PLATFORM_ICONS[row.platform] ?? "📊"}</span>
                  <span className="capitalize text-muted-foreground">{row.platform.replace("_ads", "")}</span>
                </span>
                <span className="text-sm font-medium">{row.count}</span>
              </div>
            ))}
            {(data?.platformBreakdown ?? []).length === 0 && <p className="text-sm text-muted-foreground">No connections yet</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Tool Calls This Month</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {(data?.toolCallsByStatus ?? []).map((row: any) => (
              <div key={row.status} className="flex items-center justify-between">
                <span className="text-sm flex items-center gap-2">{STATUS_ICONS[row.status]}<span className="capitalize text-muted-foreground">{row.status.replace("_", " ")}</span></span>
                <span className="text-sm font-medium">{row.count}</span>
              </div>
            ))}
            {(data?.toolCallsByStatus ?? []).length === 0 && <p className="text-sm text-muted-foreground">No tool calls yet</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function UsersTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<{ id: string; email: string } | null>(null);
  const [setPasswordUser, setSetPasswordUser] = useState<{ id: string; email: string } | null>(null);
  const [newPasswordValue, setNewPasswordValue] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);

  const setPasswordMutation = useMutation({
    mutationFn: ({ id, newPassword }: { id: string; newPassword: string }) =>
      apiFetch(`/api/admin/users/${id}/password`, {
        method: "PATCH",
        body: JSON.stringify({ newPassword }),
      }).then((r) => r.json()),
    onSuccess: (result) => {
      if (result.error) { toast({ title: result.error, variant: "destructive" }); }
      else { toast({ title: "Password updated" }); setSetPasswordUser(null); setNewPasswordValue(""); }
    },
    onError: () => toast({ title: "Failed to update password", variant: "destructive" }),
  });

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "users", search, offset],
    queryFn: () => apiFetch(`/api/admin/users?search=${encodeURIComponent(search)}&limit=${limit}&offset=${offset}`).then((r) => r.json()),
  });

  const planMutation = useMutation({
    mutationFn: ({ id, plan }: { id: string; plan: string }) =>
      apiFetch(`/api/admin/users/${id}/plan`, { method: "PATCH", body: JSON.stringify({ plan }) }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["admin"] }); toast({ title: "Plan updated" }); },
    onError: () => toast({ title: "Failed to update plan", variant: "destructive" }),
  });

  const resetMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/users/${id}/reset-calls`, { method: "PATCH" }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["admin"] }); toast({ title: "Tool calls reset to 0" }); },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/users/${id}`, { method: "DELETE" }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["admin"] }); toast({ title: "User deleted" }); },
  });

  const total = data?.total ?? 0;
  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Search by email…" className="pl-9" value={search} onChange={(e) => { setSearch(e.target.value); setOffset(0); }} />
        </div>
        <span className="text-sm text-muted-foreground">{total} users</span>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="px-4 py-3 font-medium text-muted-foreground">User</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Plan</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Connected</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Calls/mo</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Joined</th>
                <th className="px-4 py-3 font-medium text-muted-foreground w-20"></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
              ) : (data?.users ?? []).map((u: any) => (
                <tr key={u.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3">
                    <p className="font-medium truncate max-w-[180px]">{u.name || "—"}</p>
                    <p className="text-xs text-muted-foreground truncate max-w-[180px]">{u.email}</p>
                  </td>
                  <td className="px-4 py-3">
                    <Select value={u.plan} onValueChange={(plan) => planMutation.mutate({ id: u.id, plan })}>
                      <SelectTrigger className="h-7 w-24 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["free", "plus", "pro", "max"].map((p) => (
                          <SelectItem key={p} value={p} className="text-xs capitalize">{p}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1 flex-wrap">
                      {(u.connectedPlatforms ?? []).map((p: string) => (
                        <span key={p} title={p}>{PLATFORM_ICONS[p] ?? "📊"}</span>
                      ))}
                      {(u.connectedPlatforms ?? []).length === 0 && <span className="text-muted-foreground">—</span>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={cn("text-sm", u.toolCallsThisMonth >= u.limit * 0.8 ? "text-amber-500 font-medium" : "")}>
                      {u.toolCallsThisMonth}
                    </span>
                    <span className="text-muted-foreground">/{u.limit}</span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground text-xs">
                    {new Date(u.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 flex gap-1">
                    <Button
                      size="sm" variant="ghost"
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Reset tool calls"
                      onClick={() => resetMutation.mutate(u.id)}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground"
                      title="Set password"
                      onClick={() => { setSetPasswordUser({ id: u.id, email: u.email }); setNewPasswordValue(""); setShowNewPassword(false); }}
                    >
                      <Key className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      className="h-7 w-7 p-0 text-destructive hover:text-destructive hover:bg-destructive/10"
                      onClick={() => setConfirmDeleteUser({ id: u.id, email: u.email })}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>Page {currentPage} of {totalPages}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button size="sm" variant="outline" disabled={offset + limit >= total} onClick={() => setOffset(offset + limit)}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      <Dialog open={!!setPasswordUser} onOpenChange={(open) => { if (!open) { setSetPasswordUser(null); setNewPasswordValue(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Set password</DialogTitle>
            <DialogDescription className="truncate">
              {setPasswordUser?.email}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="relative">
              <Input
                type={showNewPassword ? "text" : "password"}
                value={newPasswordValue}
                onChange={(e) => setNewPasswordValue(e.target.value)}
                placeholder="New password (min 8 characters)"
                className="pr-9"
                onKeyDown={(e) => { if (e.key === "Enter" && newPasswordValue.length >= 8) setPasswordMutation.mutate({ id: setPasswordUser!.id, newPassword: newPasswordValue }); }}
              />
              <button type="button" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => setShowNewPassword((v) => !v)}>
                {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => { setSetPasswordUser(null); setNewPasswordValue(""); }}>Cancel</Button>
            <Button
              size="sm"
              disabled={newPasswordValue.length < 8 || setPasswordMutation.isPending}
              onClick={() => setPasswordMutation.mutate({ id: setPasswordUser!.id, newPassword: newPasswordValue })}
            >
              {setPasswordMutation.isPending ? "Saving…" : "Set Password"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmDeleteUser} onOpenChange={(open) => { if (!open) setConfirmDeleteUser(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete user?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete <span className="font-medium">{confirmDeleteUser?.email}</span> and all their data. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDeleteUser) { deleteMutation.mutate(confirmDeleteUser.id); setConfirmDeleteUser(null); } }}
            >
              Delete user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PaymentsTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "payments"],
    queryFn: () => apiFetch("/api/admin/payments").then((r) => r.json()),
    refetchInterval: 60000,
  });

  if (isLoading) return <div className="text-center py-12 text-muted-foreground">Loading payment data…</div>;

  const mrrGrowth = data?.lastMrr > 0 ? (((data?.mrr - data?.lastMrr) / data?.lastMrr) * 100).toFixed(1) : null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <KpiCard icon={DollarSign} label="Monthly Revenue (MRR)" value={`$${data?.mrr ?? 0}`} sub={mrrGrowth ? `${mrrGrowth}% vs last month` : "first month"} color="bg-green-500/10" />
        <KpiCard icon={TrendingUp} label="Annual Run Rate (ARR)" value={`$${data?.arr ?? 0}`} sub="based on current MRR" color="bg-blue-500/10" />
        <KpiCard icon={Users} label="Paid Users" value={(data?.paidUsers ?? []).length} sub="plus / pro / max plans" color="bg-purple-500/10" />
        <KpiCard icon={CreditCard} label="Avg Revenue / User" value={`$${(data?.paidUsers ?? []).length > 0 ? ((data?.mrr ?? 0) / (data?.paidUsers ?? []).length).toFixed(0) : 0}`} sub="ARPU (paid)" color="bg-amber-500/10" />
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">Revenue by Plan</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(data?.planBreakdown ?? []).map((row: any) => (
              <div key={row.plan} className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Badge className={cn("capitalize text-xs", PLAN_COLORS[row.plan])}>{row.plan}</Badge>
                  <span className="text-xs text-muted-foreground">{row.count} users × ${row.price}/mo</span>
                </div>
                <span className="text-sm font-semibold">${row.revenue}/mo</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">New Signups This Month</CardTitle></CardHeader>
          <CardContent>
            {(data?.recentSignups ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No new signups this month</p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto">
                {(data?.recentSignups ?? []).map((u: any) => (
                  <div key={u.id} className="flex items-center justify-between text-sm">
                    <div>
                      <p className="font-medium truncate max-w-[180px]">{u.email}</p>
                      <p className="text-xs text-muted-foreground">{new Date(u.createdAt).toLocaleDateString()}</p>
                    </div>
                    <Badge className={cn("capitalize text-xs", PLAN_COLORS[u.plan])}>{u.plan}</Badge>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Paid Users</CardTitle></CardHeader>
        <CardContent>
          {(data?.paidUsers ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No paid users yet</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left">
                    <th className="pb-2 font-medium text-muted-foreground">User</th>
                    <th className="pb-2 font-medium text-muted-foreground">Plan</th>
                    <th className="pb-2 font-medium text-muted-foreground">Revenue/mo</th>
                    <th className="pb-2 font-medium text-muted-foreground">Tool Calls</th>
                    <th className="pb-2 font-medium text-muted-foreground">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.paidUsers ?? []).map((u: any) => (
                    <tr key={u.id} className="border-b last:border-0">
                      <td className="py-2">
                        <p className="font-medium truncate max-w-[180px]">{u.name || u.email}</p>
                        <p className="text-xs text-muted-foreground">{u.email}</p>
                      </td>
                      <td className="py-2"><Badge className={cn("capitalize text-xs", PLAN_COLORS[u.plan])}>{u.plan}</Badge></td>
                      <td className="py-2 font-semibold">${data?.planPrices?.[u.plan] ?? 0}</td>
                      <td className="py-2 text-muted-foreground">{u.toolCallsUsed}</td>
                      <td className="py-2 text-xs text-muted-foreground">{new Date(u.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function PaymentSettingsTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "payment-settings"],
    queryFn: () => apiFetch("/api/admin/payment-settings").then((r) => r.json()),
  });

  const [editPricing, setEditPricing] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [limits, setLimits] = useState<Record<string, string>>({});

  const savePricingMutation = useMutation({
    mutationFn: () => apiFetch("/api/admin/pricing", {
      method: "PATCH",
      body: JSON.stringify({
        prices: Object.fromEntries(Object.entries(prices).map(([k, v]) => [k, Number(v)])),
        limits: Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, Number(v)])),
      }),
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "payment-settings"] });
      toast({ title: "Pricing updated successfully" });
      setEditPricing(false);
    },
    onError: () => toast({ title: "Failed to save pricing", variant: "destructive" }),
  });

  const startEdit = () => {
    const p = data?.pricing ?? {};
    setPrices({ free: String(p.free?.price ?? 0), plus: String(p.plus?.price ?? 49), pro: String(p.pro?.price ?? 99), max: String(p.max?.price ?? 199) });
    setLimits({ free: String(p.free?.calls ?? 15), plus: String(p.plus?.calls ?? 150), pro: String(p.pro?.calls ?? 600), max: String(p.max?.calls ?? 3000) });
    setEditPricing(true);
  };

  if (isLoading) return <div className="text-center py-12 text-muted-foreground">Loading settings…</div>;

  const stripe = data?.stripe ?? {};
  const pricing = data?.pricing ?? {};
  const email = data?.emailService ?? {};

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <DollarSign className="w-4 h-4" /> Plan Pricing & Token Limits
          </CardTitle>
          {!editPricing ? (
            <Button size="sm" variant="outline" onClick={startEdit}>Edit Pricing</Button>
          ) : (
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditPricing(false)}>Cancel</Button>
              <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white" onClick={() => savePricingMutation.mutate()} disabled={savePricingMutation.isPending}>
                {savePricingMutation.isPending ? "Saving…" : "Save Changes"}
              </Button>
            </div>
          )}
        </CardHeader>
        <CardContent>
          {!editPricing ? (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              {Object.entries(pricing).map(([plan, cfg]: [string, any]) => (
                <div key={plan} className={cn("rounded-lg border p-4", plan === "free" ? "bg-muted/30" : "bg-blue-50/50 border-blue-200")}>
                  <p className="font-semibold capitalize text-sm">{cfg.label}</p>
                  <p className="text-2xl font-bold mt-1">${cfg.price}<span className="text-sm font-normal text-muted-foreground">/mo</span></p>
                  <p className="text-xs text-muted-foreground mt-1">{cfg.calls?.toLocaleString()} tool calls/month</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Edit the price ($/month) and tool call limit for each plan. Changes take effect immediately for new users and usage calculations.</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b">
                      <th className="text-left py-2 font-medium text-muted-foreground">Plan</th>
                      <th className="text-left py-2 font-medium text-muted-foreground">Price ($/month)</th>
                      <th className="text-left py-2 font-medium text-muted-foreground">Tool Calls / Month</th>
                    </tr>
                  </thead>
                  <tbody>
                    {["free", "plus", "pro", "max"].map((plan) => (
                      <tr key={plan} className="border-b last:border-0">
                        <td className="py-3 pr-4">
                          <Badge className={cn("capitalize", { free: "bg-slate-100 text-slate-600", plus: "bg-blue-100 text-blue-700", pro: "bg-purple-100 text-purple-700", max: "bg-amber-100 text-amber-700" }[plan])}>{plan}</Badge>
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-1">
                            <span className="text-muted-foreground">$</span>
                            <Input
                              type="number"
                              min={0}
                              className="w-24 h-8 text-sm"
                              value={prices[plan] ?? ""}
                              disabled={plan === "free"}
                              onChange={(e) => setPrices((p) => ({ ...p, [plan]: e.target.value }))}
                            />
                          </div>
                        </td>
                        <td className="py-3">
                          <Input
                            type="number"
                            min={1}
                            className="w-32 h-8 text-sm"
                            value={limits[plan] ?? ""}
                            onChange={(e) => setLimits((l) => ({ ...l, [plan]: e.target.value }))}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CreditCard className="w-4 h-4" /> Stripe Integration
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">API Key (STRIPE_SECRET_KEY)</p>
              <p className="text-xs text-muted-foreground">Required to charge customers</p>
            </div>
            {stripe.configured ? (
              <Badge className="bg-green-500/20 text-green-600 border-green-300"><CheckCircle2 className="w-3 h-3 mr-1" />Configured</Badge>
            ) : (
              <Badge className="bg-red-500/20 text-red-600 border-red-300"><XCircle className="w-3 h-3 mr-1" />Not set</Badge>
            )}
          </div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">Webhook Secret (STRIPE_WEBHOOK_SECRET)</p>
              <p className="text-xs text-muted-foreground">Required to handle payment events</p>
            </div>
            {stripe.webhookConfigured ? (
              <Badge className="bg-green-500/20 text-green-600 border-green-300"><CheckCircle2 className="w-3 h-3 mr-1" />Configured</Badge>
            ) : (
              <Badge className="bg-red-500/20 text-red-600 border-red-300"><XCircle className="w-3 h-3 mr-1" />Not set</Badge>
            )}
          </div>
          <div className="border-t pt-4 space-y-2">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Stripe Price IDs</p>
            {["plus", "pro", "max"].map((plan) => (
              <div key={plan} className="flex items-center justify-between">
                <span className="text-sm capitalize">{plan} Plan (STRIPE_{plan.toUpperCase()}_PRICE_ID)</span>
                {stripe.priceIds?.[plan] ? (
                  <span className="font-mono text-xs text-muted-foreground">{stripe.priceIds[plan]}</span>
                ) : (
                  <span className="text-xs text-red-500">Not configured</span>
                )}
              </div>
            ))}
          </div>
          {!stripe.configured && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
              Add <code className="font-mono bg-amber-100 px-1 rounded">STRIPE_SECRET_KEY</code>, <code className="font-mono bg-amber-100 px-1 rounded">STRIPE_WEBHOOK_SECRET</code>, and price IDs to the Secrets tab to enable payments.
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Mail className="w-4 h-4" /> Email Service
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">Email Provider</p>
              <p className="text-xs text-muted-foreground">Used for welcome emails and alerts</p>
            </div>
            {email.configured ? (
              <Badge className="bg-green-500/20 text-green-600 border-green-300"><CheckCircle2 className="w-3 h-3 mr-1" />{email.provider} configured</Badge>
            ) : (
              <Badge className="bg-red-500/20 text-red-600 border-red-300"><XCircle className="w-3 h-3 mr-1" />Not configured</Badge>
            )}
          </div>
          {!email.configured && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800 space-y-1">
              <p className="font-medium">Configure one of these email providers:</p>
              <ul className="list-disc list-inside space-y-0.5 text-xs">
                <li>Resend: Add <code className="font-mono bg-amber-100 px-1 rounded">RESEND_API_KEY</code></li>
                <li>SendGrid: Add <code className="font-mono bg-amber-100 px-1 rounded">SENDGRID_API_KEY</code></li>
                <li>SMTP: Add <code className="font-mono bg-amber-100 px-1 rounded">SMTP_HOST</code>, <code className="font-mono bg-amber-100 px-1 rounded">SMTP_USER</code>, <code className="font-mono bg-amber-100 px-1 rounded">SMTP_PASS</code></li>
              </ul>
            </div>
          )}
          <div className="border-t pt-4">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-3">Welcome Email Template Preview</p>
            <div className="border rounded-xl p-4 bg-muted/30 text-sm space-y-2">
              <p className="font-bold text-foreground">Welcome to Digital Rubix Ads Suite! 🚀</p>
              <p className="text-muted-foreground text-xs leading-relaxed">Your account is ready. Connect your ad platforms (Google Ads, Meta, LinkedIn, TikTok, Amazon, ChatGPT, Microsoft) and start managing campaigns with Claude, Cursor, ChatGPT, Windsurf, or any AI assistant.</p>
              <p className="text-muted-foreground text-xs">Get started at: <span className="text-blue-600 font-medium">your-domain.com/dashboard</span></p>
              <p className="text-xs text-muted-foreground border-t pt-2 mt-2">Free plan: {pricing.free?.calls ?? 15} tool calls/month. Upgrade anytime for more.</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function AlertsTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [type, setType] = useState("info");
  const [confirmDeleteAlert, setConfirmDeleteAlert] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "announcements"],
    queryFn: () => apiFetch("/api/admin/announcements").then((r) => r.json()),
  });

  const createMutation = useMutation({
    mutationFn: () => apiFetch("/api/admin/announcements", { method: "POST", body: JSON.stringify({ title, message, type }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] });
      toast({ title: "Alert created and published" });
      setTitle(""); setMessage(""); setType("info");
    },
    onError: () => toast({ title: "Failed to create alert", variant: "destructive" }),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      apiFetch(`/api/admin/announcements/${id}`, { method: "PATCH", body: JSON.stringify({ active }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/admin/announcements/${id}`, { method: "DELETE" }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["admin", "announcements"] }); toast({ title: "Alert deleted" }); },
  });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Send className="w-4 h-4" /> Create New Alert
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Alert Title</label>
              <Input placeholder="e.g. Scheduled maintenance tonight" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium">Alert Type</label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="info">ℹ️ Info</SelectItem>
                  <SelectItem value="warning">⚠️ Warning</SelectItem>
                  <SelectItem value="success">✅ Success</SelectItem>
                  <SelectItem value="error">🚨 Error</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-sm font-medium">Message</label>
            <Textarea placeholder="Write the announcement message for all users…" value={message} onChange={(e) => setMessage(e.target.value)} rows={3} />
          </div>
          {title && message && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground font-medium">Preview</p>
              <div className={cn("rounded-lg border p-3 text-sm flex items-start gap-2", ALERT_STYLES[type]?.color)}>
                {(() => { const S = ALERT_STYLES[type]?.icon ?? Info; return <S className="w-4 h-4 mt-0.5 shrink-0" />; })()}
                <div>
                  <p className="font-medium">{title}</p>
                  <p className="text-sm opacity-90 mt-0.5">{message}</p>
                </div>
              </div>
            </div>
          )}
          <Button
            className="bg-blue-600 hover:bg-blue-700 text-white"
            onClick={() => createMutation.mutate()}
            disabled={!title || !message || createMutation.isPending}
          >
            <Bell className="w-4 h-4 mr-2" />
            Publish Alert to All Users
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Bell className="w-4 h-4" /> Published Alerts
            <Badge variant="outline" className="ml-auto text-xs">{(data?.announcements ?? []).length} total</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="text-center py-8 text-muted-foreground">Loading…</div>
          ) : (data?.announcements ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No alerts yet. Create one above.</p>
          ) : (
            <div className="space-y-3">
              {(data?.announcements ?? []).map((a: any) => (
                <div key={a.id} className={cn("rounded-lg border p-3 flex items-start gap-3", a.active ? ALERT_STYLES[a.type]?.color : "bg-muted/30 border-muted text-muted-foreground")}>
                  {(() => { const S = ALERT_STYLES[a.type]?.icon ?? Info; return <S className="w-4 h-4 mt-0.5 shrink-0" />; })()}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-sm">{a.title}</p>
                      <Badge variant="outline" className={cn("text-xs", a.active ? "border-current" : "")}>{a.active ? "Active" : "Inactive"}</Badge>
                    </div>
                    <p className="text-sm opacity-90 mt-0.5">{a.message}</p>
                    <p className="text-xs opacity-60 mt-1">{new Date(a.createdAt).toLocaleString()}</p>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button
                      size="sm" variant="ghost"
                      className="h-7 w-7 p-0"
                      title={a.active ? "Deactivate" : "Activate"}
                      onClick={() => toggleMutation.mutate({ id: a.id, active: !a.active })}
                    >
                      {a.active ? <ToggleRight className="w-4 h-4 text-green-600" /> : <ToggleLeft className="w-4 h-4 text-muted-foreground" />}
                    </Button>
                    <Button
                      size="sm" variant="ghost"
                      className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                      onClick={() => setConfirmDeleteAlert(a.id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!confirmDeleteAlert} onOpenChange={(open) => { if (!open) setConfirmDeleteAlert(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete alert?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove this announcement from all users. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDeleteAlert) { deleteMutation.mutate(confirmDeleteAlert); setConfirmDeleteAlert(null); } }}
            >
              Delete alert
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ToolCallRow({ tc }: { tc: any }) {
  const [expanded, setExpanded] = useState(false);
  const hasPayload = tc.requestPayload || tc.responsePayload;

  return (
    <>
      <tr
        className={cn("border-b last:border-0 hover:bg-muted/30", hasPayload && "cursor-pointer")}
        onClick={() => hasPayload && setExpanded((v) => !v)}
      >
        <td className="px-4 py-2.5">{STATUS_ICONS[tc.status]}</td>
        <td className="px-4 py-2.5 font-mono text-xs">{tc.toolName}</td>
        <td className="px-4 py-2.5">
          {tc.platform && <span className="text-base">{PLATFORM_ICONS[tc.platform] ?? "📊"}</span>}
        </td>
        <td className="px-4 py-2.5 text-xs text-muted-foreground truncate max-w-[160px]">
          <Badge className={cn("text-[10px] px-1 py-0 mr-1.5", PLAN_COLORS[tc.userPlan ?? "free"])}>{tc.userPlan}</Badge>
          {tc.userEmail ?? tc.userId}
        </td>
        <td className="px-4 py-2.5 text-xs text-muted-foreground">{tc.durationMs ? `${tc.durationMs}ms` : "—"}</td>
        <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{new Date(tc.createdAt).toLocaleString()}</td>
        <td className="px-4 py-2.5">
          {hasPayload && (
            <button className="text-muted-foreground hover:text-foreground" onClick={(e) => { e.stopPropagation(); setExpanded((v) => !v); }}>
              {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
        </td>
      </tr>
      {expanded && hasPayload && (
        <tr className="bg-muted/20 border-b">
          <td colSpan={7} className="px-4 py-3">
            <div className="grid md:grid-cols-2 gap-3">
              {tc.requestPayload && (
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-1">Request</p>
                  <pre className="text-[10px] bg-slate-900 text-slate-100 rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-40">
                    {JSON.stringify(tc.requestPayload, null, 2)}
                  </pre>
                </div>
              )}
              {tc.responsePayload && (
                <div>
                  <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-1">Response</p>
                  <pre className={cn("text-[10px] rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-40", tc.status === "error" ? "bg-red-950 text-red-200" : "bg-slate-900 text-slate-100")}>
                    {JSON.stringify(tc.responsePayload, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function ToolCallsTab() {
  const [platform, setPlatform] = useState("all");
  const [status, setStatus] = useState("all");
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "tool-calls", platform, status, offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (platform !== "all") params.set("platform", platform);
      if (status !== "all") params.set("status", status);
      return apiFetch(`/api/admin/tool-calls?${params}`).then((r) => r.json());
    },
    refetchInterval: 15000,
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <Select value={platform} onValueChange={(v) => { setPlatform(v); setOffset(0); }}>
          <SelectTrigger className="w-36 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All platforms</SelectItem>
            <SelectItem value="google_ads">Google Ads</SelectItem>
            <SelectItem value="meta_ads">Meta Ads</SelectItem>
            <SelectItem value="linkedin_ads">LinkedIn Ads</SelectItem>
            <SelectItem value="tiktok_ads">TikTok Ads</SelectItem>
            <SelectItem value="amazon_ads">Amazon Ads</SelectItem>
            <SelectItem value="chatgpt_ads">ChatGPT Ads</SelectItem>
            <SelectItem value="microsoft_ads">Microsoft Ads</SelectItem>
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => { setStatus(v); setOffset(0); }}>
          <SelectTrigger className="w-36 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="success">Success</SelectItem>
            <SelectItem value="error">Error</SelectItem>
            <SelectItem value="rate_limited">Rate limited</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">{data?.total ?? 0} calls · click row to expand request/response</span>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="px-4 py-3 font-medium text-muted-foreground">Status</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Tool</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Platform</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">User</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Duration</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">When</th>
                <th className="px-4 py-3 w-8"></th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
              ) : (data?.toolCalls ?? []).map((tc: any) => (
                <ToolCallRow key={tc.id} tc={tc} />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {(data?.total ?? 0) > limit && (
        <div className="flex gap-2 justify-end">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button size="sm" variant="outline" disabled={offset + limit >= (data?.total ?? 0)} onClick={() => setOffset(offset + limit)}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

function McpToolsTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "mcp-tools"],
    queryFn: () => apiFetch("/api/admin/mcp-tools").then((r) => r.json()),
  });

  if (isLoading) return <div className="text-center py-12 text-muted-foreground">Loading…</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4 flex-wrap">
        <Card className="flex-1 min-w-[200px]">
          <CardContent className="pt-4 pb-4 flex items-center gap-3">
            <div className="p-2 bg-green-500/10 rounded-lg"><Server className="w-4 h-4 text-green-500" /></div>
            <div>
              <p className="text-xs text-muted-foreground">MCP Endpoint</p>
              <p className="font-mono text-sm">{data?.mcpEndpoint}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="flex-1 min-w-[160px]">
          <CardContent className="pt-4 pb-4 flex items-center gap-3">
            <div className="p-2 bg-blue-500/10 rounded-lg"><Zap className="w-4 h-4 text-blue-500" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Total Tools</p>
              <p className="text-2xl font-bold">{data?.totalTools}</p>
            </div>
          </CardContent>
        </Card>
        <Card className="flex-1 min-w-[160px]">
          <CardContent className="pt-4 pb-4 flex items-center gap-3">
            <div className="p-2 bg-purple-500/10 rounded-lg"><Activity className="w-4 h-4 text-purple-500" /></div>
            <div>
              <p className="text-xs text-muted-foreground">Transport</p>
              <p className="text-sm font-medium">{data?.transport ?? "SSE"}</p>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        {Object.entries(data?.toolsByPlatform ?? {}).map(([platform, tools]: [string, any]) => (
          <Card key={platform}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <span>{PLATFORM_ICONS[platform] ?? "📊"}</span>
                <span>{PLATFORM_LABELS[platform] ?? platform}</span>
                <Badge variant="outline" className="text-xs ml-auto">{tools.length} tools</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {tools.map((t: any) => (
                <div key={t.name} className="flex items-start gap-2">
                  <span className="text-green-500 text-xs mt-0.5">●</span>
                  <div>
                    <p className="font-mono text-xs">{t.name}</p>
                    <p className="text-xs text-muted-foreground">{t.desc}</p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const { toast } = useToast();
  return (
    <button
      onClick={() => { navigator.clipboard.writeText(value); toast({ title: "Copied to clipboard" }); }}
      className="ml-1 p-0.5 text-muted-foreground hover:text-foreground transition-colors"
      title="Copy"
    >
      <Copy className="w-3 h-3" />
    </button>
  );
}

function StatusBadge({ ok, label }: { ok: boolean; label?: string }) {
  return ok ? (
    <span className="inline-flex items-center gap-1 text-xs bg-green-50 text-green-700 border border-green-200 rounded-full px-2 py-0.5 font-medium">
      <CheckCircle2 className="w-3 h-3" />{label ?? "Configured"}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs bg-red-50 text-red-600 border border-red-200 rounded-full px-2 py-0.5 font-medium">
      <XCircle className="w-3 h-3" />{label ?? "Not set"}
    </span>
  );
}

function CredentialField({
  envKey, label, isSaved, isFromEnv, placeholder,
}: { envKey: string; label?: string; isSaved: boolean; isFromEnv: boolean; placeholder?: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [value, setValue] = useState("");
  const [show, setShow] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const saveMut = useMutation({
    mutationFn: () => apiFetch("/api/admin/credentials", {
      method: "POST",
      body: JSON.stringify({ key: envKey, value }),
    }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: `${envKey} saved` });
      setValue("");
      qc.invalidateQueries({ queryKey: ["admin", "credentials"] });
      qc.invalidateQueries({ queryKey: ["admin", "integrations"] });
    },
    onError: (e: any) => toast({ title: "Save failed", description: e.message, variant: "destructive" }),
  });

  const clearMut = useMutation({
    mutationFn: () => apiFetch(`/api/admin/credentials/${envKey}`, { method: "DELETE" }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: `${envKey} removed` });
      qc.invalidateQueries({ queryKey: ["admin", "credentials"] });
      qc.invalidateQueries({ queryKey: ["admin", "integrations"] });
    },
    onError: (e: any) => toast({ title: "Remove failed", description: e.message, variant: "destructive" }),
  });

  const { data: credAll } = useQuery<any>({ queryKey: ["admin", "credentials"], queryFn: () => apiFetch("/api/admin/credentials").then((r) => r.json()) });
  const info = credAll?.info?.[envKey] as { source: string; preview: string; updatedAt: string | null } | undefined;
  const isSet = isSaved || isFromEnv;
  const [askReveal, setAskReveal] = useState(false);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [askRemove, setAskRemove] = useState(false);
  useEffect(() => { if (!revealed) return; const t = setTimeout(() => setRevealed(null), 60_000); return () => clearTimeout(t); }, [revealed]);
  const sourceText = info?.source === "panel" ? "Saved here" : info?.source === "server file" ? "From the server file (.env)" : info?.source === "removed" ? "Removed here (off)" : "Not set";

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <code className="text-xs font-mono text-muted-foreground">{label ?? envKey}</code>
        {isSet ? (
          <span className="inline-flex items-center gap-1 text-[10px] text-green-600 font-medium">
            <CheckCircle2 className="w-3 h-3" />{sourceText}
          </span>
        ) : (
          <span className={cn("text-[10px] font-medium", info?.source === "removed" ? "text-amber-600" : "text-red-500")}>{sourceText}</span>
        )}
      </div>
      {isSet && (
        <div className="flex items-center gap-1 rounded-md border bg-muted/40 px-2 py-1">
          <code className="flex-1 truncate text-xs font-mono">{revealed ?? info?.preview ?? "••••"}</code>
          {revealed
            ? <><CopyButton value={revealed} /><button type="button" onClick={() => setRevealed(null)} className="p-0.5 text-muted-foreground hover:text-foreground" title="Hide"><EyeOff className="w-3.5 h-3.5" /></button></>
            : <button type="button" onClick={() => setAskReveal(true)} className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline" title="Show the full value (asks for your password)"><Eye className="w-3.5 h-3.5" />Show</button>}
          {info?.updatedAt && <span className="hidden text-[10px] text-muted-foreground sm:inline">· {new Date(info.updatedAt).toLocaleDateString()}</span>}
        </div>
      )}
      <ConfirmDialog open={askReveal} onOpenChange={setAskReveal} tone="default" requirePassword passwordLabel="Your password"
        title={`Show ${label ?? envKey}?`} description="The full value is shown for 1 minute. Don't share your screen while it is visible."
        confirmLabel="Show"
        onConfirm={async (password) => {
          const r = await apiFetch("/api/admin/credentials/reveal", { method: "POST", body: JSON.stringify({ key: envKey, password }) });
          const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Not allowed");
          setRevealed(j.value || "(empty)");
        }} />
      <ConfirmDialog open={askRemove} onOpenChange={setAskRemove}
        title={`Remove ${label ?? envKey}?`}
        description={/^(GOOGLE|META|LINKEDIN|TIKTOK|AMAZON|MICROSOFT)_/.test(envKey) ? "This platform switches OFF everywhere in the panel (chat, campaigns, sync, performance). Your login to it is kept: add the key again to switch it back on." : "The key stops working right away, also if the server file has a copy."}
        confirmLabel="Remove" onConfirm={async () => { await clearMut.mutateAsync(); }} />
      <div className="flex gap-1">
        <div className="relative flex-1">
          <input
            ref={inputRef}
            type={show ? "text" : "password"}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={isSet ? "Enter new value to update…" : (placeholder ?? `Paste ${envKey} here…`)}
            className="w-full h-8 text-xs px-2 pr-7 border rounded-md bg-white font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            className="absolute right-1.5 top-1.5 text-muted-foreground hover:text-foreground"
          >
            {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
        <button
          onClick={() => saveMut.mutate()}
          disabled={!value.trim() || saveMut.isPending}
          className="h-8 px-2.5 text-xs bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1 shrink-0"
        >
          <Save className="w-3 h-3" />Save
        </button>
        {isSet && (
          <button
            onClick={() => setAskRemove(true)}
            disabled={clearMut.isPending}
            className="h-8 px-2 text-xs border border-red-200 text-red-600 rounded-md hover:bg-red-50 disabled:opacity-40 flex items-center gap-1 shrink-0"
            title="Remove: switches it off"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
}

interface IntegrationCardProps {
  title: string;
  icon: string;
  configured: boolean;
  fields: { envKey: string; label?: string; placeholder?: string; helpText?: string; helpUrl?: string }[];
  saved: Record<string, boolean>;
  fromEnv: Record<string, boolean>;
  callbackUrls?: { label: string; url: string }[];
  webhookUrl?: string;
  note?: string;
  extraSteps?: string[];
  consoleUrl?: string;
  sharedNote?: string;
}

function IntegrationCard({
  title, icon, configured, fields, saved, fromEnv,
  callbackUrls, webhookUrl, note, extraSteps, consoleUrl, sharedNote,
}: IntegrationCardProps) {
  return (
    <Card className={cn("border rounded-2xl shadow-2xs", configured ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/20 dark:bg-emerald-950/20" : "border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900")}>
      <CardContent className="pt-4 pb-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-base">{icon}</span>
            <span className="font-medium text-sm">{title}</span>
          </div>
          <StatusBadge ok={configured} />
        </div>

        {sharedNote && (
          <div className="bg-blue-50 border border-blue-100 rounded p-2 text-xs text-blue-700">
            <Info className="w-3 h-3 inline mr-1" />{sharedNote}
          </div>
        )}

        <div className="space-y-2.5">
          {fields.map((f) => (
            <div key={f.envKey}>
              <CredentialField
                envKey={f.envKey}
                label={f.label}
                placeholder={f.placeholder}
                isSaved={!!saved[f.envKey]}
                isFromEnv={!!fromEnv[f.envKey]}
              />
              {f.helpText && (
                <p className="text-xs text-muted-foreground mt-1">
                  {f.helpText}{f.helpUrl && <> — <a href={f.helpUrl} target="_blank" rel="noopener noreferrer" className="underline">Learn more</a></>}
                </p>
              )}
            </div>
          ))}
        </div>

        {(callbackUrls ?? []).length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">OAuth Callback URLs — add in developer console</p>
            {callbackUrls!.map((u) => (
              <div key={u.url} className="flex items-center gap-1 bg-blue-50 border border-blue-100 rounded px-2 py-1.5">
                <Link2 className="w-3 h-3 text-blue-500 shrink-0" />
                <span className="text-[10px] text-blue-400 mr-1 shrink-0">{u.label}</span>
                <code className="text-xs font-mono text-blue-700 break-all flex-1">{u.url}</code>
                <CopyButton value={u.url} />
              </div>
            ))}
          </div>
        )}

        {webhookUrl && (
          <div>
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-1">Webhook URL — add in dashboard</p>
            <div className="flex items-center gap-1 bg-green-50 border border-green-100 rounded px-2 py-1.5">
              <Link2 className="w-3 h-3 text-green-600 shrink-0" />
              <code className="text-xs font-mono text-green-700 break-all flex-1">{webhookUrl}</code>
              <CopyButton value={webhookUrl} />
            </div>
          </div>
        )}

        {note && (
          <div className="bg-amber-50 border border-amber-100 rounded p-2 text-xs text-amber-800">
            <Info className="w-3 h-3 inline mr-1" />{note}
          </div>
        )}

        {(extraSteps ?? []).length > 0 && (
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1">Additional setup steps</p>
            <ol className="space-y-0.5">
              {extraSteps!.map((step, i) => (
                <li key={i} className="text-xs text-muted-foreground flex items-start gap-1.5">
                  <span className="text-blue-500 font-bold shrink-0">{i + 1}.</span>{step}
                </li>
              ))}
            </ol>
          </div>
        )}

        {consoleUrl && (
          <a href={consoleUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-blue-600 hover:underline">
            <ExternalLink className="w-3 h-3" />Open Developer Console
          </a>
        )}
      </CardContent>
    </Card>
  );
}

function IntegrationsTab() {
  const { data: intData, isLoading: intLoading } = useQuery({
    queryKey: ["admin", "integrations"],
    queryFn: () => apiFetch("/api/admin/integrations").then((r) => r.json()),
  });
  const { data: credData, isLoading: credLoading } = useQuery({
    queryKey: ["admin", "credentials"],
    queryFn: () => apiFetch("/api/admin/credentials").then((r) => r.json()),
  });

  if (intLoading || credLoading) return <div className="text-center py-12 text-muted-foreground">Loading…</div>;

  const BASE = intData?.baseUrl ?? "";
  const saved: Record<string, boolean> = credData?.saved ?? {};
  const fromEnv: Record<string, boolean> = credData?.fromEnv ?? {};

  const gConfigured = !!(saved.GOOGLE_CLIENT_ID || fromEnv.GOOGLE_CLIENT_ID) && !!(saved.GOOGLE_CLIENT_SECRET || fromEnv.GOOGLE_CLIENT_SECRET);
  const metaConfigured = !!(saved.META_APP_ID || fromEnv.META_APP_ID) && !!(saved.META_APP_SECRET || fromEnv.META_APP_SECRET);
  const liConfigured = !!(saved.LINKEDIN_CLIENT_ID || fromEnv.LINKEDIN_CLIENT_ID) && !!(saved.LINKEDIN_CLIENT_SECRET || fromEnv.LINKEDIN_CLIENT_SECRET);
  const ttConfigured = !!(saved.TIKTOK_APP_ID || fromEnv.TIKTOK_APP_ID) && !!(saved.TIKTOK_APP_SECRET || fromEnv.TIKTOK_APP_SECRET);
  const stripeConfigured = !!(saved.STRIPE_SECRET_KEY || fromEnv.STRIPE_SECRET_KEY);
  const rzpConfigured = !!(saved.RAZORPAY_KEY_ID || fromEnv.RAZORPAY_KEY_ID) && !!(saved.RAZORPAY_KEY_SECRET || fromEnv.RAZORPAY_KEY_SECRET);
  const ppConfigured = !!(saved.PAYPAL_CLIENT_ID || fromEnv.PAYPAL_CLIENT_ID) && !!(saved.PAYPAL_CLIENT_SECRET || fromEnv.PAYPAL_CLIENT_SECRET);

  return (
    <div className="space-y-8">

      {/* ── App URL ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Globe className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">App Configuration</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-4">Set your public URL first — it's used to generate correct OAuth callback URLs for all platforms.</p>
        <Card className="border border-zinc-200/80 dark:border-zinc-800 rounded-2xl bg-white dark:bg-zinc-900 shadow-2xs max-w-xl">
          <CardContent className="pt-4 pb-4 space-y-3">
            <CredentialField
              envKey="PUBLIC_URL"
              label="PUBLIC_URL — your app's domain"
              isSaved={!!saved.PUBLIC_URL}
              isFromEnv={!!fromEnv.PUBLIC_URL}
              placeholder="https://digitalrubix.co"
            />
            {BASE && (
              <p className="text-xs text-muted-foreground">
                Current value: <code className="bg-muted/50 px-1 rounded">{BASE}</code>
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Social Login ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <ShieldCheck className="w-4 h-4 text-blue-600" />
          <h2 className="text-base font-semibold">Social Login OAuth</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-4">
          Allow users to sign in with Google, Facebook, or LinkedIn. Paste your credentials below — they're saved securely in the database.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <IntegrationCard
            title="Google" icon="🔵"
            configured={gConfigured}
            fields={[
              { envKey: "GOOGLE_CLIENT_ID", label: "Client ID" },
              { envKey: "GOOGLE_CLIENT_SECRET", label: "Client Secret" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "social login", url: `${BASE}/api/auth/social/google/callback` }]}
            note="Create an OAuth 2.0 Client ID (Web application type) in Google Cloud Console. Enable the People API."
            consoleUrl="https://console.cloud.google.com/apis/credentials"
          />
          <IntegrationCard
            title="Facebook / Meta" icon="📘"
            configured={metaConfigured}
            fields={[
              { envKey: "META_APP_ID", label: "App ID" },
              { envKey: "META_APP_SECRET", label: "App Secret" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "social login", url: `${BASE}/api/auth/social/facebook/callback` }]}
            note="Create a Meta App (Consumer type). Add Facebook Login product. Set Valid OAuth Redirect URIs."
            consoleUrl="https://developers.facebook.com/apps"
          />
          <IntegrationCard
            title="LinkedIn" icon="💼"
            configured={liConfigured}
            fields={[
              { envKey: "LINKEDIN_CLIENT_ID", label: "Client ID" },
              { envKey: "LINKEDIN_CLIENT_SECRET", label: "Client Secret" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "social login", url: `${BASE}/api/auth/social/linkedin/callback` }]}
            note="Create a LinkedIn App. Request 'Sign In with LinkedIn using OpenID Connect' product."
            consoleUrl="https://www.linkedin.com/developers/apps"
          />
        </div>
      </div>

      {/* ── Ad Platform OAuth ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <Globe className="w-4 h-4 text-purple-600" />
          <h2 className="text-base font-semibold">Ad Platform OAuth</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-4">
          Allow users to connect their ad accounts. Google, Meta, and LinkedIn share credentials with Social Login above — you just need to add the extra callback URL and enable the Ads API.
        </p>
        <div className="grid md:grid-cols-2 gap-4">
          <IntegrationCard
            title="Google Ads" icon="🟡"
            configured={gConfigured}
            fields={[
              { envKey: "GOOGLE_CLIENT_ID", label: "Client ID (shared with Google Social Login)" },
              { envKey: "GOOGLE_CLIENT_SECRET", label: "Client Secret (shared)" },
              { envKey: "GOOGLE_ADS_DEVELOPER_TOKEN", label: "Developer Token", helpUrl: "https://developers.google.com/google-ads/api/docs/get-started/dev-token", helpText: "Required to fetch your Google Ads customer accounts via API. Get it from Google Ads → Tools → API Center." },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "ads connect", url: `${BASE}/api/oauth/google/callback` }]}
            note="Same credentials as Google Social Login. Enable 'Google Ads API' in Cloud Console. Developer Token is required for MCP tools to list/manage campaigns."
            extraSteps={["Enable 'Google Ads API' in API Library", "Add both callback URLs to Authorized Redirect URIs", "Get Developer Token from Google Ads → Tools → API Center"]}
            consoleUrl="https://console.cloud.google.com/apis/credentials"
            sharedNote="Uses the same GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET as Social Login."
          />
          <IntegrationCard
            title="Meta / Facebook Ads" icon="🔵"
            configured={metaConfigured}
            fields={[
              { envKey: "META_APP_ID", label: "App ID (shared with Facebook Social Login)" },
              { envKey: "META_APP_SECRET", label: "App Secret (shared)" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "ads connect", url: `${BASE}/api/oauth/meta/callback` }]}
            note="Add 'Marketing API' product to your Facebook app."
            extraSteps={["Add 'Marketing API' product to your Facebook app", "Request ads_management and ads_read permissions"]}
            consoleUrl="https://developers.facebook.com/apps"
            sharedNote="Uses the same META_APP_ID and META_APP_SECRET as Social Login."
          />
          <IntegrationCard
            title="LinkedIn Ads" icon="🔷"
            configured={liConfigured}
            fields={[
              { envKey: "LINKEDIN_CLIENT_ID", label: "Client ID (shared with LinkedIn Social Login)" },
              { envKey: "LINKEDIN_CLIENT_SECRET", label: "Client Secret (shared)" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "ads connect", url: `${BASE}/api/oauth/linkedin/callback` }]}
            note="Request 'Advertising API' access in LinkedIn app products."
            extraSteps={["Request 'Advertising API' access in LinkedIn app products", "Add r_ads and rw_ads to OAuth scopes"]}
            consoleUrl="https://www.linkedin.com/developers/apps"
            sharedNote="Uses the same LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET as Social Login."
          />
          <IntegrationCard
            title="TikTok Ads" icon="⬛"
            configured={ttConfigured}
            fields={[
              { envKey: "TIKTOK_APP_ID", label: "App ID" },
              { envKey: "TIKTOK_APP_SECRET", label: "App Secret" },
            ]}
            saved={saved} fromEnv={fromEnv}
            callbackUrls={[{ label: "ads connect", url: `${BASE}/api/oauth/tiktok/callback` }]}
            note="Register a TikTok for Business app. Apply for Marketing API access."
            extraSteps={["Apply for TikTok Marketing API access (may take a few days)", "Add redirect URL in TikTok Business Center app settings"]}
            consoleUrl="https://business.tiktok.com/"
          />
        </div>
      </div>

      {/* ── Payment Providers ── */}
      <div>
        <div className="flex items-center gap-2 mb-1">
          <CreditCard className="w-4 h-4 text-green-600" />
          <h2 className="text-base font-semibold">Payment Providers</h2>
        </div>
        <p className="text-sm text-muted-foreground mb-4">
          Configure at least one payment provider to accept subscriptions. Copy the webhook URL into each provider's dashboard.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <IntegrationCard
            title="Stripe" icon="💳"
            configured={stripeConfigured}
            fields={[
              { envKey: "STRIPE_SECRET_KEY", label: "Secret Key (sk_live_… or sk_test_…)" },
              { envKey: "STRIPE_WEBHOOK_SECRET", label: "Webhook Secret (whsec_…)" },
              { envKey: "STRIPE_PLUS_PRICE_ID", label: "Plus Plan Price ID (price_…)" },
              { envKey: "STRIPE_PRO_PRICE_ID", label: "Pro Plan Price ID (price_…)" },
              { envKey: "STRIPE_MAX_PRICE_ID", label: "Max Plan Price ID (price_…)" },
            ]}
            saved={saved} fromEnv={fromEnv}
            webhookUrl={`${BASE}/api/payments/webhook`}
            note="Get Secret Key from Stripe Dashboard → Developers → API Keys. Create recurring Products/Prices for each plan and copy the price_xxx IDs. Register the webhook URL above in Stripe Dashboard → Developers → Webhooks (listen for: checkout.session.completed, customer.subscription.updated, customer.subscription.deleted)."
            consoleUrl="https://dashboard.stripe.com"
          />
          <IntegrationCard
            title="Razorpay" icon="🪙"
            configured={rzpConfigured}
            fields={[
              { envKey: "RAZORPAY_KEY_ID", label: "Key ID (rzp_live_… or rzp_test_…)" },
              { envKey: "RAZORPAY_KEY_SECRET", label: "Key Secret" },
              { envKey: "RAZORPAY_WEBHOOK_SECRET", label: "Webhook Secret" },
            ]}
            saved={saved} fromEnv={fromEnv}
            webhookUrl={`${BASE}/api/payments/razorpay/webhook`}
            note="Recommended for Indian market (UPI, cards, net banking). Get credentials from Razorpay Dashboard → Settings → API Keys."
            consoleUrl="https://dashboard.razorpay.com"
          />
          <IntegrationCard
            title="PayPal" icon="🅿️"
            configured={ppConfigured}
            fields={[
              { envKey: "PAYPAL_CLIENT_ID", label: "Client ID" },
              { envKey: "PAYPAL_CLIENT_SECRET", label: "Client Secret" },
              { envKey: "PAYPAL_WEBHOOK_ID", label: "Webhook ID" },
            ]}
            saved={saved} fromEnv={fromEnv}
            webhookUrl={`${BASE}/api/payments/paypal/webhook`}
            note="Create an app at PayPal Developer Console. Use Sandbox credentials for testing, Live for production."
            consoleUrl="https://developer.paypal.com/dashboard"
          />
        </div>
      </div>
    </div>
  );
}

function CampaignLogTab() {
  const [platform, setPlatform] = useState("all");
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "campaigns", platform, offset],
    queryFn: () => {
      const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (platform !== "all") params.set("platform", platform);
      return apiFetch(`/api/admin/campaigns?${params}`).then((r) => r.json());
    },
    refetchInterval: 30000,
  });

  const STEP_LABELS: Record<string, string> = {
    none: "Draft",
    campaign: "Campaign Created",
    ad_group: "Ad Group Added",
    creative: "Creative Added",
    published: "Published",
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Select value={platform} onValueChange={(v) => { setPlatform(v); setOffset(0); }}>
          <SelectTrigger className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All platforms</SelectItem>
            <SelectItem value="google_ads">Google Ads</SelectItem>
            <SelectItem value="meta_ads">Meta Ads</SelectItem>
            <SelectItem value="linkedin_ads">LinkedIn Ads</SelectItem>
            <SelectItem value="tiktok_ads">TikTok Ads</SelectItem>
            <SelectItem value="amazon_ads">Amazon Ads</SelectItem>
            <SelectItem value="chatgpt_ads">ChatGPT Ads</SelectItem>
            <SelectItem value="microsoft_ads">Microsoft Ads</SelectItem>
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">{data?.total ?? 0} campaign drafts</span>
      </div>

      <Card>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="px-4 py-3 font-medium text-muted-foreground">Platform</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">User</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Status</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Step</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Created</th>
                <th className="px-4 py-3 font-medium text-muted-foreground">Updated</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">Loading…</td></tr>
              ) : (data?.campaigns ?? []).length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No campaign drafts yet</td></tr>
              ) : (data?.campaigns ?? []).map((c: any) => (
                <tr key={c.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-4 py-2.5">
                    <span className="text-base">{PLATFORM_ICONS[c.platform] ?? "📊"}</span>
                    <span className="text-xs text-muted-foreground ml-1.5">{c.platform?.replace("_ads", "")}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">{c.userEmail ?? c.userId}</td>
                  <td className="px-4 py-2.5">
                    <Badge className={cn("text-[10px]", (c.status === "live" || c.status === "published") ? "bg-green-500/20 text-green-600" : (c.status === "failed" || c.status === "error") ? "bg-red-500/20 text-red-600" : "bg-amber-500/20 text-amber-600")}>
                      {c.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-xs">{STEP_LABELS[c.stepCompleted] ?? c.stepCompleted}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{new Date(c.createdAt).toLocaleDateString()}</td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground whitespace-nowrap">{new Date(c.updatedAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {(data?.total ?? 0) > limit && (
        <div className="flex gap-2 justify-end">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button size="sm" variant="outline" disabled={offset + limit >= (data?.total ?? 0)} onClick={() => setOffset(offset + limit)}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

function AssetLibraryTab() {
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "assets", offset],
    queryFn: () => apiFetch(`/api/admin/assets?limit=${limit}&offset=${offset}`).then((r) => r.json()),
    refetchInterval: 60000,
  });

  const ASSET_ICONS: Record<string, React.ReactNode> = {
    image: <Image className="w-3.5 h-3.5 text-blue-500" />,
    video: <FileVideo className="w-3.5 h-3.5 text-purple-500" />,
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground">{data?.total ?? 0} assets stored</span>
      </div>

      <div className="grid sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        {isLoading ? (
          <div className="col-span-4 text-center py-8 text-muted-foreground">Loading…</div>
        ) : (data?.assets ?? []).length === 0 ? (
          <div className="col-span-4 text-center py-8 text-muted-foreground">No assets uploaded yet</div>
        ) : (data?.assets ?? []).map((a: any) => (
          <Card key={a.id} className="overflow-hidden">
            {a.publicUrl ? (
              a.assetType === "video" ? (
                <div className="h-28 bg-muted flex items-center justify-center">
                  <FileVideo className="w-8 h-8 text-purple-400" />
                </div>
              ) : (
                <img src={a.publicUrl} alt={a.name ?? "asset"} className="h-28 w-full object-cover" onError={(e) => { (e.target as any).style.display = "none"; }} />
              )
            ) : (
              <div className="h-28 bg-muted flex items-center justify-center">
                <Image className="w-8 h-8 text-muted-foreground" />
              </div>
            )}
            <CardContent className="p-2.5 space-y-1">
              <div className="flex items-center gap-1">
                {ASSET_ICONS[a.assetType] ?? <Image className="w-3.5 h-3.5 text-muted-foreground" />}
                <span className="text-xs font-medium truncate">{a.name ?? "Untitled"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-muted-foreground">{PLATFORM_ICONS[a.platform]} {a.platform?.replace("_ads", "")}</span>
                <span className="text-[10px] text-muted-foreground">{new Date(a.createdAt).toLocaleDateString()}</span>
              </div>
              <p className="text-[10px] text-muted-foreground truncate">{a.userEmail ?? a.userId}</p>
              {a.publicUrl && (
                <a href={a.publicUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[10px] text-blue-600 hover:underline">
                  <ExternalLink className="w-2.5 h-2.5" />View
                </a>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      {(data?.total ?? 0) > limit && (
        <div className="flex gap-2 justify-end">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button size="sm" variant="outline" disabled={offset + limit >= (data?.total ?? 0)} onClick={() => setOffset(offset + limit)}>
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      )}
    </div>
  );
}

function TokenExpiryTab() {
  const { data, isLoading } = useQuery({
    queryKey: ["admin", "token-expiry"],
    queryFn: () => apiFetch("/api/admin/token-expiry").then((r) => r.json()),
    refetchInterval: 60000,
  });

  if (isLoading) return <div className="text-center py-12 text-muted-foreground">Loading…</div>;

  const now = new Date();
  const formatExpiry = (dateStr: string | null) => {
    if (!dateStr) return { label: "Never expires", color: "text-muted-foreground" };
    const d = new Date(dateStr);
    const daysLeft = Math.ceil((d.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
    if (daysLeft < 0) return { label: `Expired ${Math.abs(daysLeft)}d ago`, color: "text-red-600" };
    if (daysLeft <= 3) return { label: `Expires in ${daysLeft}d`, color: "text-red-500" };
    if (daysLeft <= 7) return { label: `Expires in ${daysLeft}d`, color: "text-amber-600" };
    return { label: `Expires ${d.toLocaleDateString()}`, color: "text-muted-foreground" };
  };

  const expired = (data?.expired ?? []);
  const expiringSoon = (data?.expiringSoon ?? []).filter((a: any) => new Date(a.tokenExpiresAt) >= now);
  const healthy = (data?.all ?? []).filter((a: any) => !a.tokenExpiresAt || new Date(a.tokenExpiresAt) > new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000));

  const AccountRow = ({ a }: { a: any }) => {
    const { label, color } = formatExpiry(a.tokenExpiresAt);
    return (
      <div className="flex items-center justify-between py-2 border-b last:border-0">
        <div className="flex items-center gap-3">
          <span className="text-base">{PLATFORM_ICONS[a.platform] ?? "📊"}</span>
          <div>
            <p className="text-sm font-medium">{a.accountName ?? a.platform?.replace("_ads", "")}</p>
            <p className="text-xs text-muted-foreground">{a.userEmail ?? a.userId}</p>
          </div>
        </div>
        <span className={cn("text-xs font-medium", color)}>{label}</span>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-3 gap-4">
        <KpiCard icon={XCircle} label="Expired Tokens" value={expired.length} color="bg-red-500/10" />
        <KpiCard icon={AlertCircle} label="Expiring Soon (7d)" value={expiringSoon.length} color="bg-amber-500/10" />
        <KpiCard icon={CheckCircle} label="Healthy Tokens" value={healthy.length} color="bg-green-500/10" />
      </div>

      {expired.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2 text-red-600">
              <XCircle className="w-4 h-4" />Expired Tokens ({expired.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {expired.map((a: any) => <AccountRow key={a.id} a={a} />)}
          </CardContent>
        </Card>
      )}

      {expiringSoon.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2 text-amber-600">
              <AlertCircle className="w-4 h-4" />Expiring Soon ({expiringSoon.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            {expiringSoon.map((a: any) => <AccountRow key={a.id} a={a} />)}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">All Connected Accounts ({(data?.all ?? []).length})</CardTitle>
        </CardHeader>
        <CardContent>
          {(data?.all ?? []).length === 0 && <p className="text-sm text-muted-foreground">No connected accounts yet</p>}
          {(data?.all ?? []).map((a: any) => <AccountRow key={a.id} a={a} />)}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground text-right">Checked at {data?.checkedAt ? new Date(data.checkedAt).toLocaleTimeString() : "—"}</p>
    </div>
  );
}

function LookerTemplatesTab() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "looker-templates"],
    queryFn: () => apiFetch("/api/admin/looker-templates").then((r) => r.json()),
  });

  const templates: Array<{
    id: string; platform: string; template: string; name: string; description: string;
    reportId: string; configured: boolean; envVar: string; source: "db" | "env" | "none";
  }> = data?.templates ?? [];

  const saveMutation = useMutation({
    mutationFn: async (updates: Record<string, string>) => {
      const res = await apiFetch("/api/admin/looker-templates", {
        method: "PATCH",
        body: JSON.stringify({ updates }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? "Failed to save");
      }
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Saved", description: "Looker template IDs updated." });
      setDrafts({});
      queryClient.invalidateQueries({ queryKey: ["admin", "looker-templates"] });
    },
    onError: (e: any) => toast({ title: "Save failed", description: e.message, variant: "destructive" }),
  });

  const dirtyDrafts = Object.fromEntries(
    Object.entries(drafts).filter(([id, v]) => {
      const original = templates.find((t) => t.id === id)?.reportId ?? "";
      return v !== original;
    })
  );
  const dirtyCount = Object.keys(dirtyDrafts).length;

  const handleSave = () => {
    if (dirtyCount === 0) {
      toast({ title: "No changes", description: "Edit at least one template ID first." });
      return;
    }
    saveMutation.mutate(dirtyDrafts);
  };

  const handleClear = (id: string) => {
    setDrafts((d) => ({ ...d, [id]: "" }));
  };

  if (isLoading) return <div className="text-muted-foreground text-sm">Loading templates…</div>;

  const groups = templates.reduce<Record<string, typeof templates>>((acc, t) => {
    (acc[t.platform] ??= []).push(t);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <BarChart3 className="w-4 h-4" />
            Looker Studio Report Templates
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            Pre-designed Looker Studio reports that users land on when they click "Open in Looker" or ask the AI for a dashboard.
            Paste the report ID from your published Looker Studio report URL — for example, the part after
            <code className="font-mono bg-muted px-1 rounded mx-1">/reporting/</code>
            in <code className="font-mono bg-muted px-1 rounded text-xs">https://lookerstudio.google.com/reporting/<b>YOUR-ID</b>/page/...</code>
          </p>
          <div className="bg-blue-50 border border-blue-200 rounded p-3 text-xs">
            <div className="font-medium text-blue-900 mb-1">How to publish a template</div>
            <ol className="list-decimal pl-4 space-y-0.5 text-blue-800">
              <li>Build the report in Looker Studio with parameterised data sources for Google Ads / GA4.</li>
              <li>Click <em>Share</em> → set "Anyone on the internet with the link can view".</li>
              <li>Copy the report ID from the URL and paste it below.</li>
              <li>When users click "Open in Looker", their account ID is wired into the parameters automatically.</li>
            </ol>
          </div>
          <p className="text-xs text-muted-foreground">
            Database overrides take priority over the matching <code className="font-mono">LOOKER_*_REPORT_ID</code> environment variable.
            Leave blank to use the env var (or fall back to a blank Looker report with the data source pre-wired).
          </p>
        </CardContent>
      </Card>

      {Object.entries(groups).map(([platform, items]) => (
        <Card key={platform}>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm capitalize">{platform.replace("_", " ")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {items.map((t) => {
              const draftValue = drafts[t.id];
              const value = draftValue !== undefined ? draftValue : t.reportId;
              const dirty = value !== t.reportId;
              return (
                <div key={t.id} className="border rounded p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm">{t.name}</span>
                        {t.configured ? (
                          <Badge className="bg-green-100 text-green-700 border-green-200 text-[10px]">configured</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">blank report</Badge>
                        )}
                        <Badge variant="outline" className="text-[10px] uppercase">{t.source}</Badge>
                        {dirty && <Badge className="bg-amber-100 text-amber-700 border-amber-200 text-[10px]">unsaved</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{t.description}</p>
                      <p className="text-[10px] text-muted-foreground mt-1 font-mono">env: {t.envVar}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      className="h-8 text-xs font-mono flex-1"
                      placeholder="paste Looker Studio report ID (UUID)"
                      value={value}
                      onChange={(e) => setDrafts((d) => ({ ...d, [t.id]: e.target.value }))}
                    />
                    {value && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        onClick={() => window.open(`https://lookerstudio.google.com/reporting/${value}`, "_blank", "noopener,noreferrer")}
                      >
                        <ExternalLink className="w-3 h-3" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs text-muted-foreground hover:text-destructive"
                      onClick={() => handleClear(t.id)}
                      disabled={!value}
                    >
                      Clear
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}

      <div className="flex items-center justify-end gap-2 sticky bottom-0 bg-background/95 backdrop-blur py-3 border-t">
        <span className="text-xs text-muted-foreground mr-auto">
          {dirtyCount === 0
            ? "No unsaved changes"
            : `${dirtyCount} unsaved change${dirtyCount === 1 ? "" : "s"}`}
        </span>
        <Button variant="outline" size="sm" disabled={dirtyCount === 0} onClick={() => setDrafts({})}>
          Discard
        </Button>
        <Button size="sm" onClick={handleSave} disabled={saveMutation.isPending || dirtyCount === 0}>
          <Save className="w-3.5 h-3.5 mr-1.5" />
          {saveMutation.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </div>
  );
}

const TAB_ICONS: Record<string, any> = {
  "Overview": TrendingUp, "Users": Users, "Payments": DollarSign,
  "Payment Settings": Settings, "Integrations": Key,
  "Looker Templates": BarChart3, "Alerts": Bell,
  "Tool Calls": Activity, "MCP Tools": Server,
  "Campaign Log": Layers, "Asset Library": BookOpen, "Token Expiry": Clock,
};

const TAB_FROM_URL: Record<string, Tab> = {
  overview: "Overview", users: "Users", payments: "Payments",
  "payment-settings": "Payment Settings", integrations: "Integrations",
  "looker-templates": "Looker Templates",
  alerts: "Alerts", "tool-calls": "Tool Calls", "mcp-tools": "MCP Tools",
  "campaign-log": "Campaign Log", "asset-library": "Asset Library", "token-expiry": "Token Expiry",
};
const TAB_TO_URL: Record<string, string> = {
  Overview: "overview", Users: "users", Payments: "payments",
  "Payment Settings": "payment-settings", Integrations: "integrations",
  "Looker Templates": "looker-templates",
  Alerts: "alerts", "Tool Calls": "tool-calls", "MCP Tools": "mcp-tools",
  "Campaign Log": "campaign-log", "Asset Library": "asset-library", "Token Expiry": "token-expiry",
};

export default function AdminPage() {
  const getInitialTab = (): Tab => {
    const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
    return TAB_FROM_URL[params.get("tab") ?? ""] ?? "Overview";
  };
  const [activeTab, setActiveTab] = useState<Tab>(getInitialTab);

  // Sync active tab with URL search parameter in real-time
  useEffect(() => {
    const handleUrlChange = () => {
      const params = new URLSearchParams(window.location.search);
      const tab = TAB_FROM_URL[params.get("tab") ?? ""] ?? "Overview";
      setActiveTab(tab);
    };
    window.addEventListener("popstate", handleUrlChange);
    window.addEventListener("locationchange", handleUrlChange);
    handleUrlChange();
    return () => {
      window.removeEventListener("popstate", handleUrlChange);
      window.removeEventListener("locationchange", handleUrlChange);
    };
  }, []);

  const switchTab = (tab: Tab) => {
    setActiveTab(tab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", TAB_TO_URL[tab]);
    window.history.pushState({}, "", url.toString());
    window.dispatchEvent(new Event("locationchange"));
    window.dispatchEvent(new Event("popstate"));
  };

  const { data: checkData, isLoading: checkLoading } = useQuery({
    queryKey: ["admin", "check"],
    queryFn: () => apiFetch("/api/admin/check").then((r) => r.json()),
  });

  if (checkLoading) return <div className="flex items-center justify-center h-48 text-muted-foreground">Verifying access…</div>;

  if (!checkData?.isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-3">
        <div className="text-4xl">🔒</div>
        <h2 className="text-lg font-semibold">Admin access required</h2>
        <p className="text-muted-foreground text-sm text-center max-w-sm">
          Your account doesn't have admin privileges. Contact the platform owner to get access.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6 pb-20 min-w-0">
      {/* Super Admin Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              Administration
            </h1>
            <Badge className="bg-rose-100 text-rose-700 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-200 dark:border-rose-900 font-semibold px-2.5 py-0.5 rounded-full text-[11px] shrink-0">
              Super Admin
            </Badge>
          </div>
          <p className="text-muted-foreground text-xs sm:text-sm mt-1">
            Users, payments, platform keys, logs and tools for the whole panel. Only super admins see this.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 bg-zinc-100/90 dark:bg-zinc-800/60 rounded-2xl overflow-x-auto scrollbar-none border border-zinc-200/80 dark:border-zinc-800">
        {TABS.map((tab) => {
          const Icon = TAB_ICONS[tab];
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              onClick={() => switchTab(tab)}
              className={cn(
                "px-3.5 py-2 text-xs font-semibold rounded-xl transition-all whitespace-nowrap flex items-center gap-2 shrink-0",
                isActive
                  ? "bg-white dark:bg-zinc-900 text-blue-600 dark:text-blue-400 shadow-xs border border-zinc-200/60 dark:border-zinc-700/60"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-white/50 dark:hover:bg-zinc-800/40"
              )}
            >
              {Icon && <Icon className={cn("w-3.5 h-3.5", isActive ? "text-blue-600 dark:text-blue-400" : "text-zinc-400 dark:text-zinc-500")} />}
              <span>{TAB_LABEL[tab] ?? tab}</span>
            </button>
          );
        })}
      </div>

      <div>
        {activeTab === "Overview" && <OverviewTab />}
        {activeTab === "Users" && <UsersTab />}
        {activeTab === "Payments" && <PaymentsTab />}
        {activeTab === "Payment Settings" && <PaymentSettingsTab />}
        {activeTab === "Integrations" && <IntegrationsTab />}
        {activeTab === "Looker Templates" && <LookerTemplatesTab />}
        {activeTab === "Alerts" && <AlertsTab />}
        {activeTab === "Tool Calls" && <ToolCallsTab />}
        {activeTab === "MCP Tools" && <McpToolsTab />}
        {activeTab === "Campaign Log" && <CampaignLogTab />}
        {activeTab === "Asset Library" && <AssetLibraryTab />}
        {activeTab === "Token Expiry" && <TokenExpiryTab />}
      </div>
    </div>
  );
}

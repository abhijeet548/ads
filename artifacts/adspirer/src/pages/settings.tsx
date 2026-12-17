import { useState } from "react";
import { useAuth } from "@/context/auth";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import {
  Zap, User, Shield, CreditCard, CheckCircle2, Eye, EyeOff, Lock, Trash2, AlertTriangle, KeyRound, Check, Sparkles, Building2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

const PLAN_LABELS: Record<string, { label: string; calls: number; color: string }> = {
  free: { label: "Free", calls: 15, color: "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
  plus: { label: "Plus", calls: 150, color: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300" },
  pro:  { label: "Pro",  calls: 600, color: "bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300" },
  max:  { label: "Max",  calls: 3000, color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
};

export default function SettingsPage() {
  const { user, refresh } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data } = useQuery({
    queryKey: ["me"],
    queryFn: () => fetch("/api/user/me", { credentials: "include" }).then((r) => r.json()),
  });

  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [showPwCurrent, setShowPwCurrent] = useState(false);
  const [showPwNew, setShowPwNew] = useState(false);

  const updateProfileMutation = useMutation({
    mutationFn: (name: string) =>
      fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name }),
      }).then((r) => r.json()),
    onSuccess: (result) => {
      if (result.error) {
        toast({ title: result.error, variant: "destructive" });
      } else {
        queryClient.invalidateQueries({ queryKey: ["me"] });
        queryClient.invalidateQueries({ queryKey: ["auth-user"] });
        toast({ title: "Profile updated", description: "Display name saved successfully." });
        setEditingName(false);
      }
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: ({ currentPassword, newPassword }: { currentPassword: string; newPassword: string }) =>
      fetch("/api/auth/change-password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      }).then((r) => r.json()),
    onSuccess: (result) => {
      if (result.error) {
        toast({ title: result.error, variant: "destructive" });
      } else {
        toast({ title: "Password changed successfully", description: "Your credentials have been updated." });
        setShowPasswordForm(false);
        setPwCurrent("");
        setPwNew("");
        setPwConfirm("");
      }
    },
    onError: () => toast({ title: "Failed to change password", variant: "destructive" }),
  });

  const handleChangePassword = () => {
    if (pwNew !== pwConfirm) {
      toast({ title: "New passwords don't match", variant: "destructive" });
      return;
    }
    if (pwNew.length < 8) {
      toast({ title: "Password must be at least 8 characters", variant: "destructive" });
      return;
    }
    changePasswordMutation.mutate({ currentPassword: pwCurrent, newPassword: pwNew });
  };

  const deleteAccountMutation = useMutation({
    mutationFn: () =>
      fetch("/api/user/account", {
        method: "DELETE",
        credentials: "include",
      }).then(async (r) => {
        const resData = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(resData.error ?? "Failed to delete account");
        return resData;
      }),
    onSuccess: async () => {
      toast({ title: "Account deleted" });
      await refresh();
      window.location.href = "/";
    },
    onError: (e: any) => toast({ title: "Delete failed", description: e.message, variant: "destructive" }),
  });

  const plan = data?.user?.plan ?? user?.plan ?? "free";
  const planInfo = PLAN_LABELS[plan] ?? PLAN_LABELS.free;
  const usage = data?.usage ?? { used: 0, limit: planInfo.calls };
  const usagePercent = Math.min(100, (usage.used / (usage.limit || 1)) * 100);
  const displayName = data?.user?.name ?? user?.name ?? "";
  const email = data?.user?.email ?? user?.email ?? "";
  const initials = (displayName || email || "U").charAt(0).toUpperCase();

  return (
    <div className="w-full space-y-6 pb-24 min-w-0">
      {/* Header */}
      <div className="border-b pb-5">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
          Account Settings
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Manage your personal profile, security credentials, and active subscription.
        </p>
      </div>

      {/* Profile Section */}
      <Card className="shadow-xs border-zinc-200/80 dark:border-zinc-800">
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-blue-600" />
            <CardTitle className="text-base font-semibold">User Profile</CardTitle>
          </div>
          <CardDescription className="text-xs">
            Personal identity and account credentials
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white font-bold text-2xl shadow-sm shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-semibold text-lg text-foreground leading-tight">
                  {displayName || "Digital Rubix Member"}
                </p>
                <Badge className={cn("text-xs font-semibold px-2 py-0.5 border-0", planInfo.color)}>
                  {planInfo.label} Plan
                </Badge>
              </div>
              <p className="text-muted-foreground text-xs sm:text-sm mt-0.5 truncate">{email}</p>
            </div>
          </div>

          <div className="border-t pt-4 space-y-4 text-xs sm:text-sm">
            <div className="space-y-1.5">
              <Label htmlFor="display-name" className="text-xs font-semibold">Display Name</Label>
              {editingName ? (
                <div className="flex items-center gap-2 max-w-md">
                  <Input
                    id="display-name"
                    value={nameValue}
                    onChange={(e) => setNameValue(e.target.value)}
                    placeholder="Your full name"
                    className="text-xs sm:text-sm h-9"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") updateProfileMutation.mutate(nameValue);
                      if (e.key === "Escape") setEditingName(false);
                    }}
                    autoFocus
                  />
                  <Button
                    size="sm"
                    className="h-9 px-3 bg-blue-600 hover:bg-blue-700 text-white shrink-0"
                    onClick={() => updateProfileMutation.mutate(nameValue)}
                    disabled={updateProfileMutation.isPending || !nameValue.trim()}
                  >
                    {updateProfileMutation.isPending ? "Saving…" : "Save"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-9 px-3 shrink-0"
                    onClick={() => setEditingName(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <span className="text-foreground font-medium">{displayName || "Not set"}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs px-2.5"
                    onClick={() => {
                      setNameValue(displayName);
                      setEditingName(true);
                    }}
                  >
                    Edit
                  </Button>
                </div>
              )}
            </div>

            <div className="space-y-1 pt-2">
              <Label className="text-xs font-semibold">Registered Email</Label>
              <p className="text-muted-foreground font-mono text-xs">{email}</p>
              <p className="text-[11px] text-muted-foreground/80">
                Email address is locked to your OAuth or signup provider.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Subscription Quick Card */}
      <Card className="shadow-xs border-zinc-200/80 dark:border-zinc-800">
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-blue-600" />
              <CardTitle className="text-base font-semibold">Subscription &amp; Usage</CardTitle>
            </div>
            <Link href="/billing">
              <Button size="sm" variant="ghost" className="h-7 text-xs text-blue-600 hover:text-blue-700">
                Manage Plans &rarr;
              </Button>
            </Link>
          </div>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-foreground text-sm">{planInfo.label} Plan</span>
                <span className="text-xs text-muted-foreground font-mono">
                  ({planInfo.calls.toLocaleString()} calls / mo)
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {usage.used.toLocaleString()} of {usage.limit.toLocaleString()} tool calls used in current cycle
              </p>
            </div>
            {plan !== "max" && (
              <Link href="/billing">
                <Button size="sm" className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white gap-1.5 shadow-xs">
                  <Zap className="w-3.5 h-3.5" /> Upgrade Plan
                </Button>
              </Link>
            )}
          </div>
          <div className="h-2 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-500",
                usagePercent > 80 ? "bg-amber-500" : "bg-blue-600"
              )}
              style={{ width: `${Math.max(2, usagePercent)}%` }}
            />
          </div>
        </CardContent>
      </Card>

      {/* Security Section */}
      <Card className="shadow-xs border-zinc-200/80 dark:border-zinc-800">
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600" />
            <CardTitle className="text-base font-semibold">Security &amp; Password</CardTitle>
          </div>
          <CardDescription className="text-xs">
            Update account password and active session credentials
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-semibold text-xs sm:text-sm text-foreground">Password Authentication</p>
              <p className="text-xs text-muted-foreground">
                Set a strong, unique password with at least 8 characters.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="text-xs h-8"
              onClick={() => {
                setShowPasswordForm((v) => !v);
                setPwCurrent("");
                setPwNew("");
                setPwConfirm("");
              }}
            >
              {showPasswordForm ? "Cancel" : "Change Password"}
            </Button>
          </div>

          {showPasswordForm && (
            <div className="space-y-3 pt-3 border-t max-w-md">
              <div className="space-y-1.5">
                <Label className="text-xs">Current Password</Label>
                <div className="relative">
                  <Input
                    type={showPwCurrent ? "text" : "password"}
                    value={pwCurrent}
                    onChange={(e) => setPwCurrent(e.target.value)}
                    placeholder="Your current password"
                    className="pr-9 text-xs sm:text-sm h-9"
                  />
                  <button
                    type="button"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowPwCurrent((v) => !v)}
                  >
                    {showPwCurrent ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">New Password</Label>
                <div className="relative">
                  <Input
                    type={showPwNew ? "text" : "password"}
                    value={pwNew}
                    onChange={(e) => setPwNew(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="pr-9 text-xs sm:text-sm h-9"
                  />
                  <button
                    type="button"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    onClick={() => setShowPwNew((v) => !v)}
                  >
                    {showPwNew ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">Confirm New Password</Label>
                <Input
                  type="password"
                  value={pwConfirm}
                  onChange={(e) => setPwConfirm(e.target.value)}
                  placeholder="Repeat new password"
                  className="text-xs sm:text-sm h-9"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleChangePassword();
                  }}
                />
              </div>

              <Button
                size="sm"
                className="w-full bg-blue-600 hover:bg-blue-700 text-white h-9 text-xs font-semibold"
                onClick={handleChangePassword}
                disabled={changePasswordMutation.isPending || !pwCurrent || !pwNew || !pwConfirm}
              >
                {changePasswordMutation.isPending ? "Updating…" : "Update Password"}
              </Button>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t text-xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <div>
                <span className="font-semibold text-foreground">Active Session</span>
                <span className="text-muted-foreground ml-2">Signed in as {email}</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Danger Zone */}
      <Card className="border-destructive/30 bg-destructive/5 dark:bg-destructive/10">
        <CardHeader className="pb-3 border-b border-destructive/20">
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-4 h-4" />
            <CardTitle className="text-base font-semibold">Danger Zone</CardTitle>
          </div>
          <CardDescription className="text-xs text-destructive/80">
            Irreversible account and data deletion
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4 space-y-3">
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            Permanently delete your Digital Rubix account, revoke all 7 OAuth platform tokens, remove API keys, and erase campaign audit history. This action cannot be undone.
          </p>

          {!confirmDelete ? (
            <Button
              variant="outline"
              size="sm"
              className="border-destructive/50 text-destructive hover:bg-destructive hover:text-white text-xs h-8"
              onClick={() => setConfirmDelete(true)}
            >
              Delete Account
            </Button>
          ) : (
            <div className="p-4 rounded-xl border border-destructive/30 bg-white dark:bg-zinc-900 space-y-3 max-w-md">
              <p className="text-xs font-semibold text-destructive">
                Are you absolutely certain? All your connected ad accounts and tokens will be permanently deleted.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-8 text-xs font-semibold"
                  disabled={deleteAccountMutation.isPending}
                  onClick={() => deleteAccountMutation.mutate()}
                >
                  {deleteAccountMutation.isPending ? "Deleting…" : "Confirm Immediate Deletion"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setConfirmDelete(false)}
                  disabled={deleteAccountMutation.isPending}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

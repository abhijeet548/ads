import { useState } from "react";
import { PasswordDialog } from "@/components/password-dialog";
import { useAuth } from "@/context/auth";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Link } from "wouter";
import {
  Zap, User, Shield, CreditCard, CheckCircle2, Eye, EyeOff, Lock, Trash2, AlertTriangle, KeyRound, Check, Sparkles, Building2
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

/** Email alerts: on / off for this person, and a test email. */
function EmailAlertsCard() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data } = useQuery<{ on: boolean; serverReady: boolean; email: string }>({
    queryKey: ["email-alerts"],
    queryFn: () => fetch("/api/user/email-alerts", { credentials: "include" }).then((r) => r.json()),
  });
  const save = useMutation({
    mutationFn: (on: boolean) => fetch("/api/user/email-alerts", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) }).then((r) => r.json()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["email-alerts"] }),
  });
  const test = useMutation({
    mutationFn: async () => { const r = await fetch("/api/user/email-alerts/test", { method: "POST", credentials: "include" }); const j = await r.json(); if (!r.ok) throw new Error(j.error ?? "Not sent"); return j; },
    onSuccess: (j: any) => toast({ title: "Test email sent", description: `Check the inbox of ${j.to} (and spam, the first time).` }),
    onError: (e: Error) => toast({ title: "Test email not sent", description: e.message, variant: "destructive" }),
  });
  if (!data) return null;
  return (
    <Card className="shadow-xs border-border">
      <CardHeader className="pb-4 border-b">
        <CardTitle className="text-base font-semibold">Email alerts</CardTitle>
        <CardDescription className="text-xs">An email to {data.email} when a campaign is ready for your check, a change waits for your approval, something is missing, or a build stopped. A spreadsheet of many campaigns sends one email, not one per row.</CardDescription>
      </CardHeader>
      <CardContent className="pt-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="email-alerts" className="text-sm">Send me these emails</Label>
          <Switch id="email-alerts" checked={data.on} onCheckedChange={(v) => save.mutate(v)} disabled={save.isPending} />
        </div>
        {data.serverReady
          ? <Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>Send me a test email</Button>
          : <p className="text-xs text-amber-700 dark:text-amber-300">Email is not set up yet. The admin adds the mailbox in Administration → Keys &amp; integrations → Email alerts; until then no emails are sent.</p>}
      </CardContent>
    </Card>
  );
}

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
          Your name, password and sign-in details.
        </p>
      </div>

      {/* Profile Section */}
      <Card className="shadow-xs border-border">
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-blue-600 dark:text-blue-300" />
            <CardTitle className="text-base font-semibold">User Profile</CardTitle>
          </div>
          <CardDescription className="text-xs">
            Personal identity and account credentials
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-blue-600 to-cyan-500 flex items-center justify-center text-white font-bold text-2xl shadow-sm shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-semibold text-lg text-foreground leading-tight">
                  {displayName || "Digital Rubix Member"}
                </p>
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
                To change your email, ask your admin (Team page).
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <EmailAlertsCard />

      {/* Security Section */}
      <Card className="shadow-xs border-border">
        <CardHeader className="pb-4 border-b">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-600 dark:text-blue-300" />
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
                Use a strong password you do not use anywhere else.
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
              Change password
            </Button>
          </div>

          {/* Same dialog as the account menu: one password form in the whole panel. */}
          <PasswordDialog open={showPasswordForm} onOpenChange={setShowPasswordForm} />

          <div className="flex items-center justify-between pt-3 border-t text-xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 dark:text-emerald-300" />
              <div>
                <span className="font-semibold text-foreground">Active Session</span>
                <span className="text-muted-foreground ml-2">Signed in as {email}</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Leaving: internal tool, access is removed by the admin (Team page), never self-deleted. */}
      <Card className="shadow-xs">
        <CardContent className="pt-5 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 mt-0.5 text-muted-foreground shrink-0" />
          <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
            Leaving the team or need your access removed? Ask your admin to remove you on the <b>Team</b> page.
            Your campaigns and chats stay with the workspace.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

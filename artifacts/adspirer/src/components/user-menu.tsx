import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Settings,
  RotateCcw,
  LogOut,
  ChevronDown,
  Shield,
  CreditCard,
  User,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface UserProfile {
  id?: number | string;
  name?: string | null;
  email: string;
  plan?: string;
  isAdmin?: boolean;
}

export function UserMenu({
  user,
  onSignOut,
  onOpenPassword,
}: {
  user: UserProfile;
  onSignOut: () => void;
  onOpenPassword: () => void;
}) {
  const [, setLocation] = useLocation();
  const displayName = user.name || user.email.split("@")[0];
  const roleTitle = user.isAdmin ? "Super Admin" : `${user.plan ? user.plan.toUpperCase() : "FREE"} Tier`;

  // Get initials (up to 2 letters)
  const getInitials = (nameStr: string) => {
    const parts = nameStr.trim().split(" ");
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return nameStr.slice(0, 2).toUpperCase();
  };

  const initials = getInitials(displayName);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 p-1 xl:px-2.5 xl:py-1.5 rounded-xl shrink-0 border border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-all text-left group shadow-2xs"
        >
          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 font-bold text-xs flex items-center justify-center shrink-0 border border-blue-200/60 dark:border-blue-800">
            {initials}
          </div>
          <div className="hidden xl:block min-w-0 max-w-[140px] pr-1">
            <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 leading-tight truncate">
              {displayName}
            </p>
            <p className="text-[10px] text-zinc-400 dark:text-zinc-500 font-medium leading-none mt-0.5 whitespace-nowrap truncate">
              {roleTitle}
            </p>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-zinc-400 group-hover:text-zinc-600 dark:group-hover:text-zinc-300 transition-transform" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-64 p-0 rounded-2xl shadow-xl border-zinc-200 dark:border-zinc-800 overflow-hidden"
      >
        {/* User Profile Header Card (Matches Reference Image 4) */}
        <div className="p-4 flex flex-col items-center text-center bg-zinc-50/60 dark:bg-zinc-900/60 border-b border-zinc-200/80 dark:border-zinc-800">
          <div className="w-13 h-13 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-bold text-base flex items-center justify-center mb-2.5 shadow-xs border border-blue-200 dark:border-blue-800">
            {initials}
          </div>
          <h3 className="font-bold text-sm text-foreground leading-tight">{displayName}</h3>
          <div className="flex items-center gap-1.5 mt-1">
            <span className="text-[11px] text-muted-foreground font-medium">{roleTitle}</span>
            {user.isAdmin && (
              <span className="text-[9px] font-bold uppercase tracking-wider bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 rounded px-1.5 py-0.2">
                Admin
              </span>
            )}
          </div>
          <p className="text-[10px] text-muted-foreground/80 mt-0.5 truncate max-w-full font-mono">
            {user.email}
          </p>
        </div>

        {/* Action Items List */}
        <div className="p-1.5 space-y-0.5 text-xs">
          <DropdownMenuItem
            onClick={() => setLocation("/settings")}
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <Settings className="w-4 h-4 text-zinc-500" />
            <span>Workspace Settings</span>
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={onOpenPassword}
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <RotateCcw className="w-4 h-4 text-zinc-500" />
            <span>Update Password</span>
          </DropdownMenuItem>

          <DropdownMenuItem
            onClick={() => setLocation("/billing")}
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl cursor-pointer font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <CreditCard className="w-4 h-4 text-zinc-500" />
            <span>Billing &amp; Subscription</span>
          </DropdownMenuItem>
        </div>

        <DropdownMenuSeparator className="my-1" />

        {/* Tinted Red Sign Out Button (Matches Reference Image 4) */}
        <div className="p-2.5">
          <button
            type="button"
            onClick={onSignOut}
            className="w-full h-9 rounded-xl bg-rose-50 text-rose-600 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70 border border-rose-200/80 dark:border-rose-900/60 font-semibold text-xs flex items-center justify-center gap-2 transition-colors shadow-2xs"
          >
            <span>Sign out</span>
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Build Tag Footer */}
        <div className="py-2 px-3 border-t border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/50 text-center">
          <p className="text-[10px] text-muted-foreground font-mono leading-tight">
            Digital Rubix Ads • v1.0.1 (prod)
          </p>
          <p className="text-[9px] text-muted-foreground/60 leading-tight mt-0.5">
            Built: 16 Nov 2026, 1:00 pm
          </p>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}


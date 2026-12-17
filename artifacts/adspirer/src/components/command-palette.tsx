import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandSeparator,
} from "@/components/ui/command";
import {
  LayoutDashboard,
  Sparkles,
  Link2,
  Brain,
  MessageSquare,
  Zap,
  CreditCard,
  Settings,
  BookOpen,
  Shield,
  Search,
  ExternalLink,
  Users,
  Activity,
  Layers,
  KeyRound,
  FileCode,
} from "lucide-react";

export function CommandPalette({
  open,
  onOpenChange,
  isAdmin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin?: boolean;
}) {
  const [, setLocation] = useLocation();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName))) {
        e.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [open, onOpenChange]);

  const runCommand = (command: () => void) => {
    onOpenChange(false);
    command();
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput placeholder="Type a command, tool, or screen to jump to..." />
      <CommandList className="max-h-[380px] text-xs">
        <CommandEmpty>No matching tools or screens found.</CommandEmpty>

        <CommandGroup heading="Workspace & Navigation">
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/dashboard"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4 text-blue-600" />
            <span>Executive Dashboard</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/onboarding"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-purple-600" />
            <span>Multi-Platform Onboarding</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/connections"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Link2 className="w-4 h-4 text-emerald-600" />
            <span>Connected Ad Accounts (7 Networks)</span>
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="AI Agent Intelligence">
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/skills"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Brain className="w-4 h-4 text-blue-600" />
            <span>Agent Skills &amp; Rules</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/prompts"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <MessageSquare className="w-4 h-4 text-indigo-600" />
            <span>Production Prompt Suites</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/setup"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Zap className="w-4 h-4 text-amber-600" />
            <span>AI Client Setup (MCP SSE Endpoint)</span>
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Account &amp; Resources">
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/billing"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <CreditCard className="w-4 h-4 text-emerald-600" />
            <span>Subscription &amp; Plans</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/settings"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <Settings className="w-4 h-4 text-zinc-600" />
            <span>Account Settings</span>
          </CommandItem>
          <CommandItem
            onSelect={() => runCommand(() => setLocation("/docs"))}
            className="flex items-center gap-2 cursor-pointer"
          >
            <BookOpen className="w-4 h-4 text-sky-600" />
            <span>Platform Documentation</span>
          </CommandItem>
        </CommandGroup>

        {isAdmin && (
          <>
            <CommandSeparator />
            <CommandGroup heading="Administration">
              <CommandItem
                onSelect={() => runCommand(() => setLocation("/admin"))}
                className="flex items-center gap-2 cursor-pointer"
              >
                <Shield className="w-4 h-4 text-rose-600" />
                <span>Admin Console Overview</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => setLocation("/admin?tab=users"))}
                className="flex items-center gap-2 cursor-pointer"
              >
                <Users className="w-4 h-4 text-rose-600" />
                <span>Manage Users &amp; Quotas</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => setLocation("/admin?tab=tool-calls"))}
                className="flex items-center gap-2 cursor-pointer"
              >
                <Activity className="w-4 h-4 text-rose-600" />
                <span>Live Tool Calls Log</span>
              </CommandItem>
              <CommandItem
                onSelect={() => runCommand(() => setLocation("/admin?tab=mcp-tools"))}
                className="flex items-center gap-2 cursor-pointer"
              >
                <FileCode className="w-4 h-4 text-rose-600" />
                <span>253 MCP Tools Registry</span>
              </CommandItem>
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  );
}


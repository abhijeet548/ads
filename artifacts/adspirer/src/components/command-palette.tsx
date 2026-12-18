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

const GROUPS: { heading: string; admin?: boolean; items: { label: string; to: string; icon: any; keywords?: string }[] }[] = [
  { heading: "Work", items: [
    { label: "Ads Assistant (chat)", to: "/chat", icon: MessageSquare, keywords: "ai ask create campaign" },
    { label: "Campaigns", to: "/factory", icon: Layers, keywords: "factory review live paused" },
    { label: "New campaign", to: "/factory?tab=new", icon: Sparkles, keywords: "create form sheet" },
    { label: "Performance", to: "/dashboard", icon: LayoutDashboard, keywords: "spend leads report dashboard" },
  ] },
  { heading: "Setup", items: [
    { label: "Ad accounts", to: "/connections", icon: Link2, keywords: "connect google meta" },
    { label: "Connect a new ad account", to: "/onboarding", icon: Zap, keywords: "onboarding wizard" },
    { label: "AI rules & memory", to: "/skills", icon: Brain, keywords: "skills rules" },
    { label: "Team", to: "/team", icon: Users },
  ] },
  { heading: "Account", items: [
    { label: "My account", to: "/settings", icon: Settings, keywords: "password profile" },
    { label: "Help (opens in a new tab)", to: "/docs", icon: BookOpen, keywords: "docs guide" },
    { label: "Use from Claude / ChatGPT", to: "/setup", icon: KeyRound, keywords: "mcp connector key" },
    { label: "Prompt library", to: "/prompts", icon: FileCode },
  ] },
  { heading: "Administration", admin: true, items: [
    { label: "Admin console", to: "/admin", icon: Shield },
    { label: "Users", to: "/admin?tab=users", icon: Users },
    { label: "Tool calls log", to: "/admin?tab=tool-calls", icon: Activity },
    { label: "Tools list", to: "/admin?tab=mcp-tools", icon: FileCode },
  ] },
];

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
      <CommandList className="max-h-[380px] text-sm">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {GROUPS.filter((g) => !g.admin || isAdmin).map((g, gi) => (
          <div key={g.heading}>
            {gi > 0 && <CommandSeparator />}
            <CommandGroup heading={g.heading}>
              {g.items.map((i) => (
                <CommandItem key={i.to} value={`${i.label} ${i.keywords ?? ""}`} onSelect={() => runCommand(() => (i.to.startsWith("/docs") ? window.open(i.to, "_blank", "noopener") : setLocation(i.to)))} className="flex cursor-pointer items-center gap-2">
                  <i.icon className="h-4 w-4 text-muted-foreground" /><span>{i.label}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </div>
        ))}
      </CommandList>
    </CommandDialog>
  );
}


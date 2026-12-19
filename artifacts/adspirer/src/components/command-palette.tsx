import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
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
  Megaphone,
  Image as ImageIcon,
} from "lucide-react";

const GROUPS: { heading: string; admin?: boolean; items: { label: string; to: string; icon: any; keywords?: string }[] }[] = [
  { heading: "Work", items: [
    { label: "Ads Assistant (chat)", to: "/chat", icon: MessageSquare, keywords: "ai ask create campaign" },
    { label: "Campaigns", to: "/factory", icon: Layers, keywords: "factory review live paused" },
    { label: "New campaign", to: "/factory?tab=new", icon: Sparkles, keywords: "create form sheet" },
    { label: "Performance", to: "/dashboard", icon: LayoutDashboard, keywords: "spend leads report dashboard" },
    { label: "Library (photos, videos, files)", to: "/library", icon: ImageIcon, keywords: "upload images media assets creatives" },
  ] },
  { heading: "Setup", items: [
    { label: "Ad accounts", to: "/connections", icon: Link2, keywords: "connect google meta" },
    { label: "Connect a new ad account", to: "/connections", icon: Zap, keywords: "onboarding wizard connect" },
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
  onlyPages,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin?: boolean;
  /** Team members: only the pages they can open. */
  onlyPages?: Set<string>;
}) {
  const [, setLocation] = useLocation();
  // Also search your chats, campaigns and uploaded files (loaded only while the search is open).
  const get = (url: string): Promise<any> => fetch(url, { credentials: "include" }).then((r) => (r.ok ? r.json() : {}));
  const { data: chatData } = useQuery({ queryKey: ["palette", "chats"], queryFn: () => get("/api/assistant/sessions"), enabled: open, staleTime: 30_000 });
  const { data: runData } = useQuery({ queryKey: ["palette", "runs"], queryFn: () => get("/api/agentic/runs?limit=300"), enabled: open, staleTime: 30_000 });
  const { data: fileData } = useQuery({ queryKey: ["palette", "files"], queryFn: () => get("/api/assistant/files"), enabled: open, staleTime: 30_000 });
  const chats = ((chatData?.sessions ?? []) as { id: string; title: string }[]).slice(0, 50);
  const runs = ((runData?.runs ?? []) as { id: string; kind: string; status: string; campaignName?: string | null; importedName?: string | null; brief?: any; platform: string }[])
    .filter((r) => r.kind !== "edit" && r.kind !== "optimize").slice(0, 300);
  const projects = [...new Set(((fileData?.files ?? []) as { project?: string }[]).map((f) => f.project).filter(Boolean) as string[])].slice(0, 30);
  const runLabel = (r: (typeof runs)[number]) => r.campaignName || r.importedName || r.brief?.projectName || r.brief?.product || r.brief?.businessName || "Campaign";
  const STATUS: Record<string, string> = { awaiting_review: "ready for review", live: "in the ad account", failed: "stopped", rejected: "rejected", awaiting_brain: "being written", running: "being built", queued: "queued" };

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
      <CommandInput placeholder="Search pages, campaigns, chats, projects…" />
      <CommandList className="max-h-[380px] text-sm">
        <CommandEmpty>Nothing found.</CommandEmpty>
        {GROUPS.filter((g) => !g.admin || isAdmin).map((g) => (onlyPages ? { ...g, items: g.items.filter((i) => onlyPages.has(i.to.split("?")[0])) } : g)).filter((g) => g.items.length).map((g, gi) => (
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
        {runs.length > 0 && (<>
          <CommandSeparator />
          <CommandGroup heading="Campaigns">
            {runs.map((r) => (
              <CommandItem key={r.id} value={`campaign ${runLabel(r)} ${r.brief?.product ?? ""} ${r.brief?.businessName ?? ""} ${r.platform} ${r.id}`} onSelect={() => runCommand(() => setLocation(`/factory?run=${r.id}`))} className="flex cursor-pointer items-center gap-2">
                <Megaphone className="h-4 w-4 text-muted-foreground" /><span className="truncate">{runLabel(r)}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{r.platform === "meta_ads" ? "Meta" : "Google"} · {STATUS[r.status] ?? r.status.replace(/_/g, " ")}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </>)}
        {chats.length > 0 && (<>
          <CommandSeparator />
          <CommandGroup heading="Chats">
            {chats.map((c) => (
              <CommandItem key={c.id} value={`chat ${c.title} ${c.id}`} onSelect={() => runCommand(() => setLocation(`/chat?c=${c.id}`))} className="flex cursor-pointer items-center gap-2">
                <MessageSquare className="h-4 w-4 text-muted-foreground" /><span className="truncate">{c.title}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </>)}
        {projects.length > 0 && (<>
          <CommandSeparator />
          <CommandGroup heading="Project photos & videos">
            {projects.map((p) => (
              <CommandItem key={p} value={`files photos images videos ${p}`} onSelect={() => runCommand(() => setLocation(`/library?q=${encodeURIComponent(p)}`))} className="flex cursor-pointer items-center gap-2">
                <ImageIcon className="h-4 w-4 text-muted-foreground" /><span className="truncate">{p}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </>)}
      </CommandList>
    </CommandDialog>
  );
}


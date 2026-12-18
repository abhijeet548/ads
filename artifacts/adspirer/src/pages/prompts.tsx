import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { askAssistant } from "@/lib/ask";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  GoogleAdsIcon,
  MetaAdsIcon,
  LinkedInAdsIcon,
  TikTokAdsIcon,
  AmazonAdsIcon,
  ChatGPTIcon,
  MicrosoftAdsIcon,
} from "@/components/platform-icons";
import { Search, Copy, Check, Sparkles, MessageSquare, Hand, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface Prompt {
  text: string;
  category: string;
  tool: string;
  switchOn?: boolean;
  auto?: boolean;
}

interface Platform {
  id: string;
  name: string;
  Icon: React.ComponentType<{ className?: string }>;
  prompts: Prompt[];
}

/** Tab look per tool group. The prompts themselves come from the server, built from the live tool list. */
const PLATFORM_META: Record<string, { name: string; Icon: Platform["Icon"]; order: number }> = {
  google_ads: { name: "Google Ads", Icon: GoogleAdsIcon, order: 1 },
  meta_ads: { name: "Meta Ads", Icon: MetaAdsIcon, order: 2 },
  utilities: { name: "Reports, rules & factory", Icon: Sparkles, order: 3 },
  linkedin_ads: { name: "LinkedIn Ads", Icon: LinkedInAdsIcon, order: 4 },
  tiktok_ads: { name: "TikTok Ads", Icon: TikTokAdsIcon, order: 5 },
  microsoft_ads: { name: "Microsoft Ads", Icon: MicrosoftAdsIcon, order: 6 },
  amazon_ads: { name: "Amazon Ads", Icon: AmazonAdsIcon, order: 7 },
  chatgpt_ads: { name: "ChatGPT Ads", Icon: ChatGPTIcon, order: 8 },
};

interface LibraryResponse {
  platforms: { platform: string; prompts: Prompt[] }[];
  totalTools: number;
  curated: number;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className={cn(
        "flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-all shrink-0 shadow-2xs",
        copied
          ? "bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
          : "bg-white dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/80 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-700"
      )}
      title="Copy prompt"
    >
      {copied ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="w-3.5 h-3.5 text-zinc-400 group-hover:text-blue-500" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

export default function PromptsPage() {
  const [, navigate] = useLocation();
  const { data, isLoading } = useQuery<LibraryResponse>({
    queryKey: ["prompt-library"],
    queryFn: async () => {
      const r = await fetch("/api/user/prompt-library", { credentials: "include" });
      if (!r.ok) throw new Error("Could not load the prompt library");
      return r.json();
    },
    staleTime: 10 * 60_000,
  });
  const PLATFORMS: Platform[] = useMemo(
    () =>
      (data?.platforms ?? [])
        .filter((g) => g.prompts.length > 0 && PLATFORM_META[g.platform])
        .sort((a, b) => PLATFORM_META[a.platform].order - PLATFORM_META[b.platform].order)
        .map((g) => ({ id: g.platform, name: PLATFORM_META[g.platform].name, Icon: PLATFORM_META[g.platform].Icon, prompts: g.prompts })),
    [data],
  );
  const [activeTab, setActiveTab] = useState("google_ads");
  const [activeCategory, setActiveCategory] = useState("All");
  const [search, setSearch] = useState("");
  const [copiedAll, setCopiedAll] = useState(false);

  const platform: Platform = PLATFORMS.find((p) => p.id === activeTab) ?? PLATFORMS[0] ?? { id: "", name: "", Icon: Sparkles, prompts: [] };

  const categories = useMemo(() => {
    const cats = Array.from(new Set(platform.prompts.map((p) => p.category)));
    return ["All", ...cats];
  }, [platform]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return platform.prompts.filter((p) => {
      const matchCat = activeCategory === "All" || p.category === activeCategory;
      const matchSearch = !q || p.text.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.tool.toLowerCase().includes(q);
      return matchCat && matchSearch;
    });
  }, [platform, activeCategory, search]);

  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    filtered.forEach((p) => {
      if (!map.has(p.category)) map.set(p.category, []);
      map.get(p.category)!.push(p);
    });
    return map;
  }, [filtered]);

  const handleCopyAll = () => {
    navigator.clipboard.writeText(filtered.map((p) => `"${p.text}"`).join("\n"));
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  const totalPrompts = PLATFORMS.reduce((a, p) => a + p.prompts.length, 0);

  return (
    <div className="w-full space-y-6 pb-16 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 text-white flex items-center justify-center shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Prompt library
            </h1>
            <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[11px] font-bold">
              Copy &amp; use
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl leading-relaxed">
            Ready-made instructions for every tool the AI has. Press <b>Ask in chat</b> (or copy it), change the details, and send. This list updates by itself when a tool is added.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl px-3.5 py-2 border border-zinc-200/60 dark:border-zinc-700/60 shrink-0 self-start sm:self-auto">
          <Sparkles className="w-3.5 h-3.5 text-blue-600" />
          <span>{totalPrompts} prompts · all {data?.totalTools ?? 0} AI tools covered</span>
        </div>
      </div>

      {/* Platform Tabs */}
      <div className="flex gap-2 flex-wrap">
        {PLATFORMS.map((p) => {
          const active = activeTab === p.id;
          return (
            <button
              key={p.id}
              onClick={() => { setActiveTab(p.id); setActiveCategory("All"); setSearch(""); }}
              className={cn(
                "flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all shadow-2xs",
                active
                  ? "bg-blue-50 text-blue-700 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800 shadow-xs"
                  : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              )}
            >
              <p.Icon className="w-4 h-4 object-contain" />
              {p.name}
              <span className={cn(
                "text-[10px] px-1.5 py-0.2 rounded-full font-bold",
                active ? "bg-blue-200/60 text-blue-800 dark:bg-blue-900 dark:text-blue-200" : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
              )}>
                {p.prompts.length}
              </span>
            </button>
          );
        })}
      </div>

      {/* Search & Copy All Row */}
      <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-400 pointer-events-none" />
          <Input
            placeholder="Search prompts or tool names (e.g. wasted spend, budget, RSA)..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800 text-xs sm:text-sm"
          />
        </div>
        <button
          onClick={handleCopyAll}
          className="flex items-center justify-center gap-1.5 text-xs font-semibold px-4 h-9 rounded-xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors whitespace-nowrap shrink-0 shadow-2xs"
        >
          {copiedAll ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-zinc-400" />}
          Copy All {filtered.length} Prompts
        </button>
      </div>

      {/* Category Pills */}
      <div className="flex gap-1.5 flex-wrap">
        {categories.map((cat) => {
          const count = cat === "All" ? platform.prompts.length : platform.prompts.filter((p) => p.category === cat).length;
          const active = activeCategory === cat;
          return (
            <button
              key={cat}
              onClick={() => setActiveCategory(cat)}
              className={cn(
                "text-xs px-3 py-1.5 rounded-xl border transition-all font-semibold shadow-2xs",
                active
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 border-zinc-900 dark:border-zinc-100"
                  : "bg-white dark:bg-zinc-900 border-zinc-200/80 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
              )}
            >
              {cat}
              <span className={cn("ml-1.5 text-[10px]", active ? "opacity-80" : "text-zinc-400")}>
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Prompts Grouped by Category */}
      {isLoading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-zinc-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading prompts…</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-zinc-400 border border-dashed rounded-2xl bg-white/50 dark:bg-zinc-900/50">
          <Search className="w-8 h-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm font-semibold">No prompts match your search</p>
          <p className="text-xs text-zinc-500 mt-0.5">Try searching for keywords like "budget", "campaign", or "report".</p>
        </div>
      ) : (
        <div className="space-y-6 pb-8">
          {Array.from(grouped.entries()).map(([category, prompts]) => (
            <div key={category} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{category}</h3>
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-bold">{prompts.length}</Badge>
              </div>
              <div className="grid gap-2">
                {prompts.map((prompt, i) => (
                  <div
                    key={i}
                    className="group flex items-start justify-between gap-3 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 rounded-2xl px-4 py-3 hover:border-zinc-300 dark:hover:border-zinc-700 hover:shadow-xs transition-all"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-xs sm:text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed font-medium">
                        &ldquo;{prompt.text}&rdquo;
                      </p>
                      <p className="text-[10px] text-zinc-400 font-mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>Tool: <span className="text-blue-600 dark:text-blue-400">{prompt.tool}</span></span>
                        {prompt.switchOn && (
                          <span className="inline-flex items-center gap-1 font-sans font-semibold text-amber-700 bg-amber-50 dark:bg-amber-950/50 dark:text-amber-300 rounded-md px-1.5 py-0.5">
                            <Hand className="w-3 h-3" /> {prompt.tool.includes("_enable_") ? "AI checks only: you switch it on in Google Ads / Meta" : "Runs only after your approval"}
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => askAssistant(prompt.text, navigate)}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold shadow-2xs bg-blue-600 text-white border-blue-600 hover:bg-blue-700"
                        title="Open the Ads Assistant with this prompt typed in"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> Ask in chat
                      </button>
                      <CopyButton text={prompt.text} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

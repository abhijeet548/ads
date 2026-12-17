import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  Plus, Pencil, Trash2, Brain, CheckCircle, Info, Lightbulb, Search, Copy, Check, Sparkles, Filter, SlidersHorizontal, BookOpen, CopyPlus
} from "lucide-react";
import { cn } from "@/lib/utils";

interface Skill {
  id: number;
  name: string;
  description: string | null;
  content: string;
  category: string;
  isActive: boolean;
  createdAt: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  general: "All Platforms",
  google_ads: "Google Ads",
  meta_ads: "Meta Ads",
  linkedin_ads: "LinkedIn Ads",
  tiktok_ads: "TikTok Ads",
  amazon_ads: "Amazon Ads",
  chatgpt_ads: "ChatGPT Ads",
  microsoft_ads: "Microsoft Ads",
};

const CATEGORY_COLORS: Record<string, string> = {
  general: "bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300",
  google_ads: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400",
  meta_ads: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400",
  linkedin_ads: "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-400",
  tiktok_ads: "bg-pink-100 text-pink-700 dark:bg-pink-950/40 dark:text-pink-400",
  amazon_ads: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400",
  chatgpt_ads: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400",
  microsoft_ads: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-400",
};

const DEFAULT_SKILLS = [
  {
    id: "d1",
    name: "Account Context First",
    description: "Always understand account state before creating anything",
    content: "Call meta_get_account_info, google_list_campaigns, or get_connections_status first to understand account state and available budgets before creating or modifying ads.",
    category: "general",
  },
  {
    id: "d2",
    name: "Confirm Before Creating",
    description: "Confirm budget, location, objective and assets before execution",
    content: "Never create a live campaign without confirming: daily/lifetime budget, target locations, campaign objective, and at least one creative asset or landing page URL.",
    category: "general",
  },
  {
    id: "d3",
    name: "Currency & Region Guard",
    description: "Always confirm currency using account metadata",
    content: "For budget inputs, always check the account's native currency (e.g., INR for Indian ad accounts, USD for US accounts) returned by platform info tools before submitting budget changes.",
    category: "general",
  },
  {
    id: "d4",
    name: "Google Search Campaign Flow",
    description: "Correct step-by-step order for Google Search campaigns",
    content: "Google Search Campaign Flow: google_keyword_suggestions → google_create_search_campaign → google_set_location_targeting → google_create_ad_group → google_add_keywords → google_create_rsa → google_add_sitelinks.",
    category: "google_ads",
  },
  {
    id: "d5",
    name: "Google Bidding Strategy Rules",
    description: "Use MAXIMIZE_CLICKS for new accounts without conversion history",
    content: "For new accounts or campaigns without at least 30 conversions in the last 30 days, default to MAXIMIZE_CLICKS. Only use MAXIMIZE_CONVERSIONS or TARGET_CPA when the user explicitly requests it or conversion history exists.",
    category: "google_ads",
  },
  {
    id: "d6",
    name: "Meta Campaign Creation Flow",
    description: "Correct step-by-step order for Meta campaigns",
    content: "Meta Campaign Flow: meta_get_account_info → meta_create_campaign → meta_upload_asset → meta_create_ad_set → meta_create_ad_creative → meta_create_ad.",
    category: "meta_ads",
  },
  {
    id: "d7",
    name: "Creative Fatigue Detection",
    description: "Monitor ad frequency and CTR correlation",
    content: "When frequency exceeds 3.0 and CTR drops over 20% week-over-week on Meta or TikTok, flag creative fatigue and recommend fresh ad creatives.",
    category: "meta_ads",
  },
  {
    id: "d8",
    name: "Amazon Sponsored Products ACOS Target",
    description: "Target 20-25% ACOS for mature product listings",
    content: "Amazon Ads Rule: For established product listings, maintain a target ACOS of 20-25%. If ACOS exceeds 35%, reduce keyword bids on low-converting search terms and add them as negative exact keywords.",
    category: "amazon_ads",
  },
  {
    id: "d9",
    name: "ChatGPT Native Ad Disclosure & Compliance",
    description: "Ensure transparency and sponsored context in conversational prompts",
    content: "ChatGPT Ads Rule: Ensure sponsored product placements include clear transparent branding, accurate direct purchase URLs, and concise benefit summaries tailored to conversational queries.",
    category: "chatgpt_ads",
  },
  {
    id: "d10",
    name: "Microsoft Ads Bing & LinkedIn Integration",
    description: "Leverage B2B LinkedIn profile targeting on Bing search",
    content: "Microsoft Ads Flow: Pair Bing search queries with LinkedIn Profile Targeting (Industry, Job Function, and Company) for high-intent B2B conversion campaigns.",
    category: "microsoft_ads",
  },
  {
    id: "d11",
    name: "Load Custom Skills Session Hook",
    description: "Always load user skills at the start of every session",
    content: "At the start of every session, call list_user_skills to load the user's custom brand standards, compliance rules, and campaign preferences before executing any tool actions.",
    category: "general",
  },
];

const QUICK_STARTER_RULES = [
  {
    name: "Target ROAS Guard",
    description: "Pause underperforming search campaigns automatically",
    category: "google_ads",
    content: "If a search campaign spends more than $100 in the last 7 days with ROAS < 2.0x, automatically pause the lowest performing ad groups and notify the team.",
  },
  {
    name: "Creative Fatigue Alert",
    description: "Monitor Meta & TikTok ad frequency spikes",
    category: "meta_ads",
    content: "When frequency exceeds 3.2 and CTR drops over 15% week-over-week on Meta or TikTok, flag creative fatigue and recommend fresh ad creatives.",
  },
  {
    name: "Daily Budget Safety Ceiling",
    description: "Prevent accidental overspending spikes",
    category: "general",
    content: "Never increase a campaign's daily or lifetime budget by more than 20% in a single day without requiring explicit confirmation.",
  },
];

function SkillForm({
  initial,
  onSave,
  onCancel,
  loading,
}: {
  initial?: Partial<Skill> | { name: string; description: string; content: string; category: string };
  onSave: (data: { name: string; description: string; content: string; category: string }) => void;
  onCancel: () => void;
  loading: boolean;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [content, setContent] = useState(initial?.content ?? "");
  const [category, setCategory] = useState(initial?.category ?? "general");

  useEffect(() => {
    if (initial) {
      setName(initial.name ?? "");
      setDescription(initial.description ?? "");
      setContent(initial.content ?? "");
      setCategory(initial.category ?? "general");
    } else {
      setName("");
      setDescription("");
      setContent("");
      setCategory("general");
    }
  }, [initial]);

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label className="text-sm font-medium">Skill Name</label>
        <Input
          placeholder="e.g. Real Estate Budget & Geo Defaults"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium">
          One-line Summary <span className="text-muted-foreground font-normal">(optional)</span>
        </label>
        <Input
          placeholder="e.g. Sets default budget, city targeting, and bidding strategy"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium">Instructions for the AI</label>
        <Textarea
          placeholder={`e.g. Always set daily budget to ₹1,500 for Indian real estate clients. Use MAXIMIZE_CLICKS bidding. Campaign naming convention: BRAND_[ProjectName]_Search. Always target the specific metropolitan city, never all of India.`}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={5}
          className="resize-none font-mono text-xs leading-relaxed"
        />
        <p className="text-xs text-muted-foreground">
          Write exactly what you want the AI to remember and follow. The AI loads this rule into its system prompt automatically.
        </p>
      </div>
      <div className="space-y-1.5">
        <label className="text-sm font-medium">Platform Scope</label>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(CATEGORY_LABELS).map(([val, label]) => (
              <SelectItem key={val} value={val}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <DialogFooter className="pt-2">
        <Button variant="outline" onClick={onCancel} disabled={loading}>
          Cancel
        </Button>
        <Button
          onClick={() => onSave({ name, description, content, category })}
          disabled={loading || !name.trim() || !content.trim()}
          className="bg-blue-600 hover:bg-blue-700 text-white"
        >
          {loading ? "Saving…" : "Save Skill"}
        </Button>
      </DialogFooter>
    </div>
  );
}

export default function SkillsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [editSkill, setEditSkill] = useState<Skill | null>(null);
  const [deleteSkill, setDeleteSkill] = useState<Skill | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | number | null>(null);
  const [starterTemplate, setStarterTemplate] = useState<{ name: string; description: string; content: string; category: string } | null>(null);

  const apiFetch = async (url: string, options?: RequestInit) => {
    const res = await fetch(url, { credentials: "include", ...options });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error ?? "Request failed");
    }
    return res.json();
  };

  const { data, isLoading } = useQuery<{ skills: Skill[] }>({
    queryKey: ["skills"],
    queryFn: () => apiFetch("/api/skills"),
  });
  const skills = data?.skills ?? [];

  const createMutation = useMutation({
    mutationFn: (body: object) =>
      apiFetch("/api/skills", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      setCreateOpen(false);
      toast({ title: "Skill saved", description: "Your AI agent will follow this rule automatically in every session." });
    },
    onError: (e: any) => toast({ title: "Failed to save", description: e.message, variant: "destructive" }),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, ...body }: { id: number } & object) =>
      apiFetch(`/api/skills/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      setEditSkill(null);
      toast({ title: "Skill updated", description: "Updated instructions have been saved." });
    },
    onError: (e: any) => toast({ title: "Failed to update", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/skills/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      setDeleteSkill(null);
      toast({ title: "Skill deleted" });
    },
    onError: (e: any) => toast({ title: "Failed to delete", description: e.message, variant: "destructive" }),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: number; isActive: boolean }) =>
      apiFetch(`/api/skills/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
        headers: { "Content-Type": "application/json" },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["skills"] }),
    onError: (e: any) => toast({ title: "Failed to update", description: e.message, variant: "destructive" }),
  });

  const handleCopy = (id: string | number, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleDuplicate = (skill: Skill) => {
    createMutation.mutate({
      name: `${skill.name} (Copy)`,
      description: skill.description,
      content: skill.content,
      category: skill.category,
      isActive: true,
    });
  };

  const activeCount = skills.filter((s) => s.isActive).length;

  const filteredCustomSkills = useMemo(() => {
    return skills.filter((s) => {
      const matchCat = selectedCategory === "all" || s.category === selectedCategory;
      const matchQuery =
        !searchQuery ||
        s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (s.description && s.description.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchCat && matchQuery;
    });
  }, [skills, selectedCategory, searchQuery]);

  const filteredDefaultSkills = useMemo(() => {
    return DEFAULT_SKILLS.filter((s) => {
      const matchCat = selectedCategory === "all" || s.category === selectedCategory;
      const matchQuery =
        !searchQuery ||
        s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
        s.description.toLowerCase().includes(searchQuery.toLowerCase());
      return matchCat && matchQuery;
    });
  }, [selectedCategory, searchQuery]);

  return (
    <div className="w-full space-y-6 pb-16 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-zinc-200/80 dark:border-zinc-800 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Brain className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Agent Skills &amp; Rules
            </h1>
            <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[11px] font-bold">
              System Prompt Memory
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 max-w-2xl leading-relaxed">
            Configure custom operational rules your AI agent loads automatically &mdash; brand guidelines, budget boundaries, naming formats, and platform flows.
          </p>
        </div>
        <Button
          onClick={() => {
            setStarterTemplate(null);
            setCreateOpen(true);
          }}
          className="shrink-0 self-start bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs h-9 px-4 rounded-xl shadow-xs"
        >
          <Plus className="w-4 h-4 mr-1.5" />
          Create Skill
        </Button>
      </div>

      {/* Active Status Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-blue-50/80 via-indigo-50/50 to-white dark:from-blue-950/30 dark:via-zinc-900 dark:to-zinc-900 border border-blue-200/70 dark:border-blue-900/50 text-xs sm:text-sm shadow-2xs">
        <div className="flex items-center gap-2.5 text-zinc-800 dark:text-zinc-200">
          <div className="w-8 h-8 rounded-xl bg-blue-600 flex items-center justify-center text-white shrink-0 shadow-2xs">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-zinc-900 dark:text-zinc-100">
              {activeCount} Custom Rule{activeCount !== 1 ? "s" : ""}
            </span>{" "}
            +{" "}
            <span className="font-bold text-zinc-900 dark:text-zinc-100">
              {DEFAULT_SKILLS.length} System Defaults
            </span>{" "}
            active in AI agent session memory.
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800 rounded-full px-2.5 py-0.5 shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          Runtime Hook Active
        </span>
      </div>

      {/* Search & Platform Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <Input
            placeholder="Search skills by name, instruction, or keyword..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 text-xs sm:text-sm h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800"
          />
        </div>
        <Select value={selectedCategory} onValueChange={setSelectedCategory}>
          <SelectTrigger className="w-full sm:w-[200px] text-xs h-9 rounded-xl border-zinc-200/80 dark:border-zinc-800">
            <SlidersHorizontal className="w-3.5 h-3.5 mr-1.5 text-zinc-400" />
            <SelectValue placeholder="All Platforms" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Platforms ({skills.length + DEFAULT_SKILLS.length})</SelectItem>
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Tabs */}
      <Tabs defaultValue="custom" className="w-full">
        <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
          <TabsList className="h-10 p-1 bg-zinc-100 dark:bg-zinc-800/80 rounded-xl inline-flex w-auto border border-zinc-200/60 dark:border-zinc-700/60">
            <TabsTrigger
              value="custom"
              className="rounded-lg text-xs font-semibold px-4 py-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-900 data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
            >
              Custom Rules
              <Badge className="ml-2 text-[10px] px-1.5 py-0 font-bold bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200 border-0">
                {skills.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger
              value="defaults"
              className="rounded-lg text-xs font-semibold px-4 py-1.5 data-[state=active]:bg-white dark:data-[state=active]:bg-zinc-900 data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
            >
              System Defaults
              <Badge className="ml-2 text-[10px] px-1.5 py-0 font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-0">
                {DEFAULT_SKILLS.length} Active
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Custom Skills */}
        <TabsContent value="custom" className="space-y-3">
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 rounded-2xl bg-zinc-100/60 dark:bg-zinc-800/40 animate-pulse border border-zinc-200/60" />
              ))}
            </div>
          ) : filteredCustomSkills.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center border border-dashed rounded-2xl border-zinc-300 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/40">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 shadow-2xs">
                <Brain className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">
                {searchQuery || selectedCategory !== "all" ? "No skills match your filter" : "No Custom Rules Configured Yet"}
              </h3>
              <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 max-w-md mx-auto mb-6">
                {searchQuery || selectedCategory !== "all"
                  ? "Try resetting your search query or platform filter."
                  : "Teach your AI agent your business standards, naming conventions, target margins, or preferred bidding rules."}
              </p>

              {/* Quick Starter Templates Grid */}
              {!searchQuery && selectedCategory === "all" && (
                <div className="w-full max-w-5xl mb-6">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-3 text-left">
                    Quick-Start Rule Templates (1-Click Setup)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-left">
                    {QUICK_STARTER_RULES.map((rule) => (
                      <button
                        key={rule.name}
                        type="button"
                        onClick={() => {
                          setStarterTemplate(rule);
                          setCreateOpen(true);
                        }}
                        className="rounded-xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3.5 hover:border-blue-500/80 hover:shadow-xs transition-all group text-left flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                              {CATEGORY_LABELS[rule.category] ?? rule.category}
                            </span>
                            <span className="text-zinc-300 group-hover:text-blue-600 transition-colors">&rarr;</span>
                          </div>
                          <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-100 leading-snug group-hover:text-blue-600 transition-colors">
                            {rule.name}
                          </h4>
                          <p className="text-[11px] text-zinc-400 mt-1 line-clamp-2 leading-tight">
                            {rule.description}
                          </p>
                        </div>
                        <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 mt-3 block">
                          Use Template &rarr;
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <Button
                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs h-9 px-4 rounded-xl shadow-xs"
                onClick={() => {
                  setStarterTemplate(null);
                  setCreateOpen(true);
                }}
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Create Custom Skill
              </Button>
            </div>
          ) : (
            filteredCustomSkills.map((skill) => (
              <Card
                key={skill.id}
                className={cn(
                  "transition-all duration-200 border-zinc-200/80 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700",
                  !skill.isActive && "opacity-60 bg-zinc-50/50 dark:bg-zinc-900/40"
                )}
              >
                <CardHeader className="pb-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <CardTitle className="text-base font-semibold">{skill.name}</CardTitle>
                        <Badge
                          className={cn(
                            "text-[10px] font-medium px-2 py-0.5 border-0 rounded-md",
                            CATEGORY_COLORS[skill.category] ?? CATEGORY_COLORS.general
                          )}
                        >
                          {CATEGORY_LABELS[skill.category] ?? skill.category}
                        </Badge>
                        {!skill.isActive && (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">
                            Disabled
                          </Badge>
                        )}
                      </div>
                      {skill.description && (
                        <CardDescription className="mt-1 text-xs">{skill.description}</CardDescription>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="flex items-center gap-2 pr-2 border-r">
                        <span className="text-[11px] text-muted-foreground font-medium hidden sm:inline">
                          {skill.isActive ? "Active" : "Paused"}
                        </span>
                        <Switch
                          checked={skill.isActive}
                          onCheckedChange={(v) => toggleMutation.mutate({ id: skill.id, isActive: v })}
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Copy instructions"
                        onClick={() => handleCopy(skill.id, skill.content)}
                      >
                        {copiedId === skill.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Duplicate rule"
                        onClick={() => handleDuplicate(skill)}
                      >
                        <CopyPlus className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                        title="Edit rule"
                        onClick={() => setEditSkill(skill)}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive/80 hover:text-destructive hover:bg-destructive/10"
                        onClick={() => setDeleteSkill(skill)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950 p-3 border border-zinc-200/60 dark:border-zinc-800/80 font-mono text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {skill.content}
                  </div>
                </CardContent>
              </Card>
            ))
          )}

          {skills.length > 0 && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/60 dark:border-blue-900/40 text-xs text-blue-800 dark:text-blue-300 mt-3">
              <Info className="w-4 h-4 mt-0.5 shrink-0 text-blue-600 dark:text-blue-400" />
              <span>
                <strong>Pro tip:</strong> You can also tell your AI agent directly in chat:{" "}
                <em>"Remember to always cap daily budget at ₹2,500 on new Meta ad sets"</em> — it will automatically execute{" "}
                <code className="bg-blue-100 dark:bg-blue-900/50 px-1 py-0.5 rounded font-mono">save_user_skill</code> to register it here.
              </span>
            </div>
          )}
        </TabsContent>

        {/* Tab 2: System Defaults */}
        <TabsContent value="defaults" className="mt-4 space-y-3">
          <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/60 dark:border-amber-900/40 text-xs text-amber-900 dark:text-amber-200">
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              These system defaults are active across all user sessions to prevent accidental ad spend mistakes and enforce cross-platform best practices. You can override any rule by creating a custom skill in the Custom Rules tab.
            </span>
          </div>

          {filteredDefaultSkills.map((skill) => (
            <Card
              key={skill.id}
              className="border-dashed border-zinc-300 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900/50"
            >
              <CardHeader className="pb-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle className="text-base font-semibold">{skill.name}</CardTitle>
                      <Badge
                        className={cn(
                          "text-[10px] font-medium px-2 py-0.5 border-0 rounded-md",
                          CATEGORY_COLORS[skill.category] ?? CATEGORY_COLORS.general
                        )}
                      >
                        {CATEGORY_LABELS[skill.category] ?? skill.category}
                      </Badge>
                    </div>
                    {skill.description && (
                      <CardDescription className="mt-1 text-xs">{skill.description}</CardDescription>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      title="Copy instructions"
                      onClick={() => handleCopy(skill.id, skill.content)}
                    >
                      {copiedId === skill.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </Button>
                    <Badge className="text-[10px] bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800">
                      <CheckCircle className="w-3 h-3 mr-1 text-emerald-600" />
                      Always Active
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="rounded-lg bg-zinc-50 dark:bg-zinc-950 p-3 border border-zinc-200/60 dark:border-zinc-800/80 font-mono text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                  {skill.content}
                </div>
              </CardContent>
            </Card>
          ))}
        </TabsContent>
      </Tabs>

      {/* Dialog: Create Skill */}
      <Dialog
        open={createOpen}
        onOpenChange={(v) => {
          setCreateOpen(v);
          if (!v) setStarterTemplate(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Brain className="w-5 h-5 text-blue-600" />
              {starterTemplate ? `Template: ${starterTemplate.name}` : "Create Custom Agent Skill"}
            </DialogTitle>
            <DialogDescription>
              Define instructions your AI agent will automatically respect when analyzing or managing ad campaigns.
            </DialogDescription>
          </DialogHeader>
          <SkillForm
            initial={starterTemplate || undefined}
            onSave={(data) => createMutation.mutate(data)}
            onCancel={() => {
              setCreateOpen(false);
              setStarterTemplate(null);
            }}
            loading={createMutation.isPending}
          />
        </DialogContent>
      </Dialog>

      {/* Dialog: Edit Skill */}
      <Dialog
        open={!!editSkill}
        onOpenChange={(v) => {
          if (!v) setEditSkill(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Pencil className="w-5 h-5 text-blue-600" />
              Edit Skill Instructions
            </DialogTitle>
            <DialogDescription>
              Update the rules and guidelines the AI adheres to.
            </DialogDescription>
          </DialogHeader>
          {editSkill && (
            <SkillForm
              initial={editSkill}
              onSave={(data) => updateMutation.mutate({ id: editSkill.id, ...data })}
              onCancel={() => setEditSkill(null)}
              loading={updateMutation.isPending}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Alert: Delete Skill */}
      <AlertDialog
        open={!!deleteSkill}
        onOpenChange={(v) => {
          if (!v) setDeleteSkill(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Custom Skill</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>"{deleteSkill?.name}"</strong>? Your AI agent will no longer load this rule during campaign sessions.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteSkill && deleteMutation.mutate(deleteSkill.id)}
            >
              Delete Rule
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

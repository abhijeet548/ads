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
  warnings?: string[];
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
  general: "bg-slate-100 text-slate-700 dark:bg-muted dark:text-muted-foreground",
  google_ads: "bg-blue-100 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400",
  meta_ads: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400",
  linkedin_ads: "bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-400",
  tiktok_ads: "bg-pink-100 text-pink-700 dark:bg-pink-950/40 dark:text-pink-400",
  amazon_ads: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400",
  chatgpt_ads: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400",
  microsoft_ads: "bg-cyan-100 text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-400",
};

// Examples of BUSINESS rules (the campaign process itself lives in Playbooks).
const QUICK_STARTER_RULES = [
  {
    name: "Brand voice",
    description: "How every ad and reply should sound",
    category: "general",
    content: "Write in a warm, premium and trustworthy tone. Never use the words cheap, best or guaranteed. Prefer 'Book a site visit' and 'Get brochure' as calls to action.",
  },
  {
    name: "Client facts: <project name>",
    description: "True facts the AI may use for one project",
    category: "general",
    content: "For <project name> by <builder>: 2 & 3 BHK, near <landmark>, clubhouse and pool, RERA <number>. Do not mention prices unless the brief has them.",
  },
  {
    name: "How to talk to me",
    description: "Language and style of the chat",
    category: "general",
    content: "Reply in simple English (I may write in Hinglish). Give short step-by-step answers and always show money in the account currency (₹).",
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
    onSuccess: (r: { warnings?: string[] }) => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      setCreateOpen(false);
      toast(r?.warnings?.length
        ? { title: "Rule saved — please check", description: r.warnings[0] }
        : { title: "Rule saved", description: "The AI follows it in chat and when writing campaigns." });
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
    onSuccess: (r: { warnings?: string[] }) => {
      queryClient.invalidateQueries({ queryKey: ["skills"] });
      setEditSkill(null);
      toast(r?.warnings?.length ? { title: "Rule updated — please check", description: r.warnings[0] } : { title: "Rule updated" });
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


  return (
    <div className="w-full space-y-6 pb-16 min-w-0">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-border pb-5">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-blue-600 to-cyan-500 text-white flex items-center justify-center shadow-xs">
              <Brain className="w-5 h-5" />
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              AI rules &amp; memory
            </h1>
            <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800 text-[11px] font-bold">
              Always followed
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-2xl leading-relaxed">
            Your <b>business</b> rules: brand voice, true facts about a client or project, words to use or avoid, audience, how the AI should talk to you.
            The AI reads them in every chat and when it writes campaigns.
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
          Add rule
        </Button>
      </div>

      {/* Two kinds of rules, one order */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 text-xs sm:text-sm">
          <div className="flex items-center gap-2 font-semibold text-foreground"><Brain className="h-4 w-4 text-primary" />AI rules &amp; memory (this page)</div>
          <p className="mt-1 text-muted-foreground">The <b>business</b>: brand voice, project facts, words to avoid, audience, client preferences, chat style. {activeCount} active.</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-4 text-xs sm:text-sm">
          <div className="flex items-center gap-2 font-semibold text-foreground"><SlidersHorizontal className="h-4 w-4 text-primary" />Playbooks (campaign process)</div>
          <p className="mt-1 text-muted-foreground">The <b>process</b> per campaign type: structure, naming, match types, bidding and CPC, settings, build steps.
            {" "}<a href="/factory?tab=settings" className="font-medium text-primary underline">Campaigns → Settings → Playbooks</a></p>
        </div>
        <p className="sm:col-span-2 flex items-start gap-1.5 text-[11px] text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          If they ever disagree: safety first (everything built PAUSED, RERA, ad policy), then the playbook, then these rules. A rule here that talks about bidding, match types or naming is marked so you can move it to the playbook.
        </p>
      </div>

      {/* Search & Platform Filter Bar (only once there are rules to search) */}
      {skills.length > 0 && <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search rules by name or words in them"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 text-xs sm:text-sm h-9 rounded-xl border-border"
          />
        </div>
        <Select value={selectedCategory} onValueChange={setSelectedCategory}>
          <SelectTrigger className="w-full sm:w-[200px] text-xs h-9 rounded-xl border-border">
            <SlidersHorizontal className="w-3.5 h-3.5 mr-1.5 text-muted-foreground" />
            <SelectValue placeholder="All Platforms" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Platforms ({skills.length})</SelectItem>
            {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>}

      {/* Tabs */}
      <Tabs defaultValue="custom" className="w-full">
        <div className="flex items-center justify-between gap-4 flex-wrap mb-4">
          <TabsList className="h-10 p-1 bg-muted rounded-xl inline-flex w-auto border border-border">
            <TabsTrigger
              value="custom"
              className="rounded-lg text-xs font-semibold px-4 py-1.5 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs transition-all"
            >
              Custom Rules
              <Badge className="ml-2 text-[10px] px-1.5 py-0 font-bold bg-muted text-foreground/85 border-0">
                {skills.length}
              </Badge>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Tab 1: Custom Skills */}
        <TabsContent value="custom" className="space-y-3">
          {isLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-28 rounded-2xl bg-muted animate-pulse border border-border" />
              ))}
            </div>
          ) : filteredCustomSkills.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center border border-dashed rounded-2xl border-border bg-card">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 shadow-2xs">
                <Brain className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-foreground">
                {searchQuery || selectedCategory !== "all" ? "No rules match your search" : "No Custom Rules Configured Yet"}
              </h3>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-md mx-auto mb-6">
                {searchQuery || selectedCategory !== "all"
                  ? "Try resetting your search query or platform filter."
                  : "Teach the AI your brand voice, project facts, words to avoid and how to talk to you. (Bidding, naming and structure are set in Playbooks.)"}
              </p>

              {/* Quick Starter Templates Grid */}
              {!searchQuery && selectedCategory === "all" && (
                <div className="w-full max-w-5xl mb-6">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-3 text-left">
                    Examples to start from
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
                        className="rounded-xl border border-border bg-card p-3.5 hover:border-blue-500/80 hover:shadow-xs transition-all group text-left flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 uppercase tracking-wider">
                              {CATEGORY_LABELS[rule.category] ?? rule.category}
                            </span>
                            <span className="text-muted-foreground group-hover:text-primary transition-colors">&rarr;</span>
                          </div>
                          <h4 className="text-xs font-bold text-foreground leading-snug group-hover:text-blue-600 transition-colors">
                            {rule.name}
                          </h4>
                          <p className="text-[11px] text-muted-foreground mt-1 line-clamp-2 leading-tight">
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
                Add rule
              </Button>
            </div>
          ) : (
            filteredCustomSkills.map((skill) => (
              <Card
                key={skill.id}
                className={cn(
                  "transition-all duration-200 border-border hover:border-primary/40",
                  !skill.isActive && "opacity-60 bg-muted/50"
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
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-300" />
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
                  <div className="rounded-lg bg-muted/50 p-3 border border-border font-mono text-xs text-foreground/85 leading-relaxed whitespace-pre-wrap">
                    {skill.content}
                  </div>
                  {(skill.warnings ?? []).map((w) => (
                    <p key={w} className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}
                    </p>
                  ))}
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
              <Brain className="w-5 h-5 text-blue-600 dark:text-blue-300" />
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
              <Pencil className="w-5 h-5 text-blue-600 dark:text-blue-300" />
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

import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Tag } from "lucide-react";
import { LandingAll, LandingFix, LandingOverview, LandingReport, LandingSetup, useLanding } from "@/components/landing-tags";
import { SectionTabs } from "@/components/section-tabs";

const PAGES = {
  "/landing-pages": { title: "Overview", text: "The result of the last check in plain words, and what to do.", C: LandingOverview },
  "/landing-pages/fix": { title: "Pages to fix", text: "The pages that need the Google Ads lead tag, by website, with the code to copy.", C: LandingFix },
  "/landing-pages/report": { title: "Report", text: "Per Google Ads account and MCC, and what was fixed since the check before.", C: LandingReport },
  "/landing-pages/all": { title: "All pages", text: "Every page that was checked, with its result and the reason.", C: LandingAll },
  "/landing-pages/setup": { title: "Setup", text: "Google Cloud access, the websites, and starting a new check.", C: LandingSetup },
} as const;

/** Sidebar → Landing pages: finds landing pages of live Google Ads ads that miss the lead tag. Read only. */
export default function LandingPagesPage() {
  const [loc] = useLocation();
  const key = (Object.keys(PAGES) as (keyof typeof PAGES)[]).filter((k) => loc === k || loc.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0] ?? "/landing-pages";
  const page = PAGES[key];
  const { data: me, isLoading } = useQuery<{ perms?: string[] }>({ queryKey: ["assistant-me"], queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(), staleTime: 300_000 });
  const allowed = (me?.perms ?? []).includes("landingTags.use");
  const ov = useLanding();
  const need = ov.data?.summary?.find((r) => r.g === "need")?.n;
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div>
        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground"><Tag className="h-3.5 w-3.5" /> Landing pages</p>
        <h1 className="text-2xl font-semibold">{page.title}</h1>
        <p className="text-sm text-muted-foreground">{page.text} Only reads your pages and Google Ads accounts; nothing is changed.</p>
      </div>
      <SectionTabs items={[
        { href: "/landing-pages", label: "Overview" },
        { href: "/landing-pages/fix", label: "Pages to fix", count: need !== undefined ? need.toLocaleString() : undefined },
        { href: "/landing-pages/report", label: "Report" },
        { href: "/landing-pages/all", label: "All pages" },
        { href: "/landing-pages/setup", label: "Setup" },
      ]} />
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : allowed ? <page.C /> : (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Your role does not include "Landing page tags". The owner or an admin can switch it on for you on the Team page.</p>
      )}
    </div>
  );
}

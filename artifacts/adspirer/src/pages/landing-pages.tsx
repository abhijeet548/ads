import { useQuery } from "@tanstack/react-query";
import { Tag } from "lucide-react";
import { LandingTags } from "@/components/landing-tags";

/** Tools → Landing page tags: which landing pages miss the Google Ads lead tag, and the code to fix them. */
export default function LandingPagesPage() {
  const { data: me, isLoading } = useQuery<{ perms?: string[] }>({ queryKey: ["assistant-me"], queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(), staleTime: 300_000 });
  const allowed = (me?.perms ?? []).includes("landingTags.use");
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Tag className="h-6 w-6" /> Landing page tags</h1>
        <p className="text-sm text-muted-foreground">Finds the landing pages that your live Google Ads ads use and that miss the Google Ads lead tag, so leads are counted. It only reads your pages and accounts; it never changes them.</p>
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : allowed ? <LandingTags /> : (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Your role does not include "Landing page tags". The owner or an admin can switch it on for you on the Team page.</p>
      )}
    </div>
  );
}

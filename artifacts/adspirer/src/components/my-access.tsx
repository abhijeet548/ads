import { useQuery } from "@tanstack/react-query";

/**
 * The signed-in person's Team access (from /api/assistant/me). Owners and "Everything" members get null = all.
 * Screens use it to show only the platforms the person may use; the server enforces the same rules.
 */
export interface MyAccess { platforms: string[]; accounts?: Record<string, string[]> }

const AD_PLATFORMS: [string, string][] = [["google_ads", "Google Ads"], ["meta_ads", "Meta"]];

export function useMyAccess() {
  const { data, isSuccess } = useQuery<{ access?: MyAccess | null }>({
    queryKey: ["assistant-me"],
    queryFn: async () => (await fetch("/api/assistant/me", { credentials: "include" })).json(),
    staleTime: 300_000,
  });
  const access = data?.access ?? null;
  const can = (platform: string) => !access || access.platforms.includes(platform);
  const names = AD_PLATFORMS.filter(([p]) => can(p)).map(([, n]) => n);
  return {
    loaded: isSuccess,
    access,
    can,
    /** "Google Ads / Meta", "Google Ads", … for sentences like "switch it on yourself in …". */
    platformsText: names.length ? names.join(" / ") : "your ad platform",
    /** Same, joined with "or". */
    platformsOr: names.length ? names.join(" or ") : "your ad platform",
  };
}

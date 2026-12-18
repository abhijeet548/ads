import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ShieldCheck } from "lucide-react";

/** What a team member may use (same shape as the server's AccessSpec). "all" = everything. */
export type AccessSpec = { platforms: string[]; accounts?: Record<string, string[]> };
export type AccessValue = AccessSpec | "all";

export const PLATFORM_NAMES: Record<string, string> = {
  google_ads: "Google Ads", meta_ads: "Meta Ads", linkedin_ads: "LinkedIn Ads", tiktok_ads: "TikTok Ads",
  microsoft_ads: "Microsoft Ads", amazon_ads: "Amazon Ads", chatgpt_ads: "ChatGPT Ads",
};
/** Platforms where the owner can also pick single ad accounts. */
const ACCOUNT_LEVEL = new Set(["google_ads", "meta_ads"]);

interface Acct { platform: string; id: string; name?: string; managerName?: string; isTest?: boolean }

export function accessText(a: AccessSpec | null | undefined): string {
  if (!a) return "Everything";
  if (!a.platforms.length) return "No ad platforms";
  return a.platforms.map((p) => {
    const n = a.accounts?.[p]?.length;
    return `${PLATFORM_NAMES[p] ?? p}${n ? ` · ${n} account${n > 1 ? "s" : ""}` : ""}`;
  }).join(", ");
}

export function AccessBadges({ access }: { access: AccessSpec | null | undefined }) {
  if (!access) return <Badge variant="secondary" className="gap-1"><ShieldCheck className="h-3 w-3" />Everything</Badge>;
  if (!access.platforms.length) return <Badge variant="outline" className="text-red-700 dark:text-red-300">No ad platforms</Badge>;
  return (
    <div className="flex flex-wrap gap-1">
      {access.platforms.map((p) => {
        const n = access.accounts?.[p]?.length;
        return <Badge key={p} variant="secondary" className="whitespace-nowrap">{PLATFORM_NAMES[p] ?? p}{n ? ` · ${n} acct` : " · all"}</Badge>;
      })}
    </div>
  );
}

/**
 * Pick platforms and (for Google / Meta) "all accounts" or only some accounts.
 * The owner sees every connected account of the workspace here.
 */
export function AccessPicker({ value, onChange, platforms }: { value: AccessValue; onChange: (v: AccessValue) => void; platforms: { id: string; name: string }[] }) {
  const { data } = useQuery<{ accounts: Acct[] }>({
    queryKey: ["chat-accounts"],
    queryFn: async () => { const r = await fetch("/api/assistant/accounts", { credentials: "include" }); return r.ok ? r.json() : { accounts: [] }; },
    staleTime: 300000,
  });
  const accounts = data?.accounts ?? [];
  const spec: AccessSpec = value === "all" ? { platforms: [], accounts: {} } : value;
  const everything = value === "all";
  const [q, setQ] = useState("");

  const toggle = (p: string, on: boolean) => {
    const platforms = on ? [...new Set([...spec.platforms, p])] : spec.platforms.filter((x) => x !== p);
    const acc = { ...(spec.accounts ?? {}) }; if (!on) delete acc[p];
    onChange({ platforms, accounts: acc });
  };
  const setAccounts = (p: string, ids: string[]) => onChange({ ...spec, accounts: { ...(spec.accounts ?? {}), [p]: ids } });

  return (
    <div className="space-y-3">
      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm">
        <Checkbox checked={everything} onCheckedChange={(c) => onChange(c ? "all" : { platforms: [], accounts: {} })} className="mt-0.5" />
        <span><b>Everything</b> <span className="text-muted-foreground">— all platforms and all ad accounts (also ones connected later)</span></span>
      </label>
      {!everything && (
        <div className="space-y-2">
          {platforms.map((p) => {
            const on = spec.platforms.includes(p.id);
            const picked = spec.accounts?.[p.id] ?? [];
            const list = accounts.filter((a) => a.platform === p.id);
            return (
              <div key={p.id} className="rounded-lg border p-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
                  <Checkbox checked={on} onCheckedChange={(c) => toggle(p.id, !!c)} />{p.name}
                  {list.length > 0 && <span className="text-xs font-normal text-muted-foreground">({list.length} account{list.length > 1 ? "s" : ""} connected)</span>}
                </label>
                {on && ACCOUNT_LEVEL.has(p.id) && (
                  <div className="mt-2 space-y-2 pl-7 text-sm">
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <label className="flex cursor-pointer items-center gap-2"><input type="radio" className="tap relative h-4 w-4 accent-[hsl(var(--primary))]" checked={!picked.length} onChange={() => setAccounts(p.id, [])} />All accounts</label>
                      <label className="flex cursor-pointer items-center gap-2"><input type="radio" className="tap relative h-4 w-4 accent-[hsl(var(--primary))]" checked={picked.length > 0} onChange={() => list[0] && setAccounts(p.id, picked.length ? picked : [list[0].id])} disabled={!list.length} />Only some accounts</label>
                    </div>
                    {picked.length > 0 && (
                      <AccountList list={list} picked={picked} q={q} setQ={setQ} onChange={(ids) => setAccounts(p.id, ids)} />
                    )}
                    {!list.length && <p className="text-xs text-muted-foreground">No accounts loaded for this platform yet (connect it under Setup → Ad accounts).</p>}
                  </div>
                )}
              </div>
            );
          })}
          {!spec.platforms.length && <p className="text-xs text-amber-700 dark:text-amber-300">Tick at least one platform, or choose Everything. With none, the person can sign in but cannot touch any ad account.</p>}
        </div>
      )}
    </div>
  );
}

function AccountList({ list, picked, q, setQ, onChange }: { list: Acct[]; picked: string[]; q: string; setQ: (s: string) => void; onChange: (ids: string[]) => void }) {
  const needle = q.trim().toLowerCase();
  const shown = useMemo(() => list.filter((a) => !needle || a.id.includes(needle.replace(/-/g, "")) || (a.name ?? "").toLowerCase().includes(needle) || (a.managerName ?? "").toLowerCase().includes(needle)), [list, needle]);
  const set = new Set(picked);
  return (
    <div className="space-y-1.5">
      {list.length > 8 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts by name or id" className="h-8" />}
      <div className="max-h-56 space-y-0.5 overflow-y-auto rounded-md border p-1.5">
        {shown.map((a) => (
          <label key={a.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1.5 hover:bg-muted">
            <Checkbox checked={set.has(a.id)} onCheckedChange={(c) => { const n = new Set(set); c ? n.add(a.id) : n.delete(a.id); if (n.size) onChange([...n]); }} />
            <span className="min-w-0 flex-1 truncate">{a.name ?? a.id}</span>
            <code className="shrink-0 text-[11px] text-muted-foreground">{a.id}</code>
            {a.isTest && <Badge variant="outline" className="text-[10px]">test</Badge>}
          </label>
        ))}
        {!shown.length && <p className="p-2 text-xs text-muted-foreground">No account matches.</p>}
      </div>
      <p className="text-xs text-muted-foreground">{picked.length} selected. At least one stays selected; pick "All accounts" to remove the limit.</p>
    </div>
  );
}

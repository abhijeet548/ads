import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { LifeBuoy } from "lucide-react";
import { AccountAppeals } from "@/components/account-appeals";

type Acc = { status: string; managerId?: string | null; managerName?: string | null };
const MCC_KEY = "account-status-mcc";
const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");

/** Tools → Appeal helper: which suspended Google Ads accounts to appeal first, and a ready appeal for each. */
export default function AppealsPage() {
  const { data, isLoading } = useQuery<{ accounts?: Acc[]; checkedAt?: string | null }>({
    queryKey: ["account-status"], queryFn: () => fetch("/api/agentic/account-status", { credentials: "include" }).then((r) => r.json()), refetchInterval: 10 * 60_000,
  });
  const [mcc, setMccRaw] = useState<string>(() => { try { return localStorage.getItem(MCC_KEY) || "all"; } catch { return "all"; } });
  const setMcc = (v: string) => { setMccRaw(v); try { localStorage.setItem(MCC_KEY, v); } catch { /* private mode */ } };
  const mccs = useMemo(() => {
    const m = new Map<string, { id: string; name: string; suspended: number }>();
    for (const a of data?.accounts ?? []) {
      if (!a.managerId || a.status === "REMOVED") continue;
      const x = m.get(a.managerId) ?? { id: a.managerId, name: a.managerName || fmtId(a.managerId), suspended: 0 };
      if (a.status === "SUSPENDED") x.suspended++;
      m.set(a.managerId, x);
    }
    return [...m.values()].sort((a, b) => b.suspended - a.suspended);
  }, [data]);
  const sel = mcc === "all" || mccs.some((m) => m.id === mcc) ? mcc : "all";
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-semibold"><LifeBuoy className="h-6 w-6" /> Appeal helper</h1>
          <p className="text-sm text-muted-foreground">Suspended Google Ads accounts, the ones worth appealing first, and a ready appeal for each (proof, what to fix, the text to send). You send the appeal yourself in Google Ads.</p>
        </div>
        {mccs.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">MCC</span>
            <select className="h-8 rounded-md border bg-background px-2 text-sm" value={sel} onChange={(e) => setMcc(e.target.value)}>
              <option value="all">All MCCs ({mccs.length})</option>
              {mccs.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.suspended} suspended)</option>)}
            </select>
          </label>
        )}
      </div>
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !data?.checkedAt ? (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Accounts are not checked yet. Connect Google Ads on the Ad accounts page; the first check runs by itself.</p>
      ) : <AccountAppeals mcc={sel} />}
    </div>
  );
}

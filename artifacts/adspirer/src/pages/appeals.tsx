import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { LifeBuoy } from "lucide-react";
import { AccountAppeals, AppealsReport } from "@/components/account-appeals";
import { SectionTabs } from "@/components/section-tabs";

type Acc = { status: string; managerId?: string | null; managerName?: string | null };
const MCC_KEY = "account-status-mcc";
const fmtId = (id: string) => id.replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");

const PAGES = {
  "/appeals": { title: "To appeal", text: "Suspended Google Ads accounts with no appeal yet, the most important first. Prepare the appeal here; you send it in Google Ads." },
  "/appeals/progress": { title: "In progress", text: "Appeals being prepared, ready to send, sent and waiting for Google, or rejected (prepare again)." },
  "/appeals/report": { title: "Report", text: "How many appeals were prepared, sent, won and rejected, per MCC, and every earlier appeal. Download as CSV." },
} as const;

/** Sidebar → Appeals: suspended Google Ads accounts, which to appeal first, and a ready appeal for each. */
export default function AppealsPage() {
  const [loc] = useLocation();
  const key = (Object.keys(PAGES) as (keyof typeof PAGES)[]).filter((k) => loc === k || loc.startsWith(`${k}/`)).sort((a, b) => b.length - a.length)[0] ?? "/appeals";
  const page = PAGES[key];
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
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground"><LifeBuoy className="h-3.5 w-3.5" /> Appeals</p>
          <h1 className="text-2xl font-semibold">{page.title}</h1>
          <p className="text-sm text-muted-foreground">{page.text}</p>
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
      <SectionTabs items={[
        { href: "/appeals", label: "To appeal" },
        { href: "/appeals/progress", label: "In progress" },
        { href: "/appeals/report", label: "Report" },
      ]} />
      {isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : !data?.checkedAt ? (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">Accounts are not checked yet. Connect Google Ads on the Ad accounts page; the first check runs by itself.</p>
      ) : key === "/appeals/report" ? <AppealsReport mcc={sel} /> : <AccountAppeals key={key} mcc={sel} view={key === "/appeals" ? "todo" : "progress"} />}
    </div>
  );
}

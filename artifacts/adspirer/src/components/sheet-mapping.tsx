import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { AlertTriangle, CheckCircle2, Columns3 } from "lucide-react";

/**
 * Column mapping for an uploaded sheet: every column shows the field the system guessed; change any of them by hand
 * ("Ignore" drops the column), then "Apply mapping" checks the sheet again with it.
 */
export interface SheetField { key: string; label: string }
export interface SheetRowView { row: number; ok: boolean; errors: string[]; summary: string }

const REQUIRED_HINT = ["campaignType", "adAccountId", "businessName", "product", "landingPageUrl", "dailyBudget", "locations"];

export function MappingEditor({ headers, mapping, fields, onApply, busy }: {
  headers: string[]; mapping: string[]; fields: SheetField[]; onApply: (m: string[]) => void; busy?: boolean;
}) {
  const [draft, setDraft] = useState<string[]>(mapping);
  const [open, setOpen] = useState(false);
  useEffect(() => setDraft(mapping), [mapping.join("\u0001")]);
  if (!headers.length) return null;
  const ignored = draft.filter((m) => !m).length;
  const used = new Set(draft.filter(Boolean));
  const missing = REQUIRED_HINT.filter((k) => !used.has(k));
  const changed = draft.join("\u0001") !== mapping.join("\u0001");
  const label = (k: string) => fields.find((f) => f.key === k)?.label ?? k;
  return (
    <div className="rounded-md border">
      <button className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm" onClick={() => setOpen((o) => !o)}>
        <Columns3 className="h-4 w-4" />
        <b>Column mapping</b>
        <span className="text-muted-foreground">{headers.length} columns{ignored ? ` · ${ignored} ignored` : ""}</span>
        {missing.length > 0 && <span className="text-amber-700 dark:text-amber-400">· not mapped: {missing.map(label).join(", ")}</span>}
        <span className="ml-auto text-xs text-blue-600 dark:text-blue-400">{open ? "Hide" : "Check / change"}</span>
      </button>
      {open && (
        <div className="space-y-2 border-t p-3">
          <p className="text-xs text-muted-foreground">Each column of your sheet → the field it fills. Fix anything the system guessed wrong, or choose “Ignore”. Several columns can fill a list field (e.g. City 1, City 2 → Locations).</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {headers.map((h, i) => (
              <label key={i} className="flex min-w-0 items-center gap-2 text-sm">
                <span className="w-2/5 truncate font-medium" title={h}>{h || `(column ${i + 1})`}</span>
                <select className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={draft[i] ?? ""}
                  onChange={(e) => setDraft((d) => { const n = [...d]; n[i] = e.target.value; return n; })}>
                  <option value="">Ignore this column</option>
                  {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            {changed && <Button size="sm" variant="ghost" onClick={() => setDraft(mapping)}>Undo</Button>}
            <Button size="sm" onClick={() => onApply(draft)} disabled={!changed || busy}>Apply mapping and check again</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SheetRows({ rows, max = 500 }: { rows: SheetRowView[]; max?: number }) {
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 bg-card text-left text-muted-foreground"><tr><th className="py-1 pr-2">Row</th><th className="py-1 pr-2"></th><th className="py-1">What</th></tr></thead>
      <tbody>
        {rows.slice(0, max).map((r) => (
          <tr key={r.row} className="border-t align-top">
            <td className="py-1.5 pr-2 tabular-nums">{r.row}</td>
            <td className="py-1.5 pr-2">{r.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-300" /> : <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-300" />}</td>
            <td className="py-1.5">
              <div className="break-words">{r.summary}</div>
              {r.errors.map((e, i) => <div key={i} className="text-red-600 dark:text-red-400">{e}</div>)}
            </td>
          </tr>
        ))}
        {rows.length > max && <tr><td colSpan={3} className="py-2 text-center text-muted-foreground">… {rows.length - max} more rows</td></tr>}
      </tbody>
    </table>
  );
}

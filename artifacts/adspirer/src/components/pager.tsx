import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * One pagination for the whole panel: slice a list into pages and show "1–25 of 140  ‹ Page 2 of 6 ›".
 * The page goes back to 1 when `resetKey` changes (new filter or search), and never points past the end.
 */
export function usePaged<T>(items: T[], pageSize = 25, resetKey: unknown = "") {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => setPage(1), [resetKey, pageSize]);
  useEffect(() => { if (page > pages) setPage(pages); }, [page, pages]);
  const shown = useMemo(() => items.slice((page - 1) * pageSize, page * pageSize), [items, page, pageSize]);
  return { shown, page, pages, setPage, total: items.length, pageSize };
}

export function Pager({ page, pages, setPage, total, pageSize, label = "items", className = "" }: {
  page: number; pages: number; setPage: (p: number) => void; total: number; pageSize: number; label?: string; className?: string;
}) {
  if (total <= pageSize) return null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const go = (p: number) => { setPage(p); window.scrollTo?.({ top: 0, behavior: "smooth" }); };
  return (
    <nav aria-label="Pages" className={`flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-muted-foreground ${className}`}>
      <span>{from}–{to} of {total} {label}</span>
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={page <= 1} onClick={() => go(page - 1)} aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="min-w-[88px] text-center">Page {page} of {pages}</span>
        <Button size="sm" variant="outline" className="h-8 w-8 p-0" disabled={page >= pages} onClick={() => go(page + 1)} aria-label="Next page"><ChevronRight className="h-4 w-4" /></Button>
      </div>
    </nav>
  );
}

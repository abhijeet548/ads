import { Link, useLocation } from "wouter";
import { cn } from "@/lib/utils";

/** The pages of one sidebar section as tabs at the top (same links as the sidebar). */
export function SectionTabs({ items }: { items: { href: string; label: string; count?: number | string }[] }) {
  const [loc] = useLocation();
  const best = items.map((i) => i.href).filter((h) => loc === h || loc.startsWith(`${h}/`)).sort((a, b) => b.length - a.length)[0];
  return (
    <nav aria-label="Pages in this section" className="flex flex-wrap gap-1 border-b">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={i.href === best ? "page" : undefined}
          className={cn("-mb-px rounded-t-md border-b-2 px-3 py-2 text-sm", i.href === best ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {i.label}{i.count !== undefined && <span className="ml-1 rounded-full bg-muted px-1.5 text-xs">{i.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

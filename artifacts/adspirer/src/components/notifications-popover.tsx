import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Bell,
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  X,
  Sparkles,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface Announcement {
  id: string;
  title: string;
  message: string;
  type: string;
  href?: string;
  createdAt?: string;
}

function ago(iso?: string) {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

const TYPE_ICONS: Record<string, any> = {
  info: Info,
  warning: AlertTriangle,
  success: CheckCircle2,
  error: XCircle,
};

const TYPE_STYLES: Record<string, string> = {
  info: "text-blue-600 bg-blue-50 dark:bg-blue-950/40 border-blue-200/80 dark:border-blue-900/50 dark:text-blue-300",
  warning: "text-amber-600 bg-amber-50 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-900/50 dark:text-amber-300",
  success: "text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200/80 dark:border-emerald-900/50 dark:text-emerald-300",
  error: "text-rose-600 bg-rose-50 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-900/50 dark:text-rose-300",
};

export function NotificationsPopover({
  announcements = [],
  onDismiss,
  usedCalls,
  limitCalls,
}: {
  announcements: Announcement[];
  onDismiss: (id: string) => void;
  usedCalls?: number;
  limitCalls?: number;
}) {
  const [open, setOpen] = useState(false);
  const unreadCount = announcements.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="relative w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors shadow-2xs"
          title={unreadCount ? `${unreadCount} notification${unreadCount > 1 ? "s" : ""}` : "Notifications"}
          aria-label="Notifications"
        >
          <Bell className="w-4 h-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold leading-[18px] text-center ring-2 ring-card">{unreadCount > 9 ? "9+" : unreadCount}</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-80 sm:w-96 p-0 rounded-2xl shadow-xl border-border overflow-hidden"
      >
        <div className="p-3.5 border-b border-border flex items-center justify-between bg-muted/50">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-xs text-foreground">Notifications</span>
            {unreadCount > 0 && (
              <Badge className="text-[10px] bg-primary/10 text-primary border-0 px-1.5 py-0">
                {unreadCount} new
              </Badge>
            )}
          </div>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-border text-xs">
          {announcements.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground space-y-1.5">
              <CheckCircle2 className="w-6 h-6 mx-auto text-emerald-500/80 mb-2" />
              <p className="font-medium text-foreground text-xs">All caught up!</p>
              <p className="text-[11px]">Nothing needs you right now. Campaigns to review, failed builds and connection problems show up here.</p>
            </div>
          ) : (
            announcements.map((ann) => {
              const IconComponent = TYPE_ICONS[ann.type] ?? Info;
              const style = TYPE_STYLES[ann.type] ?? TYPE_STYLES.info;

              return (
                <div key={ann.id} className={cn("p-3.5 flex items-start gap-3 hover:bg-muted transition-colors", ann.href && "cursor-pointer")}
                  role={ann.href ? "link" : undefined} tabIndex={ann.href ? 0 : undefined}
                  onClick={() => { if (ann.href) { setOpen(false); window.history.pushState(null, "", ann.href); window.dispatchEvent(new PopStateEvent("popstate")); } }}
                  onKeyDown={(e) => { if (ann.href && e.key === "Enter") (e.currentTarget as HTMLElement).click(); }}>
                  <div className={cn("w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border", style)}>
                    <IconComponent className="w-3.5 h-3.5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-foreground text-xs">{ann.title}</p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{ann.message}</p>
                    {ann.createdAt && <p className="text-[10px] text-muted-foreground/80 mt-1">{ago(ann.createdAt)}</p>}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); onDismiss(ann.id); }}
                    className="text-muted-foreground hover:text-foreground p-1 rounded-md"
                    title="Dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="p-2.5 border-t border-border bg-muted/50 text-center">
          <a
            href="/factory"
            onClick={(e) => { e.preventDefault(); setOpen(false); window.history.pushState(null, "", "/factory"); window.dispatchEvent(new PopStateEvent("popstate")); }}
            className="text-[11px] font-semibold text-primary hover:underline"
          >
            Open Campaigns &rarr;
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}


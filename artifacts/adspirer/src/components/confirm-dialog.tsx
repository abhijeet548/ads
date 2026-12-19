import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Eye, EyeOff, Loader2, ShieldCheck, Trash2, AlertTriangle } from "lucide-react";

/**
 * Confirmation popup. tone "danger" = red, for deletes. With requirePassword, the admin's password must be typed
 * (checked on the server; a wrong one keeps the popup open and shows the error).
 */
export function ConfirmDialog({
  open, onOpenChange, title, description, details, confirmLabel = "Confirm", tone = "danger",
  requirePassword, passwordLabel = "Admin password", onConfirm,
}: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; details?: ReactNode;
  confirmLabel?: string; tone?: "danger" | "default"; requirePassword?: boolean; passwordLabel?: string;
  onConfirm: (password: string) => Promise<unknown>;
}) {
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setPw(""); setErr(""); setShow(false); setBusy(false); setTimeout(() => input.current?.focus(), 50); } }, [open]);

  const go = async () => {
    if (busy || (requirePassword && !pw)) return;
    setBusy(true); setErr("");
    try { await onConfirm(pw); onOpenChange(false); }
    catch (e) { setErr((e as Error).message); setPw(""); input.current?.focus(); }
    finally { setBusy(false); }
  };
  const danger = tone === "danger";

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="max-w-[calc(100vw-2rem)] overflow-x-hidden overflow-y-auto rounded-2xl p-0 sm:max-w-md sm:rounded-2xl">
        <div className={`h-1.5 w-full rounded-t-2xl ${danger ? "bg-gradient-to-r from-red-500 via-rose-500 to-orange-400" : "bg-gradient-to-r from-blue-500 to-indigo-500"}`} />
        <div className="space-y-4 px-4 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-4 sm:h-12 sm:w-12 sm:ring-8 ${danger ? "bg-red-100 text-red-600 ring-red-50 dark:bg-red-950/60 dark:text-red-400 dark:ring-red-950/30" : "bg-blue-100 text-blue-600 ring-blue-50 dark:bg-blue-950/60 dark:ring-blue-950/30 dark:text-blue-300"}`}>
              {danger ? <Trash2 className="h-5 w-5" /> : <ShieldCheck className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1 pt-0.5">
              <DialogTitle className="text-lg font-semibold leading-tight">{title}</DialogTitle>
              {description && <DialogDescription className="mt-1.5 text-sm text-muted-foreground">{description}</DialogDescription>}
            </div>
          </div>

          {details && <div className="max-h-[40dvh] min-w-0 overflow-y-auto rounded-lg border bg-muted/40 px-3 py-2.5 text-sm">{details}</div>}

          {requirePassword && (
            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-sm font-medium" htmlFor="confirm-pw"><ShieldCheck className="h-4 w-4 text-muted-foreground" />{passwordLabel}</label>
              <div className={`flex items-center rounded-lg border bg-background focus-within:ring-2 ${err ? "border-red-400 focus-within:ring-red-200 dark:focus-within:ring-red-900" : "focus-within:ring-blue-200 dark:focus-within:ring-blue-900"}`}>
                <input id="confirm-pw" ref={input} type={show ? "text" : "password"} autoComplete="current-password" value={pw}
                  onChange={(e) => { setPw(e.target.value); setErr(""); }} onKeyDown={(e) => { if (e.key === "Enter") go(); }}
                  className="h-10 min-w-0 flex-1 rounded-lg bg-transparent px-3 text-sm outline-none" placeholder="Type the admin password" />
                <button type="button" tabIndex={-1} className="px-3 text-muted-foreground hover:text-foreground" onClick={() => setShow((s) => !s)} title={show ? "Hide" : "Show"}>
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {err && <div className="flex items-center gap-1.5 text-sm text-red-600 dark:text-red-400"><AlertTriangle className="h-4 w-4 shrink-0" />{err}</div>}
            </div>
          )}
          {!requirePassword && err && <div className="flex items-center gap-1.5 text-sm text-red-600 dark:text-red-400"><AlertTriangle className="h-4 w-4 shrink-0" />{err}</div>}

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={go} disabled={busy || (requirePassword && !pw)}
              className={danger ? "border-red-600 bg-red-600 text-white hover:bg-red-700" : undefined}>
              {busy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : danger ? <Trash2 className="mr-1 h-4 w-4" /> : null}
              {busy ? "Checking…" : confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

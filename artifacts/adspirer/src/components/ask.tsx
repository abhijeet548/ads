import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Pencil } from "lucide-react";

/**
 * One popup style for the whole panel, used instead of the browser's plain confirm()/prompt() boxes.
 *   if (await askConfirm({ title: "Remove …?" })) …
 *   const name = await askText({ title: "Rename chat", value: old });
 */
type ConfirmReq = { kind: "confirm"; title: string; description?: ReactNode; details?: ReactNode; confirmLabel?: string; tone?: "danger" | "default"; resolve: (v: any) => void };
type TextReq = { kind: "text"; title: string; description?: ReactNode; value?: string; placeholder?: string; confirmLabel?: string; secret?: boolean; resolve: (v: any) => void };
type Req = ConfirmReq | TextReq;

let push: ((r: Req) => void) | null = null;

export function askConfirm(o: Omit<ConfirmReq, "kind" | "resolve">): Promise<boolean> {
  return new Promise((resolve) => (push ? push({ kind: "confirm", ...o, resolve }) : resolve(window.confirm(o.title))));
}
export function askText(o: Omit<TextReq, "kind" | "resolve">): Promise<string | null> {
  return new Promise((resolve) => (push ? push({ kind: "text", ...o, resolve }) : resolve(window.prompt(o.title, o.value ?? ""))));
}

export function AskHost() {
  const [req, setReq] = useState<Req | null>(null);
  const done = useRef(false);
  useEffect(() => { push = (r) => { done.current = false; setReq(r); }; return () => { push = null; }; }, []);
  const close = (v: unknown) => { if (!req || done.current) return; done.current = true; req.resolve(v); setReq(null); };

  if (!req) return null;
  if (req.kind === "confirm") {
    return (
      <ConfirmDialog open onOpenChange={(o) => { if (!o) close(false); }} title={req.title} description={req.description} details={req.details}
        confirmLabel={req.confirmLabel ?? "OK"} tone={req.tone ?? "default"} onConfirm={async () => { close(true); }} />
    );
  }
  return <TextAsk req={req} onDone={close} />;
}

function TextAsk({ req, onDone }: { req: TextReq; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(req.value ?? "");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setTimeout(() => { input.current?.focus(); input.current?.select(); }, 50); }, []);
  const ok = () => { if (v.trim()) onDone(v.trim()); };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onDone(null); }}>
      <DialogContent className="overflow-x-hidden overflow-y-auto p-0 sm:max-w-md">
        <div className="h-1.5 w-full rounded-t-2xl bg-gradient-to-r from-blue-500 to-indigo-500" />
        <div className="space-y-4 px-4 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5">
          <div className="flex items-start gap-3 sm:gap-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-4 sm:h-12 sm:w-12 sm:ring-8 bg-blue-100 text-blue-600 ring-8 ring-blue-50 dark:bg-blue-950/60 dark:ring-blue-950/30 dark:text-blue-300"><Pencil className="h-5 w-5" /></div>
            <div className="min-w-0 flex-1 pt-0.5">
              <DialogTitle className="text-lg font-semibold leading-tight">{req.title}</DialogTitle>
              {req.description && <DialogDescription className="mt-1.5 text-sm text-muted-foreground">{req.description}</DialogDescription>}
            </div>
          </div>
          <input ref={input} type={req.secret ? "password" : "text"} value={v} placeholder={req.placeholder} autoComplete="off"
            onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") ok(); }}
            className="h-10 w-full rounded-lg border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-blue-200 dark:focus:ring-blue-900" />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => onDone(null)}>Cancel</Button>
            <Button onClick={ok} disabled={!v.trim()}>{req.confirmLabel ?? "Save"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

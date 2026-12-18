export interface PlainError { plain: string; action?: string; technical: string }

/** Shows an error in plain English, with the raw platform text folded away under "Technical details". */
export function FriendlyError({ text, plain, compact = false }: { text: string; plain?: PlainError | null; compact?: boolean }) {
  if (!plain) return <span className="break-words">{text}</span>;
  if (compact) return <span className="break-words">{plain.plain}</span>;
  return (
    <span className="block space-y-1">
      <span className="block break-words">{plain.plain}</span>
      {plain.action && <span className="block break-words"><b>What to do:</b> {plain.action}</span>}
      <details className="text-[11px] opacity-80">
        <summary className="cursor-pointer select-none">Technical details</summary>
        <span className="mt-1 block whitespace-pre-wrap break-all font-mono">{plain.technical}</span>
      </details>
    </span>
  );
}

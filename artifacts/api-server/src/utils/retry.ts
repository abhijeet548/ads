import { explainError } from "./plainError.js";
export interface RetryOptions {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  retryOn?: (err: Error) => boolean;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const { maxAttempts = 3, initialDelayMs = 500, maxDelayMs = 5000, retryOn } = opts;

  const isRetryable = retryOn ?? ((err: Error) => {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("rate limit") ||
      msg.includes("429") ||
      msg.includes("503") ||
      msg.includes("timeout") ||
      msg.includes("network") ||
      msg.includes("econnreset") ||
      msg.includes("enotfound")
    );
  });

  let lastErr: Error = new Error("Unknown error");
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === maxAttempts || !isRetryable(lastErr)) {
        throw lastErr;
      }
      const delay = Math.min(initialDelayMs * Math.pow(2, attempt - 1), maxDelayMs);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastErr;
}

/**
 * Retry rule for WRITES (create/update): retry only when the platform clearly refused the request before doing
 * anything (rate limit / quota). Never after a timeout, dropped connection or 5xx: the object may already exist and a
 * blind retry creates a duplicate campaign/ad set/ad. Those cases fail loudly; the engine's ledger + healer decide
 * (rules C6/O6). Meta rate-limit codes: 4, 17, 32, 613, 80000-80014.
 */
export function isRejectedBeforeWrite(err: Error): boolean {
  const m = err.message.toLowerCase();
  return (
    /\b429\b/.test(m) ||
    m.includes("rate limit") ||
    m.includes("request limit") ||
    m.includes("too many calls") ||
    m.includes("resource_exhausted") ||
    /\(#(4|17|32|613|800\d\d)\)/.test(m)
  );
}

/** Google Ads uses POST for some reads (search, suggest, generate*); everything else non-GET is a write. */
export function isGoogleAdsRead(method: string, path: string): boolean {
  return method === "GET" || /:(search|searchStream|suggest|generate[A-Za-z]*)$/.test(path.split("?")[0]);
}

export function mcpError(message: string, hint?: string): { content: Array<{ type: "text"; text: string }>; isError: true } {
  const parts = [message];
  if (hint) parts.push(`\nHint: ${hint}`);
  return {
    content: [{ type: "text" as const, text: parts.join("") }],
    isError: true,
  };
}

export function mcpSuccess(data: unknown, summary?: string): { content: Array<{ type: "text"; text: string }> } {
  const text = summary ? `${summary}\n\n${JSON.stringify(data, null, 2)}` : JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text" as const, text }],
  };
}

export function formatApiError(platform: string, err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // Plain English first (people read this in chat and in the Factory); the raw text stays for support.
  const e = explainError(msg) ?? { plain: "The ad platform returned an error.", action: "Retry once; if it fails again, share the technical details with support.", technical: msg };
  return `${platform}: ${e.plain}${e.action ? `\nWhat to do: ${e.action}` : ""}\n\nTechnical details: ${msg}`;
}

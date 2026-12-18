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
  // Match real HTTP statuses / platform codes only: a bare substring test made Meta's subcode 4834011 read as "401".
  const status = (code: number) => new RegExp(`(error|status)\\s*\\(?${code}\\)?(?!\\d)`, "i").test(msg);

  if (status(401) || /\bUnauthorized\b|invalid_token|invalid_grant|\(#190\)/i.test(msg)) {
    return `${platform} API authentication failed. The OAuth token may have expired. Please reconnect your ${platform} account in the Digital Rubix dashboard.\n\nRaw error: ${msg}`;
  }
  if (/subcode 1404078|temporarily blocked|\(#368\)/i.test(msg)) {
    return `${platform}: the platform has temporarily blocked the connected profile from this action (account restricted). This is not a setup or code problem — it usually lifts on its own within hours to a few days. Check Meta Business Support Home → Account quality for the profile that connected ${platform}, then try again.\n\nRaw error: ${msg}`;
  }
  if (/DEVELOPER_TOKEN_NOT_APPROVED/.test(msg)) {
    return `${platform} API: Developer token not approved for this account type. The Digital Rubix developer token is currently at Basic access level, which only supports test accounts. To run campaigns on live accounts, the token needs Standard access (applied for via Google Ads API Center).\n\nRaw error: ${msg}`;
  }
  if (status(403) || /\bForbidden\b|PERMISSION_DENIED|\(#200\)|\(#10\)/.test(msg)) {
    return `${platform} API access denied (403). This can mean: (1) the account lacks permissions for this operation, (2) the developer token access level is insufficient, or (3) the OAuth scope is missing.\n\nRaw error: ${msg}`;
  }
  if (status(429) || /rate limit|RESOURCE_EXHAUSTED|\(#(4|17|80004)\)/i.test(msg)) {
    return `${platform} API rate limit exceeded. Wait a few seconds and try again.\n\nRaw error: ${msg}`;
  }
  if (status(404) || /\bnot found\b/i.test(msg)) {
    return `${platform} API: Resource not found. Check that the IDs you provided are correct.\n\nRaw error: ${msg}`;
  }
  if (status(400) || /Bad Request|\(#100\)/.test(msg)) {
    const google = platform.startsWith("Google");
    const googleHint = google && /bidding|BIDDING|bid_strategy|biddingStrategy|CONVERSION|TARGET_C/.test(msg)
      ? "\n\nThis looks like a bidding strategy issue: try MANUAL_CPC or MAXIMIZE_CLICKS, which work on accounts without conversion tracking history."
      : google && /CANNOT_OPERATE_ON_SERVING_ACCOUNT|ACCOUNT_PAUSED/.test(msg)
      ? "\n\nThe account is suspended or paused: campaigns cannot be enabled, but can still be created PAUSED."
      : "";
    return `${platform} API error (400): ${msg}${googleHint}`;
  }
  if (status(503) || /Service Unavailable|temporarily unavailable/i.test(msg)) {
    return `${platform} API is temporarily unavailable. Try again in a moment.\n\nRaw error: ${msg}`;
  }
  return `${platform} API error: ${msg}`;
}

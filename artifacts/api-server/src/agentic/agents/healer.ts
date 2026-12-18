import { technicalPart } from "../../utils/plainError.js";
import type { Entities } from "../types.js";

/**
 * Self-healing (trainer rule O6). Only the fixes listed here are ever applied automatically.
 * A fix is applied only when it cannot create duplicates: it changes the spec for steps that
 * have NOT run yet (the builder's done-ledger skips completed ones).
 */

export type HealResult =
  | { kind: "retry_spec"; spec: unknown; note: string }     // patched spec, rebuild resumes
  | { kind: "recompose"; notes: string }                     // nothing created yet: rewrite copy
  | { kind: "needs_input"; message: string }                 // a human must act (reconnect, assets)
  | { kind: "none" };

const DONE = "__done";

function nothingCreated(entities: Entities) {
  return ((entities[DONE] as string[] | undefined) ?? []).length === 0;
}

export function diagnose(errorText: string, spec: unknown, entities: Entities, healsSoFar: string[]): HealResult {
  // Decide on the platform's raw text, not the plain-English explanation (its tips mention "reconnect", "policy"…).
  const t = technicalPart(errorText).toLowerCase();
  const s = structuredClone(spec) as Record<string, any>;

  // Expired / revoked platform login
  if (/invalid_grant|oauthexception|token (has )?expired|unauthenticated|401|reconnect/.test(t)) {
    return { kind: "needs_input", message: "The ad account login expired. Reconnect it in Connected Accounts, then retry this run." };
  }
  // Conversion-based bidding rejected on an account without conversion history
  if (!healsSoFar.includes("bidding") && /(conversion|target_cpa|maximize_conversions|bidding strategy)/.test(t) && s.biddingStrategy && s.biddingStrategy !== "MAXIMIZE_CLICKS") {
    s.biddingStrategy = "MAXIMIZE_CLICKS";
    delete s.targetCpaMicros;
    return { kind: "retry_spec", spec: s, note: "bidding: platform rejected conversion bidding; switched to Maximize Clicks (rule B6)" };
  }
  // Retired / invalid Meta interests
  if (!healsSoFar.includes("interests") && /(interest|targeting option|flexible_spec|invalid targeting)/.test(t) && Array.isArray(s.adSets)) {
    for (const a of s.adSets) if (a?.targeting) delete a.targeting.interests;
    return { kind: "retry_spec", spec: s, note: "interests: Meta rejected interest IDs; removed them and rely on Advantage+ audience (rule M5)" };
  }
  // Text rejected by the platform (length / policy) before anything was created
  if (/(too_long|too long|exceeds|character limit|policy|prohibited|disapproved|editorial)/.test(t)) {
    if (nothingCreated(entities) && !healsSoFar.includes("recompose")) {
      return { kind: "recompose", notes: `The ad platform rejected the copy: ${errorText.slice(0, 400)}. Rewrite to comply.` };
    }
    return { kind: "none" };
  }
  // Missing creative assets
  if (/(image|logo|asset).*(missing|required|not found|download)/.test(t)) {
    return { kind: "needs_input", message: `Creative assets are missing or unreachable: ${errorText.slice(0, 200)}. Add working image/logo URLs to the brief.` };
  }
  return { kind: "none" };
}

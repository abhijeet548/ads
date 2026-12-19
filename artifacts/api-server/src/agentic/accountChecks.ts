import { pool } from "@workspace/db";
import { callTool } from "./toolBridge.js";
import { campaignIdOf, takeSnapshot, type Snapshot } from "./sync.js";
import { missingBriefFields } from "./agents/validator.js";
import type { Brief, Entities, PlaybookDefinition } from "./types.js";

/**
 * Deterministic account checks around a run (no LLM, read-only tools only):
 *  - prepareAccount: account reachable + usable (P1/P8), currency taken from the account, existing assets reused (P10)
 *  - trackingHealth: conversion data for bidding (B1/B2/B5) and tracking-dependent campaign types
 *  - verifyBuild: what was actually created vs the spec (G14)
 *  - runPreflight: go-live checklist; any "fail" blocks approval
 */

const ctxOf = (userId: string) => ({ userId, allowGoLive: false });
export const MONTH_FACTOR = 30.4;

export interface AccountFacts {
  platform: string; accountId: string; name?: string; currency?: string; status?: string | number;
  timezone?: string; isManager?: boolean; usable: boolean; notes: string[];
}

export type CheckResult = "pass" | "warn" | "fail" | "unknown";
export interface CheckItem { id: string; label: string; result: CheckResult; detail: string }
export interface Preflight { checkedAt: string; ok: boolean; items: CheckItem[]; monthlySpend: number; currency: string }

// Meta account_status: 1 active, 2 disabled, 3 unsettled, 7 pending risk review, 8 pending settlement,
// 9 in grace period, 100 pending closure, 101 closed. P8: unpaid/zero-balance accounts may still be built on.
const META_BLOCKED = new Set([2, 100, 101]);

export async function getAccountFacts(userId: string, platform: string, adAccountId: string): Promise<AccountFacts> {
  const ctx = ctxOf(userId);
  if (platform === "google_ads") {
    const r = await callTool(ctx, "google_get_account_info", { customerId: adAccountId });
    if (!r.ok || !r.json) {
      return { platform, accountId: adAccountId, usable: false, notes: [`Google account ${adAccountId} is not reachable with the connected login: ${r.text.slice(0, 200)}`] };
    }
    const a = r.json as { id?: string; name?: string; currency?: string; timezone?: string; status?: string; is_manager?: boolean };
    const notes: string[] = [];
    if (a.is_manager) notes.push(`${adAccountId} is a manager (MCC) account; campaigns must be built in a client account under it`);
    if (a.status && a.status !== "ENABLED") notes.push(`Google account status is ${a.status}`);
    return {
      platform, accountId: adAccountId, name: a.name, currency: a.currency, status: a.status, timezone: a.timezone,
      isManager: !!a.is_manager, usable: !a.is_manager && (!a.status || a.status === "ENABLED"), notes,
    };
  }
  const r = await callTool(ctx, "meta_get_account_info", { accountId: adAccountId });
  if (!r.ok || !r.json) {
    return { platform, accountId: adAccountId, usable: false, notes: [`Meta ad account ${adAccountId} is not reachable with the connected login: ${r.text.slice(0, 200)}`] };
  }
  const a = r.json as { name?: string; currency?: string; timezone?: string; account_status?: number };
  const st = Number(a.account_status);
  const notes: string[] = [];
  if (META_BLOCKED.has(st)) notes.push(`Meta ad account status ${st} (disabled or closed)`);
  else if (st !== 1) notes.push(`Meta ad account status ${st} (unpaid or under review; building is allowed, delivery needs it fixed)`);
  return { platform, accountId: adAccountId, name: a.name, currency: a.currency, status: st, timezone: a.timezone, usable: !META_BLOCKED.has(st), notes };
}

// ─── Asset reuse (P10) ─────────────────────────────────────────────────────────

const ASSET_FIELDS = ["imageUrls", "squareImageUrls", "logoUrl"] as const;
export const isAssetField = (f: string) => (ASSET_FIELDS as readonly string[]).includes(f);

function tokens(s: string | undefined): string[] {
  return (s ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
}

/**
 * Fill missing image fields from images already in the ad account, but only images whose name matches this
 * project (product name) — accounts often hold several projects, so an unmatched image is never reused.
 * Logos need "logo" plus the business name in the asset name.
 */
export async function reuseExistingAssets(userId: string, platform: string, brief: Brief, required: string[]): Promise<{ brief: Brief; reused: string[] }> {
  const missing = missingBriefFields(brief, required as (keyof Brief)[]).filter(isAssetField);
  if (!missing.length || !brief.adAccountId) return { brief, reused: [] };
  const productT = tokens(brief.product);
  const bizT = tokens(brief.businessName);
  const has = (name: string, ts: string[]) => ts.some((t) => name.toLowerCase().includes(t));
  type Img = { name: string; url: string; width: number; height: number };
  let images: Img[] = [];
  if (platform === "google_ads") {
    const r = await callTool(ctxOf(userId), "google_list_image_assets", { customerId: brief.adAccountId, limit: 300 });
    images = r.ok ? (((r.json as { images?: Img[] })?.images) ?? []) : [];
  } else {
    const r = await callTool(ctxOf(userId), "meta_list_images", { accountId: brief.adAccountId, limit: 200 });
    const list = r.ok ? ((Array.isArray(r.json) ? r.json : (r.json as { images?: unknown[]; data?: unknown[] })?.images ?? (r.json as { data?: unknown[] })?.data) ?? []) : [];
    images = (list as { name?: string; url?: string; width?: number; height?: number }[])
      .filter((i) => i.url).map((i) => ({ name: i.name ?? "", url: i.url!, width: Number(i.width ?? 0), height: Number(i.height ?? 0) }));
  }
  const ratio = (i: Img) => (i.height ? i.width / i.height : 0);
  const project = images.filter((i) => !/logo/i.test(i.name) && has(i.name, productT));
  const out = { ...brief } as Brief & Record<string, unknown>;
  const reused: string[] = [];
  if (missing.includes("imageUrls")) {
    // Google: landscape 1.91:1 marketing images. Meta: any feed-friendly image (1:1, 4:5, 1.91:1).
    const pick = (platform === "google_ads" ? project.filter((i) => Math.abs(ratio(i) - 1.91) < 0.06) : project.filter((i) => i.width >= 600)).slice(0, 5);
    if (pick.length) { out.imageUrls = pick.map((i) => i.url); reused.push(`imageUrls: ${pick.map((i) => i.name || "(unnamed)").join(", ")}`); }
  }
  if (missing.includes("squareImageUrls")) {
    const pick = project.filter((i) => Math.abs(ratio(i) - 1) < 0.03).slice(0, 5);
    if (pick.length) { out.squareImageUrls = pick.map((i) => i.url); reused.push(`squareImageUrls: ${pick.map((i) => i.name || "(unnamed)").join(", ")}`); }
  }
  if (missing.includes("logoUrl")) {
    const logo = images.find((i) => /logo/i.test(i.name) && has(i.name, bizT) && Math.abs(ratio(i) - 1) < 0.03);
    if (logo) { out.logoUrl = logo.url; reused.push(`logoUrl: ${logo.name}`); }
  }
  return { brief: out, reused };
}

// ─── Tracking health (B1/B2/B5) ─────────────────────────────────────────────────

export interface TrackingHealth {
  platform: string; checked: boolean; enabledActions?: number; primaryActions?: number; conversions30d?: number;
  pixelId?: string; pixelLastFired?: string | null; pixelDaysSinceFired?: number | null; note?: string;
}

export async function trackingHealth(userId: string, platform: string, brief: Brief): Promise<TrackingHealth> {
  if (!brief.adAccountId) return { platform, checked: false, note: "no ad account" };
  if (platform === "google_ads") {
    const r = await callTool(ctxOf(userId), "google_get_tracking_health", { customerId: brief.adAccountId });
    if (!r.ok) return { platform, checked: false, note: r.text.slice(0, 200) };
    const j = r.json as { enabledActions: number; primaryActions: number; conversions30d: number };
    return { platform, checked: true, enabledActions: j.enabledActions, primaryActions: j.primaryActions, conversions30d: j.conversions30d };
  }
  const r = await callTool(ctxOf(userId), "meta_list_pixels", { accountId: brief.adAccountId });
  if (!r.ok) return { platform, checked: false, note: r.text.slice(0, 200) };
  const pixels = (Array.isArray(r.json) ? r.json : []) as { id: string; last_fired_time?: string; is_unavailable?: boolean }[];
  const px = (brief.pixelId ? pixels.find((p) => String(p.id) === String(brief.pixelId)) : null) ?? pixels.find((p) => p.last_fired_time) ?? pixels[0];
  if (!px) return { platform, checked: true, note: "no pixel on this ad account" };
  const days = px.last_fired_time ? Math.floor((Date.now() - Date.parse(px.last_fired_time)) / 86_400_000) : null;
  return { platform, checked: true, pixelId: String(px.id), pixelLastFired: px.last_fired_time ?? null, pixelDaysSinceFired: days };
}

// ─── Post-build verification (G14) ────────────────────────────────────────────

export interface Verification {
  checked: boolean; campaignFound?: boolean; paused?: boolean; status?: string; complete?: boolean;
  expected?: Record<string, number>; found?: Record<string, number>; gaps?: string[]; takenAt?: string; note?: string;
}

function countExpected(campaignType: string, spec: Record<string, any>): Record<string, number> {
  if (campaignType === "google_search") {
    const groups = (spec.adGroups ?? []) as { keywords?: unknown[] }[];
    return {
      adGroups: groups.length, keywords: groups.reduce((s, g) => s + (g.keywords?.length ?? 0), 0), ads: groups.length,
      sitelinks: (spec.sitelinks ?? []).length, callouts: (spec.callouts ?? []).length,
    };
  }
  if (Array.isArray(spec.adSets)) return { adSets: spec.adSets.length, ads: (spec.ads ?? []).length };
  if (campaignType === "meta_leads") return { adSets: 1, ads: 1 };
  return {};
}

export async function verifyBuild(userId: string, platform: string, campaignType: string, adAccountId: string | null,
  spec: unknown, entities: Entities, snap: Snapshot | null): Promise<Verification> {
  if (!snap) return { checked: false, note: "no campaign id to verify" };
  const camp = snap.state.campaign as Record<string, unknown> | undefined;
  const status = String(camp?.status ?? "");
  const v: Verification = {
    checked: true, campaignFound: !!camp && !camp.missing, paused: /PAUSED/i.test(status), status, takenAt: snap.takenAt,
  };
  const expected = countExpected(campaignType, (spec ?? {}) as Record<string, any>);
  const found: Record<string, number> = {};
  if (platform === "google_ads") {
    const groups = ((snap.state.structure as { ad_groups?: { keywords?: unknown[]; ads?: unknown[] }[] })?.ad_groups) ?? [];
    found.adGroups = groups.length;
    found.keywords = groups.reduce((s, g) => s + (g.keywords?.length ?? 0), 0);
    found.ads = groups.reduce((s, g) => s + (g.ads?.length ?? 0), 0);
    if ("sitelinks" in expected || "callouts" in expected) {
      const campaignId = campaignIdOf(entities);
      const ex = await callTool(ctxOf(userId), "google_list_campaign_extensions", { customerId: adAccountId ?? undefined, campaignId });
      const list = (ex.ok && Array.isArray(ex.json) ? ex.json : []) as { fieldType?: string; status?: string }[];
      const live = list.filter((x) => x.status !== "REMOVED");
      found.sitelinks = live.filter((x) => x.fieldType === "SITELINK").length;
      found.callouts = live.filter((x) => x.fieldType === "CALLOUT").length;
    }
  } else {
    found.adSets = Array.isArray(snap.state.adSets) ? (snap.state.adSets as unknown[]).length : 0;
    found.ads = Array.isArray(snap.state.ads) ? (snap.state.ads as unknown[]).length : 0;
  }
  const gaps = Object.entries(expected)
    .filter(([k, n]) => (found[k] ?? 0) < n)
    .map(([k, n]) => `${k}: expected ${n}, found ${found[k] ?? 0}`);
  if (!v.campaignFound) gaps.unshift("campaign not found in the account");
  return { ...v, expected, found, gaps, complete: !!v.campaignFound && gaps.length === 0 };
}

// ─── Go-live preflight ─────────────────────────────────────────────────────────

const CONVERSION_BIDDING = new Set(["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "TARGET_ROAS", "MAXIMIZE_CONVERSION_VALUE"]);

async function checkLandingPage(url: string): Promise<CheckItem> {
  const base = { id: "landing_page", label: "Landing page reachable" };
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(12_000), headers: { "User-Agent": "Mozilla/5.0 (compatible; preflight-check)" } });
    if (res.status === 404 || res.status === 410) return { ...base, result: "fail", detail: `${url} returns ${res.status}` };
    if (res.status >= 400) return { ...base, result: "warn", detail: `${url} returns ${res.status} to the checker (may block bots); open it yourself` };
    return { ...base, result: "pass", detail: `${res.status} ${res.url !== url ? `(redirects to ${res.url})` : ""}`.trim() };
  } catch (e) {
    const msg = (e as Error).message;
    return { ...base, result: /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(String((e as { cause?: unknown }).cause ?? msg)) ? "fail" : "warn", detail: `could not load ${url}: ${msg}` };
  }
}

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// R3 decision (17 Dec 2026): QR code on the creatives of every Indian real-estate project whose state RERA issued one;
// in Maharashtra and Uttar Pradesh it is mandatory, so go-live is blocked until the reviewer confirms it.
const QR_MANDATORY: { state: string; test: (b: Brief) => boolean }[] = [
  { state: "Maharashtra", test: (b) => /maharera/i.test(b.reraWebsite ?? "") || /^P5\d{10}$/i.test((b.reraNumber ?? "").trim())
      || b.locations.some((l) => /\b(maharashtra|mumbai|thane|navi mumbai|pune|pimpri|chinchwad|nagpur|nashik|aurangabad|kalyan|panvel|vasai|virar)\b/i.test(l)) },
  { state: "Uttar Pradesh", test: (b) => /up-?rera/i.test(b.reraWebsite ?? "") || /^UPRERA/i.test((b.reraNumber ?? "").trim())
      || b.locations.some((l) => /\b(uttar pradesh|noida|greater noida|ghaziabad|lucknow|kanpur|agra|varanasi|prayagraj|meerut|mathura|vrindavan)\b/i.test(l)) },
];

export function reraQrCheck(campaignType: string, brief: Brief): CheckItem | null {
  const realEstate = (brief.vertical ?? "").toLowerCase().replace(/[\s-]/g, "_") === "real_estate";
  // Search ads carry images only when the brief has project photos (trainer process T9).
  const searchWithoutImages = campaignType === "google_search" && !brief.imageUrls?.length && !brief.squareImageUrls?.length;
  if (!realEstate || !brief.reraNumber || searchWithoutImages) return null;
  const base = { id: "rera_qr", label: "RERA QR code on images" };
  if (brief.reraQrOnImages === true) return { ...base, result: "pass", detail: "confirmed by reviewer" };
  const state = QR_MANDATORY.find((s) => s.test(brief))?.state;
  return state
    ? { ...base, result: "fail", detail: `${state} RERA requires the project QR code on every ad image/video. Check the creatives, then confirm.` }
    : { ...base, result: "warn", detail: "Our rule: put the state RERA QR code on all images if the state issued one. Check the creatives, then confirm." };
}

export async function runPreflight(run: {
  userId: string; platform: string; campaignType: string; adAccountId: string | null; brief: unknown; spec: unknown; createdEntities: unknown;
}): Promise<Preflight> {
  const brief = (run.brief ?? {}) as Brief & { monthlyBudget?: number };
  const spec = (run.spec ?? {}) as Record<string, any>;
  const entities = (run.createdEntities ?? {}) as Entities;
  const items: CheckItem[] = [];
  const currency = brief.currency ?? "";
  const monthlySpend = Math.round(brief.dailyBudget * MONTH_FACTOR * 100) / 100;

  // 1. Account: reachable, usable, the one named in the brief, currency matches.
  if (!run.adAccountId) {
    items.push({ id: "account", label: "Ad account", result: "fail", detail: "no ad account on this run" });
  } else {
    const facts = await getAccountFacts(run.userId, run.platform, run.adAccountId);
    const curOk = !currency || !facts.currency || facts.currency.toUpperCase() === currency.toUpperCase();
    // Google's account read can still say ENABLED for a suspended account: the Account status list (customer_client) knows.
    const { rows: st } = await pool.query<{ status: string }>(
      `SELECT status FROM ad_account_status WHERE workspace_id = $1 AND platform = $2 AND account_id = $3`,
      [run.userId, run.platform, String(run.adAccountId).replace(/-/g, "")]).catch(() => ({ rows: [] as { status: string }[] }));
    if (st[0] && st[0].status !== "ENABLED" && !facts.notes.some((n) => n.includes(st[0].status))) {
      facts.usable = false;
      facts.notes.push(st[0].status === "SUSPENDED" ? "suspended by Google: campaigns cannot run until Google lifts it" : `account is ${st[0].status.toLowerCase()}`);
    }
    items.push({
      id: "account", label: "Ad account",
      result: !facts.usable ? "fail" : !curOk ? "fail" : facts.notes.length ? "warn" : "pass",
      detail: `${facts.name ?? ""} ${run.adAccountId} · ${facts.currency ?? "?"}${curOk ? "" : ` (brief says ${currency})`}${facts.notes.length ? ` · ${facts.notes.join("; ")}` : ""}`.trim(),
    });
  }

  // 2. Campaign exists and is still paused; 3. what was built.
  let snap: Snapshot | null = null;
  let verification: Verification | null = null;
  try { snap = await takeSnapshot(run.userId, run.platform, run.adAccountId, entities); } catch (e) {
    items.push({ id: "campaign", label: "Campaign in account", result: "unknown", detail: (e as Error).message.slice(0, 200) });
  }
  if (snap) {
    const v = await verifyBuild(run.userId, run.platform, run.campaignType, run.adAccountId, spec, entities, snap);
    verification = v;
    items.push({
      id: "campaign", label: "Campaign in account",
      result: !v.campaignFound ? "fail" : v.paused ? "pass" : "warn",
      detail: !v.campaignFound ? "campaign not found (deleted in the ad panel?)" : v.paused ? `found, ${v.status}` : `found but status is ${v.status} (changed outside the engine)`,
    });
    items.push({
      id: "build", label: "Everything built as planned",
      result: v.complete ? "pass" : "warn",
      detail: v.complete ? Object.entries(v.found ?? {}).map(([k, n]) => `${k} ${n}`).join(", ") || "ok" : (v.gaps ?? []).join("; "),
    });
  } else if (!items.some((i) => i.id === "campaign")) {
    items.push({ id: "campaign", label: "Campaign in account", result: "unknown", detail: "no campaign id recorded" });
  }

  // 4. Budget: daily x 30.4 against the planned monthly budget.
  items.push({
    id: "budget", label: "Budget",
    result: brief.monthlyBudget && monthlySpend > brief.monthlyBudget * 1.05 ? "fail" : "pass",
    detail: `${brief.dailyBudget} ${currency}/day ≈ ${monthlySpend} ${currency}/month` +
      (brief.monthlyBudget ? ` (plan: ${brief.monthlyBudget} ${currency}/month)` : " (no monthly plan given)"),
  });

  // 5. Tracking + bidding vs data.
  const needsTracking = run.campaignType === "google_pmax" || run.campaignType === "meta_sales" || CONVERSION_BIDDING.has(String(spec.biddingStrategy ?? ""));
  if (needsTracking) {
    const th = await trackingHealth(run.userId, run.platform, { ...brief, adAccountId: run.adAccountId ?? brief.adAccountId });
    if (!th.checked) {
      items.push({ id: "tracking", label: "Conversion tracking", result: "unknown", detail: th.note ?? "could not read tracking" });
    } else if (run.platform === "google_ads") {
      const conv = th.conversions30d ?? 0;
      const bid = String(spec.biddingStrategy ?? (run.campaignType === "google_pmax" ? "MAXIMIZE_CONVERSIONS" : ""));
      const noActions = (th.primaryActions ?? th.enabledActions ?? 0) === 0;
      let result: CheckResult = "pass";
      if (noActions) result = "fail";
      else if ((bid === "TARGET_CPA" || bid === "TARGET_ROAS") && conv < 30) result = "fail";
      else if (bid === "MAXIMIZE_CONVERSIONS" && conv === 0) result = run.campaignType === "google_pmax" ? "warn" : "fail";
      else if (CONVERSION_BIDDING.has(bid) && conv < 30) result = "warn";
      items.push({
        id: "tracking", label: "Conversion tracking vs bidding", result,
        detail: `${th.primaryActions ?? 0} primary / ${th.enabledActions ?? 0} enabled conversion actions, ${conv} conversions in 30 days; bidding ${bid || "n/a"}` +
          (result === "fail" ? (noActions ? " — no conversion action to optimize toward" : " — rule B1/B2: under 30 conversions/month use Maximize Clicks") : ""),
      });
    } else {
      const d = th.pixelDaysSinceFired;
      items.push({
        id: "tracking", label: "Meta pixel",
        result: !th.pixelId || d === null || d === undefined ? "fail" : d > 7 ? "fail" : "pass",
        detail: th.pixelId ? `pixel ${th.pixelId} last fired ${th.pixelLastFired ?? "never"}` : (th.note ?? "no pixel"),
      });
    }
  }

  // 6. Landing page + final URLs on the brief's domain.
  items.push(await checkLandingPage(brief.landingPageUrl));
  if (run.platform === "google_ads" && snap) {
    const groups = ((snap.state.structure as { ad_groups?: { ads?: { finalUrls?: string[] }[] }[] })?.ad_groups) ?? [];
    const urls = groups.flatMap((g) => (g.ads ?? []).flatMap((a) => a.finalUrls ?? []));
    const want = hostOf(brief.landingPageUrl);
    const off = urls.filter((u) => { const h = hostOf(u); return !(h === want || h.endsWith(`.${want}`)); });
    if (urls.length) items.push({ id: "final_urls", label: "Ad final URLs", result: off.length ? "fail" : "pass", detail: off.length ? `not on ${want}: ${[...new Set(off)].slice(0, 3).join(", ")}` : `${urls.length} URL(s) on ${want}` });
  }

  // 7. Ads not disapproved.
  const campaignId = campaignIdOf(entities);
  if (campaignId) {
    if (run.platform === "google_ads") {
      const r = await callTool(ctxOf(run.userId), "google_list_ads", { customerId: run.adAccountId ?? undefined, campaignId, includeMetrics: false });
      const ads = (r.ok ? ((Array.isArray(r.json) ? r.json : (r.json as { ads?: unknown[] })?.ads) ?? []) : []) as { approval_status?: string }[];
      const bad = ads.filter((a) => a.approval_status === "DISAPPROVED").length;
      const limited = ads.filter((a) => a.approval_status === "APPROVED_LIMITED").length;
      items.push({ id: "ad_policy", label: "Ad approval", result: !r.ok ? "unknown" : bad ? "fail" : limited ? "warn" : "pass",
        detail: !r.ok ? r.text.slice(0, 150) : `${ads.length} ad(s): ${bad} disapproved, ${limited} limited, others approved or under review` });
      // Google's own Ad Strength of each responsive search ad (does not block: improve with Request changes).
      const rated = (ads as { ad_strength?: string; ad_type?: string }[]).filter((a) => a.ad_strength && a.ad_strength !== "UNSPECIFIED");
      if (r.ok && rated.length) {
        const c = (k: string) => rated.filter((a) => a.ad_strength === k).length;
        const pending = c("PENDING") + c("NO_ADS") + c("UNKNOWN");
        const word = (k: string, n: number) => (n ? `${n} ${k}` : "");
        items.push({ id: "ad_strength", label: "Ad strength (Google)", result: c("POOR") ? "warn" : "pass",
          detail: [word("excellent", c("EXCELLENT")), word("good", c("GOOD")), word("average", c("AVERAGE")), word("poor", c("POOR")), word("still being rated", pending)].filter(Boolean).join(", ")
            + (c("POOR") || c("AVERAGE") ? ". To improve: Request changes, e.g. \"make the headlines more varied and add the location and price\"." : "") });
      }
    } else if (snap) {
      const ads = (Array.isArray(snap.state.ads) ? snap.state.ads : []) as { effective_status?: string }[];
      const bad = ads.filter((a) => a.effective_status === "DISAPPROVED").length;
      const issues = ads.filter((a) => a.effective_status === "WITH_ISSUES").length;
      items.push({ id: "ad_policy", label: "Ad approval", result: bad ? "fail" : issues ? "warn" : "pass",
        detail: `${ads.length} ad(s): ${bad} disapproved, ${issues} with issues` });
    }
  }

  // 8. Search extensions (G8/G9).
  if (run.campaignType === "google_search") {
    const sl = verification?.found?.sitelinks, co = verification?.found?.callouts;
    if (sl !== undefined && co !== undefined) {
      items.push({ id: "extensions", label: "Sitelinks + callouts", result: sl >= 4 && co >= 4 ? "pass" : "warn", detail: `${sl} sitelinks, ${co} callouts (minimum 4 each)` });
    }
  }

  // 9. RERA QR code on creatives (R3).
  const qr = reraQrCheck(run.campaignType, brief);
  if (qr) items.push(qr);

  // Unknown account/campaign state blocks too: never enable on an unknown that matters.
  const blocking = items.filter((i) => i.result === "fail" || (i.result === "unknown" && (i.id === "account" || i.id === "campaign")));
  return { checkedAt: new Date().toISOString(), ok: blocking.length === 0, items, monthlySpend, currency };
}

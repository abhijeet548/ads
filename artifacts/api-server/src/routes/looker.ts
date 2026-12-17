import { Router } from "express";
import { requireSession } from "../middlewares/sessionAuth.js";
import { db } from "@workspace/db";
import { connectedAccounts, platformSettings } from "@workspace/db";
import { eq, and } from "drizzle-orm";

const router = Router();

const LOOKER_BASE = "https://lookerstudio.google.com/reporting/create";

const TEMPLATE_META: Record<string, Record<string, { name: string; description: string; envVar: string }>> = {
  google_ads: {
    performance: {
      name: "Google Ads Performance",
      description: "Spend, clicks, conversions, ROAS, CPA broken down by campaign, ad group, device & day.",
      envVar: "LOOKER_GOOGLE_ADS_PERFORMANCE_REPORT_ID",
    },
    overview: {
      name: "Google Ads Account Overview",
      description: "Executive summary: 30/60/90 day trends, top campaigns, wasted spend & quality score.",
      envVar: "LOOKER_GOOGLE_ADS_OVERVIEW_REPORT_ID",
    },
    keywords: {
      name: "Keywords & Search Terms",
      description: "Keyword performance, search term mining, negative keyword candidates, quality scores.",
      envVar: "LOOKER_GOOGLE_ADS_KEYWORDS_REPORT_ID",
    },
  },
  ga4: {
    performance: {
      name: "GA4 Performance Dashboard",
      description: "Sessions, users, engagement, conversions & revenue by source, medium and channel.",
      envVar: "LOOKER_GA4_PERFORMANCE_REPORT_ID",
    },
    acquisition: {
      name: "GA4 Acquisition Report",
      description: "Traffic acquisition by channel, campaign attribution and landing page performance.",
      envVar: "LOOKER_GA4_ACQUISITION_REPORT_ID",
    },
    ecommerce: {
      name: "GA4 Ecommerce",
      description: "Revenue, transactions, AOV, top products, checkout funnel & cart abandonment.",
      envVar: "LOOKER_GA4_ECOMMERCE_REPORT_ID",
    },
  },
};

const SETTINGS_KEY = "looker_templates";

interface TemplateOverrideMap { [platformAndTemplate: string]: string }

async function loadDbTemplateOverrides(): Promise<TemplateOverrideMap> {
  try {
    const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, SETTINGS_KEY)).limit(1);
    if (!row) return {};
    return JSON.parse(row.value) as TemplateOverrideMap;
  } catch {
    return {};
  }
}

async function resolveReportId(platform: string, template: string): Promise<string> {
  const overrides = await loadDbTemplateOverrides();
  const dbId = overrides[`${platform}:${template}`];
  if (dbId) return dbId.trim();
  const meta = TEMPLATE_META[platform]?.[template];
  if (!meta) return "";
  return (process.env[meta.envVar] ?? "").trim();
}

export async function getTemplateRegistry(): Promise<Array<{ id: string; platform: string; template: string; name: string; description: string; reportId: string; configured: boolean; envVar: string; source: "db" | "env" | "none" }>> {
  const overrides = await loadDbTemplateOverrides();
  const out: Array<{ id: string; platform: string; template: string; name: string; description: string; reportId: string; configured: boolean; envVar: string; source: "db" | "env" | "none" }> = [];
  for (const [platform, set] of Object.entries(TEMPLATE_META)) {
    for (const [template, meta] of Object.entries(set)) {
      const id = `${platform}:${template}`;
      const dbId = overrides[id]?.trim();
      const envId = (process.env[meta.envVar] ?? "").trim();
      const reportId = dbId || envId || "";
      out.push({
        id,
        platform,
        template,
        name: meta.name,
        description: meta.description,
        reportId,
        configured: !!reportId,
        envVar: meta.envVar,
        source: dbId ? "db" : envId ? "env" : "none",
      });
    }
  }
  return out;
}

export async function setTemplateOverrides(updates: TemplateOverrideMap): Promise<TemplateOverrideMap> {
  const current = await loadDbTemplateOverrides();
  const merged: TemplateOverrideMap = { ...current };
  for (const [k, v] of Object.entries(updates)) {
    const trimmed = (v ?? "").trim();
    if (!trimmed) {
      delete merged[k];
    } else {
      merged[k] = trimmed;
    }
  }
  const valueJson = JSON.stringify(merged);
  const [existing] = await db.select().from(platformSettings).where(eq(platformSettings.key, SETTINGS_KEY)).limit(1);
  if (existing) {
    await db.update(platformSettings)
      .set({ value: valueJson, updatedAt: new Date() })
      .where(eq(platformSettings.key, SETTINGS_KEY));
  } else {
    await db.insert(platformSettings).values({ key: SETTINGS_KEY, value: valueJson });
  }
  return merged;
}

interface BuildOpts {
  platform: "google_ads" | "ga4";
  template: string;
  accountId: string;
  accountName?: string;
}

export async function buildLookerUrl(opts: BuildOpts): Promise<{ url: string; templateUsed: boolean; templateName: string }> {
  const { platform, template, accountId, accountName } = opts;
  const meta = TEMPLATE_META[platform]?.[template];
  const reportId = await resolveReportId(platform, template);
  const params = new URLSearchParams();

  if (reportId) {
    params.set("c.reportId", reportId);
  }

  if (accountName) {
    params.set("r.reportName", `Digital Rubix — ${accountName}`);
  }

  const cleanId = accountId.replace(/-/g, "");
  if (platform === "google_ads") {
    params.set("ds.ds_google_ads.connector", "googleAds");
    params.set("ds.ds_google_ads.customerId", cleanId);
  } else {
    params.set("ds.ds_ga4.connector", "googleAnalytics");
    params.set("ds.ds_ga4.propertyId", cleanId);
  }

  return {
    url: `${LOOKER_BASE}?${params.toString()}`,
    templateUsed: !!reportId,
    templateName: meta?.name ?? `${platform === "google_ads" ? "Google Ads" : "GA4"} (blank report)`,
  };
}

interface GA4PropertyEntry { propertyId: string; displayName: string; accountName?: string; parent?: string }

export function flattenGA4Properties(props: GA4PropertyEntry[] | undefined | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!props) return map;
  for (const p of props) {
    if (p.propertyId) map.set(String(p.propertyId), p.displayName ?? `Property ${p.propertyId}`);
  }
  return map;
}

interface CustomerAccountNode { id: string; name?: string; isManager?: boolean; children?: CustomerAccountNode[] }

export function flattenCustomerAccounts(accounts: CustomerAccountNode[] | undefined | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!accounts) return map;
  function walk(arr: CustomerAccountNode[]) {
    for (const a of arr) {
      const id = String(a.id ?? "").replace(/-/g, "");
      if (id) map.set(id, a.name ?? id);
      if (a.children?.length) walk(a.children);
    }
  }
  walk(accounts);
  return map;
}

router.get("/templates", requireSession, async (_req, res) => {
  const registry = await getTemplateRegistry();
  res.json({
    templates: registry.map((r) => ({
      id: r.id,
      platform: r.platform,
      template: r.template,
      name: r.name,
      description: r.description,
      configured: r.configured,
    })),
  });
});

router.get("/ga4-properties", requireSession, async (req, res) => {
  const userId = req.session.userId!;
  const [conn] = await db.select().from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")))
    .limit(1);
  if (!conn) { res.json({ properties: [] }); return; }
  const props = ((conn.metadata as { ga4Properties?: GA4PropertyEntry[] } | null)?.ga4Properties) ?? [];
  res.json({ properties: props });
});

router.get("/link", requireSession, async (req, res) => {
  const platform = String(req.query.platform ?? "");
  const accountId = String(req.query.account_id ?? req.query.accountId ?? "").trim();
  const template = String(req.query.template ?? "performance");

  if (!["google_ads", "ga4"].includes(platform)) {
    res.status(400).json({ error: "platform must be 'google_ads' or 'ga4'" });
    return;
  }
  if (!accountId) {
    res.status(400).json({ error: "account_id is required" });
    return;
  }
  if (!TEMPLATE_META[platform][template]) {
    res.status(400).json({ error: `Unknown template '${template}' for ${platform}. Available: ${Object.keys(TEMPLATE_META[platform]).join(", ")}` });
    return;
  }

  const userId = req.session.userId!;
  const [conn] = await db
    .select()
    .from(connectedAccounts)
    .where(and(eq(connectedAccounts.userId, userId), eq(connectedAccounts.platform, "google_ads")))
    .limit(1);

  if (!conn) {
    res.status(404).json({
      error: platform === "ga4"
        ? "Connect your Google account first (under Connections → Google Ads). The same Google account is used to authenticate Looker Studio for GA4."
        : "Connect Google Ads first to build Looker Studio links.",
    });
    return;
  }

  const cleanAccountId = accountId.replace(/-/g, "");
  let accountName = conn.accountName ?? `Account ${accountId}`;

  if (platform === "google_ads") {
    const ownedAccounts = flattenCustomerAccounts(
      (conn.metadata as { customerAccounts?: CustomerAccountNode[] } | null)?.customerAccounts
    );
    const primaryId = (conn as { googleCustomerId?: string | null }).googleCustomerId?.replace(/-/g, "") ?? "";

    if (!ownedAccounts.has(cleanAccountId) && cleanAccountId !== primaryId) {
      res.status(403).json({
        error: `Account ${accountId} is not in your connected Google Ads account list. Refresh accounts on the Connections page or pass an account_id you own.`,
      });
      return;
    }
    accountName = ownedAccounts.get(cleanAccountId) ?? (cleanAccountId === primaryId ? conn.accountName ?? accountName : accountName);
  } else {
    const ownedGA4 = flattenGA4Properties(
      (conn.metadata as { ga4Properties?: GA4PropertyEntry[] } | null)?.ga4Properties
    );
    if (ownedGA4.size > 0) {
      if (!ownedGA4.has(cleanAccountId)) {
        res.status(403).json({
          error: `GA4 property ${accountId} is not in your connected GA4 properties list. Refresh GA4 properties on the Connections page or pass a property ID you own.`,
          available: Array.from(ownedGA4.entries()).map(([id, name]) => ({ propertyId: id, displayName: name })).slice(0, 20),
        });
        return;
      }
      accountName = ownedGA4.get(cleanAccountId) ?? `GA4 Property ${cleanAccountId}`;
    } else {
      if (!/^\d{6,}$/.test(cleanAccountId)) {
        res.status(400).json({
          error: "For GA4, account_id must be a numeric GA4 property ID (e.g. 312345678) — not a Google Ads customer ID. You can find it in GA4 under Admin → Property Settings.",
        });
        return;
      }
      accountName = `GA4 Property ${cleanAccountId}`;
    }
  }

  const built = await buildLookerUrl({ platform: platform as "google_ads" | "ga4", template, accountId, accountName });

  res.json({
    url: built.url,
    template: { id: `${platform}:${template}`, name: built.templateName, configured: built.templateUsed },
    note: built.templateUsed
      ? "Opens our pre-built Digital Rubix template with your account already wired in."
      : "Opens a blank Looker Studio report with your account pre-connected as a data source. Build charts however you like — we'll publish branded templates here soon.",
  });
});

export default router;

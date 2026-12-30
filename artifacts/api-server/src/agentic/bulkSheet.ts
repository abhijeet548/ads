import ExcelJS from "exceljs";
import { db, agentRuns } from "@workspace/db";
import { and, eq, inArray } from "drizzle-orm";
import { prepareBriefs, type Operation } from "./service.js";
import { listWorkspaceAccounts, normId, type ScopeAccount } from "./chat/scope.js";

/**
 * Bulk sheet (CSV or Excel) → operations, checked by code before any AI sees it. One row = one operation:
 * create (default), edit (runId + instruction), optimize (runId) or import (platform + adAccountId).
 * Same columns as the Campaign Factory CSV template; common header spellings are accepted too.
 */

export const MAX_SHEET_ROWS = 500;

const ARRAY_FIELDS = new Set(["locations", "usps", "imageUrls", "squareImageUrls", "videoUrls", "competitors", "amenities", "nearbyPlaces", "typologyPrices"]);
const NUMBER_FIELDS = new Set(["dailyBudget", "monthlyBudget"]);
const OP_COLUMNS = new Set(["operation", "runId", "instruction", "platform"]);

/** Header spellings people use → brief field. Compared lower-case without spaces, dashes or underscores. */
const ALIASES: Record<string, string> = {
  operation: "operation", op: "operation", action: "operation",
  runid: "runId", run: "runId", instruction: "instruction", change: "instruction",
  platform: "platform",
  campaigntype: "campaignType", type: "campaignType",
  adaccountid: "adAccountId", account: "adAccountId", accountid: "adAccountId", customerid: "adAccountId", adaccount: "adAccountId",
  businessname: "businessName", business: "businessName", client: "businessName", brand: "businessName", developer: "businessName",
  product: "product", project: "product",
  landingpageurl: "landingPageUrl", landingpage: "landingPageUrl", url: "landingPageUrl", website: "landingPageUrl",
  dailybudget: "dailyBudget", budget: "dailyBudget", budgetperday: "dailyBudget",
  monthlybudget: "monthlyBudget", currency: "currency",
  locations: "locations", location: "locations", city: "locations", cities: "locations", geo: "locations",
  buildername: "builderName", builder: "builderName", projectname: "projectName", sublocation: "sublocation", sublocality: "sublocation", micromarket: "sublocation",
  propertytype: "propertyType", maxcpc: "maxCpc", cpc: "maxCpc", maxcpcbid: "maxCpc",
  vertical: "vertical", reranumber: "reraNumber", rera: "reraNumber", rerawebsite: "reraWebsite", reraexempt: "reraExempt",
  reraqronimages: "reraQrOnImages", audience: "audience", usps: "usps", usp: "usps", offers: "offers", offer: "offers",
  phone: "phone", imageurls: "imageUrls", images: "imageUrls", squareimageurls: "squareImageUrls", logourl: "logoUrl", logo: "logoUrl",
  videourls: "videoUrls", youtubevideourl: "youtubeVideoUrl", metapageid: "metaPageId", pageid: "metaPageId", leadformid: "leadFormId",
  pixelid: "pixelId", language: "language", objective: "objective", notes: "notes", competitors: "competitors",
  startingprice: "startingPrice", price: "startingPrice", typology: "typology", bhk: "typology", amenities: "amenities",
  nearbyplaces: "nearbyPlaces", nearby: "nearbyPlaces", market: "market", campaignfocus: "campaignFocus", whatsapp: "whatsappPhone", whatsappphone: "whatsappPhone", officialwebsite: "officialWebsite", typologyprices: "typologyPrices", pricelist: "typologyPrices", pricepertypology: "typologyPrices", builderwebsite: "officialWebsite", officialsite: "officialWebsite",
  conversiontracking: "conversionTracking", startdate: "startDate", enddate: "endDate", allowduplicate: "allowDuplicate",
};
const keyOf = (h: string) => ALIASES[h.toLowerCase().replace(/[\s_\-.]/g, "")] ?? h.trim();

/** Fields a column can be mapped to (manual mapping in the UI). "" = ignore the column. */
export const SHEET_FIELDS: { key: string; label: string }[] = [
  { key: "operation", label: "Operation (create / edit / optimize / import)" }, { key: "runId", label: "Run ID (edit, optimize)" },
  { key: "instruction", label: "Change to make (edit)" }, { key: "platform", label: "Platform (import)" },
  { key: "campaignType", label: "Campaign type" }, { key: "adAccountId", label: "Ad account ID" },
  { key: "businessName", label: "Business / developer" }, { key: "product", label: "Project / product" },
  { key: "landingPageUrl", label: "Landing page URL" }, { key: "dailyBudget", label: "Daily budget" },
  { key: "monthlyBudget", label: "Monthly budget" }, { key: "currency", label: "Currency" },
  { key: "locations", label: "Locations (| between)" }, { key: "language", label: "Language" },
  { key: "builderName", label: "Builder name (e.g. Bollineni)" }, { key: "projectName", label: "Project name (e.g. Zion)" },
  { key: "sublocation", label: "Sub-location (e.g. Sholinganallur)" }, { key: "propertyType", label: "Property type (residential / commercial / plots)" },
  { key: "maxCpc", label: "Max CPC (account currency)" },
  { key: "vertical", label: "Vertical" }, { key: "reraNumber", label: "RERA number" }, { key: "reraWebsite", label: "RERA website" },
  { key: "reraExempt", label: "RERA exempt reason" }, { key: "reraQrOnImages", label: "RERA QR on images (yes/no)" },
  { key: "audience", label: "Audience" }, { key: "usps", label: "USPs (| between)" }, { key: "offers", label: "Offers" },
  { key: "phone", label: "Phone" }, { key: "imageUrls", label: "Landscape image URLs" }, { key: "squareImageUrls", label: "Square image URLs" },
  { key: "logoUrl", label: "Logo URL" }, { key: "videoUrls", label: "Video URLs" }, { key: "youtubeVideoUrl", label: "YouTube video URL" },
  { key: "metaPageId", label: "Facebook Page ID" }, { key: "leadFormId", label: "Lead form ID" }, { key: "pixelId", label: "Pixel ID" },
  { key: "objective", label: "Objective" }, { key: "competitors", label: "Competitors (| between)" },
  { key: "startingPrice", label: "Starting price (e.g. ₹1.25 Cr*)" }, { key: "typology", label: "Typology (e.g. 2 & 3 BHK Apartments)" },
  { key: "amenities", label: "Amenities (| between)" }, { key: "nearbyPlaces", label: "Nearby places (| between)" },
  { key: "market", label: "Market (india / nri / uae)" }, { key: "campaignFocus", label: "Campaign focus (brand / competitor / nri / generic)" },
  { key: "whatsappPhone", label: "WhatsApp number" },
  { key: "officialWebsite", label: "Official website" },
  { key: "typologyPrices", label: "Price per typology (| between)" },
  { key: "conversionTracking", label: "Conversion tracking (yes/no)" }, { key: "startDate", label: "Start date" }, { key: "endDate", label: "End date" },
  { key: "allowDuplicate", label: "Allow duplicate (yes/no)" }, { key: "notes", label: "Notes" },
];
const FIELD_KEYS = new Set(SHEET_FIELDS.map((f) => f.key));
/** Best guess for each column; unknown columns are ignored (shown so the user can map them). */
/** Everyday header words → field, tried in order after exact names (e.g. "RERA site" before "site"). */
const GUESS: [RegExp, string][] = [
  [/^(operation|action|op)$/, "operation"], [/run ?id/, "runId"], [/instruction|what to change|change request/, "instruction"],
  [/rera.*(site|web|url|link|portal)/, "reraWebsite"], [/rera.*(qr)/, "reraQrOnImages"], [/rera.*(exempt)/, "reraExempt"], [/rera/, "reraNumber"],
  [/campaign ?type|camp ?type|ad ?type|channel|^type$/, "campaignType"],
  [/(ad ?)?account|customer ?id|^cid$|act ?id/, "adAccountId"],
  [/month/, "monthlyBudget"], [/budget|spend|daily|per day|amount/, "dailyBudget"], [/currency|^curr$/, "currency"],
  [/max ?cpc|^cpc$|cpc ?bid/, "maxCpc"], [/sub ?-?loc|micro ?market|sub ?area/, "sublocation"], [/property ?type|typology type/, "propertyType"],
  [/builder ?name|^builder$/, "builderName"], [/project ?name/, "projectName"],
  [/client|business|developer|builder|brand|company|advertiser/, "businessName"],
  [/project|product|property|society|scheme|launch name/, "product"],
  [/logo/, "logoUrl"], [/square/, "squareImageUrls"], [/youtube/, "youtubeVideoUrl"], [/video/, "videoUrls"], [/image|creative|banner|landscape/, "imageUrls"],
  [/url|link|website|landing|^site$|web ?page/, "landingPageUrl"],
  [/city|cities|location|geo|area|region|state|pincode|pin code/, "locations"],
  [/whatsapp/, "whatsappPhone"], [/official.*(site|web)|builder.*(site|web)/, "officialWebsite"], [/price.*(typology|bhk|unit|list)|(typology|bhk|unit).*price/, "typologyPrices"], [/phone|mobile|contact/, "phone"], [/amenit/, "amenities"], [/nearby|near by|connectivity|landmark/, "nearbyPlaces"],
  [/starting ?price|^price|price ?start|cost/, "startingPrice"], [/typolog|bhk|configuration|unit type/, "typology"], [/usp|highlight|feature/, "usps"], [/offer|discount|scheme offer/, "offers"],
  [/audience|target|persona/, "audience"], [/lead ?form/, "leadFormId"], [/page ?id|fb ?page|facebook ?page/, "metaPageId"], [/pixel/, "pixelId"],
  [/language|^lang$/, "language"], [/objective|goal/, "objective"], [/competitor/, "competitors"], [/tracking/, "conversionTracking"],
  [/start/, "startDate"], [/end/, "endDate"], [/duplicate/, "allowDuplicate"], [/vertical|industry|category/, "vertical"],
  [/note|remark|comment/, "notes"],
];
export function guessMapping(headers: string[]): string[] {
  const used = new Set<string>();
  return headers.map((h) => {
    let k = keyOf(h);
    if (!FIELD_KEYS.has(k)) {
      const n = h.toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
      k = GUESS.find(([re]) => re.test(n))?.[1] ?? "";
    }
    if (!k || (used.has(k) && !ARRAY_FIELDS.has(k))) return "";
    used.add(k); return k;
  });
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

async function xlsxRows(buf: Buffer): Promise<string[][]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const vals = (r.values as unknown[]).slice(1).map((v: any) => {
      if (v == null) return "";
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (typeof v === "object") return String(v.text ?? v.result ?? v.hyperlink ?? (Array.isArray(v.richText) ? v.richText.map((x: any) => x.text).join("") : ""));
      return String(v);
    });
    if (vals.some((x) => x.trim())) rows.push(vals);
  });
  return rows;
}

export interface SheetRow { row: number; op: Operation | null; ok: boolean; errors: string[]; summary: string; account?: string; platform?: string }

function toOperation(r: Record<string, string>): Operation {
  const op = (r.operation || "create").toLowerCase().trim();
  if (op === "edit") return { type: "edit", runId: r.runId, instruction: r.instruction };
  if (op === "optimize" || op === "optimise") return { type: "optimize", runId: r.runId };
  if (op === "import") return { type: "import", platform: (r.platform || "google_ads") as "google_ads", adAccountId: r.adAccountId || undefined };
  const b: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (OP_COLUMNS.has(k) || !v) continue;
    if (ARRAY_FIELDS.has(k)) b[k] = v.split(/[|;\n]/).map((s) => s.trim()).filter(Boolean);
    else if (NUMBER_FIELDS.has(k)) { const n = Number(v.replace(/[₹$,\s]|INR|Rs\.?/gi, "")); b[k] = Number.isFinite(n) ? n : v; }
    else if (k === "conversionTracking") b[k] = /^(true|yes|1|haan|ha)$/i.test(v);
    else b[k] = v;
  }
  return { type: "create", brief: b };
}

const plain = (e: string) => e
  .replace(/^dailyBudget: Expected number, received (string|nan)/i, "dailyBudget must be a number (e.g. 1500)")
  .replace(/^landingPageUrl: Invalid url/i, "landingPageUrl must be a full link starting with https://")
  .replace(/^(\w+): Required$/i, "$1 is missing")
  .replace(/^locations: Array must contain at least 1 element\(s\)/i, "locations is missing (e.g. Pune|Mumbai)");

/** Reads the file, maps every row to an operation and checks it like a real submit would (dry run). */
export interface SheetCheck { rows: SheetRow[]; accounts: ScopeAccount[]; headers: string[]; mapping: string[]; error?: string }

export async function checkSheet(userId: string, buf: Buffer, fileName: string, mime: string, opts: { mapping?: string[]; maxRows?: number } = {}): Promise<SheetCheck> {
  const r = await checkSheetInner(userId, buf, fileName, mime, opts);
  return { headers: [], mapping: [], ...r };
}

async function checkSheetInner(userId: string, buf: Buffer, fileName: string, mime: string, opts: { mapping?: string[]; maxRows?: number }): Promise<Partial<SheetCheck> & { rows: SheetRow[]; accounts: ScopeAccount[] }> {
  const maxRows = opts.maxRows ?? MAX_SHEET_ROWS;
  const isXlsx = /spreadsheetml|ms-excel/.test(mime) || /\.xlsx$/i.test(fileName);
  if (!isXlsx && !/csv|text\/plain|octet-stream/.test(mime) && !/\.(csv|txt)$/i.test(fileName)) return { rows: [], accounts: [], error: "Upload a CSV or Excel (.xlsx) file." };
  let grid: string[][];
  try { grid = isXlsx ? await xlsxRows(buf) : parseCsv(buf.toString("utf8")); }
  catch (e) { return { rows: [], accounts: [], error: `Could not read the file: ${(e as Error).message}` }; }
  const [header, ...data] = grid;
  if (!header || !data.length) return { rows: [], accounts: [], error: "The sheet is empty: the first row must be the column names, then one row per campaign." };
  const headers = header.map((h) => String(h ?? "").trim());
  if (data.length > maxRows) return { rows: [], accounts: [], headers, mapping: guessMapping(headers), error: `The sheet has ${data.length} rows; the limit is ${maxRows} per sheet. Split it into smaller sheets.` };
  // Manual mapping (from the UI) wins; otherwise the best guess. "" = ignored column.
  const guessed = guessMapping(headers);
  const mapping = headers.map((_, i) => {
    const m = opts.mapping?.[i];
    return m === undefined || m === null ? guessed[i] : (m === "" || FIELD_KEYS.has(m) ? m : guessed[i]);
  });
  const records = data.map((r) => {
    const rec: Record<string, string> = {};
    mapping.forEach((k, i) => { if (!k) return; const v = String(r[i] ?? "").trim(); if (!v) return; rec[k] = rec[k] ? (ARRAY_FIELDS.has(k) ? `${rec[k]}|${v}` : rec[k]) : v; });
    return rec;
  });
  const ops = records.map(toOperation);

  const rows: SheetRow[] = ops.map((op, i) => ({ row: i + 2, op, ok: true, errors: [], summary: "" }));
  const creates = rows.filter((r) => r.op!.type === "create");
  const prep = await prepareBriefs(userId, creates.map((r) => (r.op as { brief: unknown }).brief));
  // Messages count batch items from 1; in a sheet, say the sheet's own row number.
  const sheetRow = (e: string) => e.replace(/row (\d+) of this batch/g, (_m, n) => `row ${creates[Number(n) - 1]?.row ?? n} of the sheet`);
  prep.rejected.forEach((x) => { const r = creates[x.index]; r.ok = false; r.errors.push(...x.errors.map(plain).map(sheetRow)); });
  prep.accepted.forEach((x) => { const r = creates[x.index]; (r.op as { brief: unknown }).brief = x.brief; r.platform = x.platform; r.account = x.brief.adAccountId; });

  const known = await listWorkspaceAccounts(userId).catch(() => []);
  const runIds = rows.flatMap((r) => (r.op!.type === "edit" || r.op!.type === "optimize") ? [String((r.op as { runId: string }).runId ?? "")] : []).filter(Boolean);
  const runs = runIds.length ? await db.select({ id: agentRuns.id, status: agentRuns.status, platform: agentRuns.platform, adAccountId: agentRuns.adAccountId, brief: agentRuns.brief })
    .from(agentRuns).where(and(eq(agentRuns.userId, userId), inArray(agentRuns.id, runIds))) : [];
  const seenRun = new Map<string, number>();
  for (const r of rows) {
    const op = r.op!;
    if (op.type === "edit" || op.type === "optimize") {
      const run = runs.find((x) => x.id === op.runId);
      if (!op.runId) r.errors.push("runId is missing (copy it from the Campaigns page, Expert details)");
      else if (!run) r.errors.push(`run ${op.runId} not found in your campaigns`);
      else {
        if (op.type === "edit" && !op.instruction?.trim()) r.errors.push("instruction is missing (what should change?)");
        if (op.type === "optimize" && run.status !== "live") r.errors.push(`only live campaigns can be optimised (this one is ${run.status.replace(/_/g, " ")})`);
        if (op.type === "edit" && !["live", "applied"].includes(run.status)) r.errors.push(`only live campaigns can be edited (this one is ${run.status.replace(/_/g, " ")})`);
        const k = `${op.type}:${op.runId}`;
        if (seenRun.has(k)) r.errors.push(`same ${op.type} as row ${seenRun.get(k)}`); else seenRun.set(k, r.row);
        r.platform = run.platform; r.account = run.adAccountId ?? undefined;
      }
    } else if (op.type === "import") {
      const plat = op.platform === "meta_ads" ? "meta_ads" : op.platform === "google_ads" ? "google_ads" : null;
      if (!plat) r.errors.push("platform must be google_ads or meta_ads");
      else if (!op.adAccountId) r.errors.push("adAccountId is missing");
      else {
        const id = normId(plat, op.adAccountId);
        if (!known.some((k) => k.platform === plat && k.id === id)) r.errors.push(`account ${id} is not one of your connected client accounts`);
        op.adAccountId = id; r.platform = plat; r.account = id;
      }
    }
    if (r.errors.length) r.ok = false;
    r.summary = summarize(op);
  }
  const accounts: ScopeAccount[] = [];
  for (const r of rows) {
    if (!r.account || !r.platform) continue;
    const plat = r.platform === "meta_ads" ? "meta_ads" : "google_ads";
    if (accounts.some((a) => a.platform === plat && a.id === r.account)) continue;
    const k = known.find((x) => x.platform === plat && x.id === r.account);
    accounts.push({ platform: plat, id: r.account, name: k?.name, currency: k?.currency });
  }
  return { rows, accounts, headers, mapping };
}

function summarize(op: Operation): string {
  if (op.type === "create") {
    const b = op.brief as Record<string, any>;
    return `New ${b.campaignType ?? "?"} · ${b.businessName ?? "?"}${b.product ? ` — ${b.product}` : ""} · ${(b.locations ?? []).join?.(", ") ?? ""} · ${b.dailyBudget ?? "?"} ${b.currency ?? ""}/day`;
  }
  if (op.type === "edit") return `Edit ${op.runId?.slice(0, 8) || "?"}: ${op.instruction ?? ""}`;
  if (op.type === "optimize") return `Optimise ${op.runId?.slice(0, 8) || "?"}`;
  return `Import campaigns from ${op.platform} ${op.adAccountId ?? ""}`;
}

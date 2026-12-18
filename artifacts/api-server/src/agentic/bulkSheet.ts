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

const ARRAY_FIELDS = new Set(["locations", "usps", "imageUrls", "squareImageUrls", "videoUrls", "competitors"]);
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
  vertical: "vertical", reranumber: "reraNumber", rera: "reraNumber", rerawebsite: "reraWebsite", reraexempt: "reraExempt",
  reraqronimages: "reraQrOnImages", audience: "audience", usps: "usps", usp: "usps", offers: "offers", offer: "offers",
  phone: "phone", imageurls: "imageUrls", images: "imageUrls", squareimageurls: "squareImageUrls", logourl: "logoUrl", logo: "logoUrl",
  videourls: "videoUrls", youtubevideourl: "youtubeVideoUrl", metapageid: "metaPageId", pageid: "metaPageId", leadformid: "leadFormId",
  pixelid: "pixelId", language: "language", objective: "objective", notes: "notes", competitors: "competitors",
  conversiontracking: "conversionTracking", startdate: "startDate", enddate: "endDate", allowduplicate: "allowDuplicate",
};
const keyOf = (h: string) => ALIASES[h.toLowerCase().replace(/[\s_\-.]/g, "")] ?? h.trim();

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
export async function checkSheet(userId: string, buf: Buffer, fileName: string, mime: string): Promise<{ rows: SheetRow[]; accounts: ScopeAccount[]; error?: string }> {
  const isXlsx = /spreadsheetml|ms-excel/.test(mime) || /\.xlsx$/i.test(fileName);
  if (!isXlsx && !/csv|text\/plain/.test(mime) && !/\.csv$/i.test(fileName)) return { rows: [], accounts: [], error: "Upload a CSV or Excel (.xlsx) file." };
  let grid: string[][];
  try { grid = isXlsx ? await xlsxRows(buf) : parseCsv(buf.toString("utf8")); }
  catch (e) { return { rows: [], accounts: [], error: `Could not read the file: ${(e as Error).message}` }; }
  const [header, ...data] = grid;
  if (!header || !data.length) return { rows: [], accounts: [], error: "The sheet is empty: the first row must be the column names, then one row per campaign." };
  if (data.length > MAX_SHEET_ROWS) return { rows: [], accounts: [], error: `The sheet has ${data.length} rows; the limit is ${MAX_SHEET_ROWS} per sheet. Split it into smaller sheets.` };
  const keys = header.map(keyOf);
  const records = data.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i] ?? "").trim()])));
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
      if (!op.runId) r.errors.push("runId is missing (copy it from Campaign Factory)");
      else if (!run) r.errors.push(`run ${op.runId} not found in your Campaign Factory`);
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
  return { rows, accounts };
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

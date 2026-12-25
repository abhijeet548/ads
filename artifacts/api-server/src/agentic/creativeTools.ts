import { z } from "zod";
import { describeJob, getCreativeJob, startCreativeJob } from "./creativeEngine.js";
import { getActivePlaybook } from "./playbooks/store.js";

/** Arguments of creative_make / creative_status, shared by the MCP tools and the panel chat engines. */
export const CreativeMakeArgs = z.object({
  projectName: z.string().min(2).max(120).describe("Project name exactly as in the brief (the Library groups pictures by it)"),
  builderName: z.string().max(120).optional().describe("Developer / builder name (its official website gives logo, colour and the project page)"),
  landingPageUrl: z.string().url().optional(),
  officialWebsite: z.string().url().optional().describe("Only if the user names it; otherwise the engine finds it"),
  projectUrls: z.array(z.string().url()).max(5).default([]).describe("Other pages about this project the user gave"),
  pdfUrls: z.array(z.string().url()).max(5).default([]).describe("Brochure PDF links"),
  imageUrls: z.array(z.string().url()).max(20).default([]).describe("Picture links the user gave (their uploads for the project are read anyway)"),
  readyCreativeUrls: z.array(z.string().url()).max(10).default([]).describe("Finished creatives the user has (pictures that already carry text): used as they are, fitted to each size, never cut or written over"),
  logoUrl: z.string().url().optional(),
  typology: z.string().max(120).optional().describe("Configuration printed on the creative, e.g. \"3 & 4 BHK Apartments\""),
  startingPrice: z.string().max(40).optional().describe("Price exactly as given, e.g. \"₹1.25 Cr*\""),
  sublocation: z.string().max(160).optional().describe("Location printed on the creative, e.g. \"Sector 27A, Faridabad\""),
  amenities: z.array(z.string().max(60)).max(10).default([]),
  reraNumber: z.string().max(80).optional(), reraWebsite: z.string().max(120).optional(),
  qrCodeUrl: z.string().url().optional().describe("Maharashtra / UAE: the MahaRERA or DLD permit QR code picture (an upload's link); found on the landing page when not given"),
  city: z.string().max(60).optional().describe("City of the project (Maharashtra / UAE projects get the regulator's number + QR code on every ad)"),
  count: z.number().int().min(1).max(5).default(4),
  video: z.boolean().default(false).describe("Also make video ads (16:9, 1:1, 9:16, ~14 s) from the same photos, logo and facts: for a Demand Gen video campaign"),
  fresh: z.boolean().default(false).describe("Make them again even if the same creatives exist (e.g. after new photos were uploaded)"),
});

/** Some chat engines send lists as JSON text or "a, b" and numbers as text. */
function loosen(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  const o: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const k of ["projectUrls", "pdfUrls", "imageUrls", "readyCreativeUrls", "amenities"]) {
    const v = o[k];
    if (typeof v === "string") { try { const j = JSON.parse(v); o[k] = Array.isArray(j) ? j : [String(j)]; } catch { o[k] = v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean); } }
  }
  if (typeof o.count === "string") o.count = Number(o.count) || undefined;
  if (typeof o.fresh === "string") o.fresh = /^(true|yes|1)$/i.test(o.fresh);
  if (typeof o.video === "string") o.video = /^(true|yes|1)$/i.test(o.video);
  for (const [k, v] of Object.entries(o)) if (v === "" || v === null) delete o[k];
  return o;
}

export async function creativeMake(userId: string, raw: unknown) {
  const a = CreativeMakeArgs.parse(loosen(raw));
  // Same printed button / small line as the Demand Gen build (playbook), so the build reuses these creatives.
  const pb = await getActivePlaybook(userId, "google_demandgen").catch(() => null);
  const dg = ((pb?.definition as any)?.defaults?.demandGen ?? {}) as { creatives?: number; creativeCta?: string; creativeDisclaimer?: string };
  const { job, reused } = await startCreativeJob(userId, {
    cta: dg.creativeCta, disclaimer: dg.creativeDisclaimer,
    project: a.projectName, builder: a.builderName, landingPageUrl: a.landingPageUrl, officialWebsite: a.officialWebsite, projectUrls: a.projectUrls,
    pdfUrls: a.pdfUrls, imageUrls: a.imageUrls, readyCreativeUrls: a.readyCreativeUrls, logoUrl: a.logoUrl, typology: a.typology, startingPrice: a.startingPrice, sublocation: a.sublocation,
    amenities: a.amenities, reraNumber: a.reraNumber, reraWebsite: a.reraWebsite, qrCodeUrl: a.qrCodeUrl, city: a.city, video: a.video || undefined, count: raw && typeof raw === "object" && (raw as any).count != null ? a.count : (dg.creatives ?? a.count),
  }, { fresh: a.fresh });
  return {
    ...describeJob(job), reused,
    message: job.status === "done"
      ? "Already made for these details: show them to the user (creative_status gives the same)."
      : a.video ? "Making the creatives and the video ads in the background (usually 4-8 minutes). Keep going with the brief; check with creative_status. Videos go to Google only through YouTube: when they are ready, share the video links and ask the user to upload them to their YouTube channel as Unlisted and send the YouTube links (youtubeVideoUrls in the brief)."
      : "Making the creatives in the background (usually 1-3 minutes). Keep going with the brief; check with creative_status before the summary. The campaign build uses them by itself.",
  };
}

export const CreativeStatusArgs = z.object({ jobId: z.string().optional(), projectName: z.string().optional() });
export async function creativeStatus(userId: string, raw: unknown) {
  const a = CreativeStatusArgs.parse(raw ?? {});
  const job = await getCreativeJob(userId, { jobId: a.jobId, project: a.projectName });
  if (!job) return { status: "none", message: "No creatives made for this project yet: call creative_make." };
  return describeJob(job);
}

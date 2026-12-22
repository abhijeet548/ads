import { and, eq, inArray } from "drizzle-orm";
import { db, chatFiles, users } from "@workspace/db";
import type { Brief } from "./types.js";

/**
 * Wrong-photo guard: every panel upload used in a brief must belong to this workspace (owner + team),
 * be the right kind (image vs video), and — when the uploader tagged it with a project — be for THIS campaign's project.
 * Files from other websites are allowed (the client's own site), panel uploads are checked strictly.
 */
const words = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 2);

/** True when the tag names this brief's project (all tag words appear in the brief's builder/project/product/business name). */
export function projectMatches(tag: string, brief: Partial<Brief>): boolean {
  const want = words(tag).filter((w) => !["project", "campaign", "the", "for", "photos", "images", "video", "videos"].includes(w));
  if (!want.length) return true;
  const have = new Set(words([brief.builderName, brief.projectName, brief.product, brief.businessName].join(" ")));
  return want.every((w) => have.has(w));
}

/** Stored file name of a panel upload URL (…/uploads/<name>), or null for other websites. */
export function uploadName(url: string): string | null {
  const base = (process.env.PUBLIC_URL ?? "").replace(/\/$/, "");
  try {
    const u = new URL(url);
    const ours = (base && u.origin === new URL(base).origin) || /(^|\.)digitalrubix\.co$/.test(u.hostname);
    const m = ours ? u.pathname.match(/^\/uploads\/([a-z0-9]{32}\.[a-z0-9]{2,5})$/i) : null;
    return m ? m[1] : null;
  } catch { return null; }
}

type Slot = { field: string; url: string; want?: "image" | "video" };

/** Checks panel uploads used anywhere: the team's own, the right kind, tagged with a project, and (with a brief) for THIS project. */
async function checkSlots(userId: string, slots: Slot[], brief?: Partial<Brief>): Promise<string[]> {
  const ours = slots.map((s) => ({ ...s, name: uploadName(s.url) })).filter((s) => s.name);
  if (!ours.length) return [];
  // A team member's uploads and the owner's belong to the same workspace.
  const [me] = await db.select({ owner: users.teamOwnerId }).from(users).where(eq(users.id, userId)).limit(1);
  const workspaceId = me?.owner || userId;
  const team = await db.select({ id: users.id }).from(users).where(eq(users.teamOwnerId, workspaceId));
  const ids = [workspaceId, ...team.map((u) => u.id)];
  const rows = await db.select().from(chatFiles)
    .where(and(inArray(chatFiles.storedName, [...new Set(ours.map((s) => s.name!))]), inArray(chatFiles.userId, ids)));
  const byName = new Map(rows.map((r) => [r.storedName, r]));
  const errors: string[] = [];
  const project = brief ? String(brief.projectName || brief.product || "") : "";
  for (const s of ours) {
    const f = byName.get(s.name!);
    if (!f) { errors.push(`${s.field}: ${s.url} is not one of your team's uploads (deleted, or uploaded by someone else). Upload this project's file again.`); continue; }
    const kind = f.mime.startsWith("video/") ? "video" : f.mime.startsWith("image/") ? "image" : "file";
    if (kind === "file") { errors.push(`${s.field}: "${f.name}" is a document, not a photo or video.`); continue; }
    if (s.want && kind !== s.want) errors.push(`${s.field}: "${f.name}" is a ${kind}, not a${s.want === "image" ? "n image" : " video"}.`);
    if (!f.project) errors.push(`${s.field}: "${f.name}" has no project set, so it is never used in ads. In Library, set its project (pencil button), then try again.`);
    else if (brief && !projectMatches(f.project, brief))
      errors.push(`${s.field}: "${f.name}" was uploaded for "${f.project}", but this campaign is for "${project}". Use this project's own files (or fix the file's project in Library if the tag was wrong).`);
  }
  return errors;
}

/** Every panel-upload link in a campaign brief (photos, square photos, logo, videos). */
export function checkBriefMedia(userId: string, brief: Partial<Brief>): Promise<string[]> {
  return checkSlots(userId, [
    ...(brief.imageUrls ?? []).map((url) => ({ field: "imageUrls", url, want: "image" as const })),
    ...(brief.squareImageUrls ?? []).map((url) => ({ field: "squareImageUrls", url, want: "image" as const })),
    ...(brief.portraitImageUrls ?? []).map((url) => ({ field: "portraitImageUrls", url, want: "image" as const })),
    ...(brief.tallImageUrls ?? []).map((url) => ({ field: "tallImageUrls", url, want: "image" as const })),
    ...(brief.logoUrl ? [{ field: "logoUrl", url: brief.logoUrl, want: "image" as const }] : []),
    ...(brief.videoUrls ?? []).map((url) => ({ field: "videoUrls", url, want: "video" as const })),
    ...(brief.youtubeVideoUrl ? [{ field: "youtubeVideoUrl", url: brief.youtubeVideoUrl, want: "video" as const }] : []),
  ], brief);
}

/** Every panel-upload link anywhere in a tool call's arguments (any platform, any field, nested too). */
export function checkToolMedia(userId: string, args: unknown, brief?: Partial<Brief>): Promise<string[]> {
  const slots: Slot[] = [];
  const typeArg = String((args as { type?: unknown })?.type ?? "").toUpperCase();
  const want = typeArg === "VIDEO" ? "video" as const : typeArg === "IMAGE" ? "image" as const : undefined;
  const walk = (v: unknown, at: string, depth: number) => {
    if (depth > 6 || v == null) return;
    if (typeof v === "string") { if (v.includes("/uploads/")) slots.push({ field: at || "value", url: v.trim(), want }); return; }
    if (Array.isArray(v)) { v.slice(0, 200).forEach((x, i) => walk(x, `${at}[${i}]`, depth + 1)); return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, at ? `${at}.${k}` : k, depth + 1);
  };
  walk(args, "", 0);
  return checkSlots(userId, slots, brief);
}

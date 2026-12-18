import fs from "fs/promises";
import { db, chatFiles } from "@workspace/db";
import { eq } from "drizzle-orm";
import { checkSheet } from "../bulkSheet.js";
import { scopePrompt, type ChatScope } from "./scope.js";
import { filePath } from "./assistant.js";

/** The chat's accounts for the AI, plus (bulk chats) the system's row-by-row check of the sheet. */
export async function scopeContext(userId: string, scope: ChatScope | null): Promise<string> {
  let out = scopePrompt(scope);
  if (scope?.mode !== "bulk" || !scope.bulk) return out;
  try {
    const [f] = await db.select().from(chatFiles).where(eq(chatFiles.id, scope.bulk.fileId)).limit(1);
    const buf = f ? await fs.readFile(filePath(f)) : null;
    if (!f || !buf) return out;
    const { rows, error } = await checkSheet(userId, buf, f.name, f.mime, { mapping: scope.bulk.mapping });
    if (error) return `${out}\nSheet check: ${error}`;
    const lines = rows.slice(0, 150).map((r) => `Row ${r.row} ${r.ok ? "READY" : "NEEDS FIX"}: ${r.summary}${r.errors.length ? ` — ${r.errors.join("; ")}` : ""}`);
    out += `\n\nSHEET CHECK RIGHT NOW (${rows.filter((r) => r.ok).length} ready, ${rows.filter((r) => !r.ok).length} need a fix):\n${lines.join("\n")}${rows.length > 150 ? `\n… ${rows.length - 150} more rows` : ""}
The user submits READY rows with the "Submit ready rows" button above the chat (do not submit them again yourself). For rows that need a fix, explain the fix in plain words; the user corrects the sheet and uploads it again ("New sheet / accounts"). For a "Already in Campaign Factory" row, suggest an edit of that run instead.`;
  } catch { /* the sheet check is extra context only */ }
  return out;
}

import { loadCredentials } from "./src/lib/loadCredentials";
import { importBuckets, startScan } from "./src/agentic/landingTags";
import { pool } from "@workspace/db";
await (loadCredentials as any)();
const WS = "ea86da87-6ecd-4432-982d-252be5936b28";
console.log("IMPORT", JSON.stringify(await importBuckets(WS)).slice(0, 400));
const to = new Date(Date.now() - 8 * 86400_000).toISOString();
const r = await startScan(WS, "panel test (Claude)", "2024-01-01T00:00:00Z", to);
console.log("SCAN", JSON.stringify(r));
for (;;) {
  await new Promise((x) => setTimeout(x, 20000));
  const { rows } = await pool.query(`SELECT status, progress, counts, error FROM landing_tag_scans WHERE id=$1`, [r.id]);
  console.log(new Date().toISOString().slice(11, 19), rows[0].status, rows[0].progress ?? "");
  if (rows[0].status !== "running") { console.log("DONE", JSON.stringify(rows[0].counts), "|", rows[0].error); break; }
}
process.exit(0);

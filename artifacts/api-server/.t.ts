import { loadCredentials } from "./src/lib/loadCredentials";
import { startScan } from "./src/agentic/landingTags";
import { pool } from "@workspace/db";
await (loadCredentials as any)();
const WS = "ea86da87-6ecd-4432-982d-252be5936b28";
const r = await startScan(WS, "panel test (Claude)", "2024-01-01T00:00:00Z", new Date(Date.now() - 8 * 86400_000).toISOString());
console.log("SCAN", JSON.stringify(r));
for (;;) {
  await new Promise((x) => setTimeout(x, 15000));
  const { rows } = await pool.query(`SELECT status, progress, counts, error FROM landing_tag_scans WHERE id=$1`, [r.id]);
  if (rows[0].status !== "running") { console.log("DONE", JSON.stringify(rows[0].counts), "|", rows[0].error); break; }
}
process.exit(0);

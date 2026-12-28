import { loadCredentials } from "./src/lib/loadCredentials"; await (loadCredentials as any)();
const { ensureAccountStatusTable } = await import("./src/agentic/accountHealth");
const { startAppeal, appealDetail } = await import("./src/agentic/appeals");
const { pool } = await import("@workspace/db");
await ensureAccountStatusTable();
const ws = "ea86da87-6ecd-4432-982d-252be5936b28";
const { rows: u } = await pool.query(`SELECT email FROM users WHERE id=$1`, [ws]);
const t0 = Date.now();
const r = await startAppeal(ws, { actorId: ws, email: u[0].email }, "1481807194", "TEST ONLY: Your Google Ads account has been suspended due to a violation of the Circumventing systems policy.");
console.log("start", JSON.stringify(r));
for (let i = 0; i < 100 && r.id; i++) {
  await new Promise((x) => setTimeout(x, 6000));
  const d: any = await appealDetail(ws, ws, r.id);
  if (d.status !== "preparing") {
    console.log("status", d.status, "after", Math.round((Date.now() - t0) / 1000), "s", "| error:", d.error);
    console.log("EVIDENCE", d.evidence.length, JSON.stringify(d.evidence.map((e: any) => `${e.id} ${e.kind} ${e.source}: ${e.text}`)).slice(0, 2500));
    console.log("UNREADABLE", JSON.stringify(d.unreadable));
    console.log("REPORT", JSON.stringify(d.report).slice(0, 4000));
    break;
  }
}
process.exit(0);

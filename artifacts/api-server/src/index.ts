import "./lib/loadEnv.js";
import { ensureApplyTables, startLandingKeeper } from "./agentic/landingApply.js";
import { startAppealFixKeeper } from "./agentic/appealFix.js";
import { loadCredentials } from "./lib/loadCredentials.js";
import { logger } from "./lib/logger.js";
import { runMigrations } from "./lib/migrations.js";
import { seedAdminUsers, seedDemoData } from "./lib/seed.js";
import { seedDefaultPlaybooks } from "./agentic/playbooks/store.js";
import { closeStaleScans, ensureLandingTagTables, startAutoScans } from "./agentic/landingTags.js";
import { syncTeamSettings } from "./agentic/settings.js";
import { seedKnowledge } from "./agentic/knowledge/store.js";
import { startWorkers } from "./agentic/worker.js";

const rawPort = process.env["PORT"] || "8080";
const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

async function main() {
  await loadCredentials();
  await runMigrations();
  await seedAdminUsers();
  await seedDemoData();
  await seedDefaultPlaybooks();
  // Landing page tags: tables, and a scan cut short by a restart is marked failed (only this process runs scans).
  await ensureLandingTagTables().then(closeStaleScans).then(ensureApplyTables).catch((err) => logger.warn({ err }, "Landing page tag tables not ready"));
  // The team's settings (Campaigns → Settings → Team settings) on top of the new default versions.
  await syncTeamSettings({ rematerialize: true }).catch((err) => logger.warn({ err }, "Team settings not applied"));
  await seedKnowledge();
  const { default: app } = await import("./app.js");
  // Only nginx (same server) talks to the app; never expose it on the public interface.
  const host = process.env.HOST ?? "127.0.0.1";
  app.listen(port, host, (err) => {
    if (err) {
      logger.error({ err }, "Error listening on port");
      process.exit(1);
    }
    logger.info({ port, host }, "Server listening");
    if (process.env.AGENTIC_WORKERS_IN_API !== "false") { startWorkers(); startLandingKeeper(); startAutoScans(); startAppealFixKeeper(); }
  });
}

main().catch((err) => {
  logger.error({ err }, "Fatal startup error");
  process.exit(1);
});

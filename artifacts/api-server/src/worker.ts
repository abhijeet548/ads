/**
 * Standalone agent worker process (no HTTP). Scale horizontally by running more of these:
 *   pnpm --filter @workspace/api-server run worker
 */
import "./lib/loadEnv.js";
import { loadCredentials } from "./lib/loadCredentials.js";
import { runMigrations } from "./lib/migrations.js";
import { seedDefaultPlaybooks } from "./agentic/playbooks/store.js";
import { syncTeamSettings } from "./agentic/settings.js";
import { seedKnowledge } from "./agentic/knowledge/store.js";
import { startWorkers, stopWorkers } from "./agentic/worker.js";
import { logger } from "./lib/logger.js";

async function main() {
  await loadCredentials();
  await runMigrations();
  await seedDefaultPlaybooks();
  // The team's settings (Campaigns → Settings → Team settings) on top of the new default versions.
  await syncTeamSettings({ rematerialize: true }).catch((err) => logger.warn({ err }, "Team settings not applied"));
  await seedKnowledge();
  startWorkers();
  const stop = () => { stopWorkers(); setTimeout(() => process.exit(0), 3000); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main().catch((err) => {
  logger.error({ err }, "Worker failed to start");
  process.exit(1);
});

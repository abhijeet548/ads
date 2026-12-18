import "./lib/loadEnv.js";
import { loadCredentials } from "./lib/loadCredentials.js";
import { logger } from "./lib/logger.js";
import { runMigrations } from "./lib/migrations.js";
import { seedAdminUsers, seedDemoData } from "./lib/seed.js";
import { seedDefaultPlaybooks } from "./agentic/playbooks/store.js";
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
    if (process.env.AGENTIC_WORKERS_IN_API !== "false") startWorkers();
  });
}

main().catch((err) => {
  logger.error({ err }, "Fatal startup error");
  process.exit(1);
});

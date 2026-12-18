import { AsyncLocalStorage } from "node:async_hooks";
import { pool } from "@workspace/db";

/**
 * One writer at a time per workspace for "check, then save" steps (duplicate checks + creating runs, one open
 * change per campaign, review decisions). Two team members clicking at the same moment are handled one after the
 * other, so the second sees what the first saved. Postgres advisory lock: also safe across processes. Re-entrant.
 */
const held = new AsyncLocalStorage<Set<string>>();

export async function withWorkspaceLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const mine = held.getStore();
  if (mine?.has(userId)) return fn();
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock(hashtext($1))", [`drx-ws:${userId}`]);
    try {
      return await held.run(new Set([...(mine ?? []), userId]), fn);
    } finally {
      await client.query("select pg_advisory_unlock(hashtext($1))", [`drx-ws:${userId}`]).catch(() => {});
    }
  } finally { client.release(); }
}

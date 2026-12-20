import type { Pool, PoolClient } from "pg";

export const READINESS_QUERY_TIMEOUT_MS = 1000;

// Acquisition uses the pool's 5000ms timeout. Coalesce concurrent probes to
// bound waiters; never cache completed results, so recovery is checked afresh.
export function createReadinessCheck(pool: Pick<Pool, "connect">): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  async function check(): Promise<boolean> {
    let client: PoolClient | undefined;
    let failed = true;
    try {
      client = await pool.connect();
      // pg supports this per-query option; @types/pg omits it from QueryConfig.
      const query = {
        text: "SELECT 1 AS ready",
        query_timeout: READINESS_QUERY_TIMEOUT_MS,
      };
      const result = await client.query<{ ready: number }>(query);
      failed = result.rows.length !== 1 || result.rows[0]?.ready !== 1;
      return !failed;
    } catch {
      return false;
    } finally {
      // pg query_timeout does not cancel active SQL. Discard failed connections.
      client?.release(failed);
    }
  }
  return () => (pending ??= check().finally(() => { pending = undefined; }));
}

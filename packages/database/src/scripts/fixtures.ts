import type { Client } from "pg";
import { fixture } from "../seed/fixtures.js";
import { assertIdentity, assertReset, type Options } from "./target-guard.js";

export async function manageFixtures(client: Pick<Client, "query">, options: Options, operation: "seed" | "reset") {
  if (operation === "reset") assertReset(options);
  const expected = fixture(options.target);
  await client.query(options.dryRun ? "BEGIN READ ONLY" : "BEGIN");
  try {
    // Same bigint key as migrations; session and transaction locks conflict.
    // Even read-only dry-runs must not race a schema migration.
    const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_xact_lock(71010808) AS locked");
    if (lock.rows[0]?.locked !== true) throw new Error("Another database lifecycle operation is active.");
    await assertIdentity(client, options.target);
    const existing = await client.query<{ value: string }>("SELECT value FROM public.foundation_metadata WHERE key = $1", [expected.key]);
    // Refuse collisions rather than overwrite metadata not matching our fixture.
    if (existing.rows.some((row) => row.value !== expected.value)) throw new Error("Reserved fixture key has incompatible data.");
    let changed = 0;
    if (!options.dryRun) {
      if (operation === "seed") {
        const result = await client.query("INSERT INTO public.foundation_metadata (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [expected.key, expected.value]);
        changed = result.rowCount ?? 0;
        const current = await client.query<{ value: string }>("SELECT value FROM public.foundation_metadata WHERE key = $1", [expected.key]);
        if (current.rows.length !== 1 || current.rows[0]?.value !== expected.value) throw new Error("Fixture conflict.");
      } else {
        const result = await client.query("DELETE FROM public.foundation_metadata WHERE key = $1 AND value = $2", [expected.key, expected.value]);
        changed = result.rowCount ?? 0;
      }
    }
    await client.query(options.dryRun ? "ROLLBACK" : "COMMIT");
    return { changed, matched: existing.rows.length, dryRun: options.dryRun };
  } catch {
    await client.query("ROLLBACK");
    throw new Error("Fixture transaction failed.");
  }
}

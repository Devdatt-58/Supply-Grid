import { withLocalClient } from "./connection.js";
import { manageFixtures } from "./fixtures.js";
import { applyMigrations } from "./migrations.js";
import { parseOptions } from "./target-guard.js";

export async function run(args: readonly string[], env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const [operation, ...flags] = args;
  if (operation !== "migrate" && operation !== "seed" && operation !== "reset") throw new Error("Unknown lifecycle operation.");
  const options = parseOptions(flags, operation);
  const result = await withLocalClient(options.target, env, async (client) => {
    if (operation === "migrate") { await applyMigrations(client, options.target); return { migrated: true }; }
    return manageFixtures(client, options, operation);
  });
  console.log(JSON.stringify({ ok: true, operation, target: options.target, ...result }));
}

if (require.main === module) {
  void run(process.argv.slice(2), process.env).catch(() => {
    console.error("Database lifecycle operation failed. Verify configuration, identity and database state before retrying. Sensitive diagnostics withheld.");
    process.exitCode = 1;
  });
}

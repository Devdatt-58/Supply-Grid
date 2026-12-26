import { lstatSync, realpathSync } from "node:fs";
import { dirname, relative, isAbsolute } from "node:path";
import { Client } from "pg";
import { readPasswordFile } from "../config.js";
import { assertIdentity, lifecycleConfig, repositoryRoot, type Target } from "./target-guard.js";

export function assertLifecyclePasswordFile(passwordFile: string): void {
  const real = realpathSync(passwordFile);
  const rel = relative(realpathSync(repositoryRoot), real);
  if (!rel || (!rel.startsWith("..\\") && !rel.startsWith("../") && !isAbsolute(rel))) throw new Error("Credential alias refused.");
  for (let path = passwordFile; ; path = dirname(path)) {
    if (lstatSync(path).isSymbolicLink()) throw new Error("Credential redirection refused.");
    if (dirname(path) === path) break;
  }
  const stat = lstatSync(passwordFile);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error("Credential identity refused.");
}

export function openLifecycleClient(target: Target, env: Readonly<Record<string, string | undefined>>, runtime = false): Client {
  const config = lifecycleConfig(target, env, runtime);
  assertLifecyclePasswordFile(config.passwordFile);
  const client = new Client({
    host: config.host, port: config.port, database: config.database, user: config.user,
    password: readPasswordFile(config.passwordFile), ssl: false,
    connectionTimeoutMillis: 5000, query_timeout: 10000, statement_timeout: 5000,
    lock_timeout: 3000, idle_in_transaction_session_timeout: 10000,
    application_name: "supplygrid-foundation-lifecycle",
  });
  // Queries reject through their promises; never print asynchronous raw errors.
  client.on("error", () => {});
  return client;
}

export async function withLocalClient<T>(target: Target, env: Readonly<Record<string, string | undefined>>,
  work: (client: Client) => Promise<T>, runtime = false): Promise<T> {
  const client = openLifecycleClient(target, env, runtime);
  try {
    await client.connect();
    await assertIdentity(client, target, runtime);
    return await work(client);
  } finally {
    await client.end();
  }
}

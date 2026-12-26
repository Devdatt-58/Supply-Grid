import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";

export const migrationsFolder = resolve(__dirname, "../../migrations");
export const spikeMigrationsFolder = resolve(__dirname, "../../spike/f02-01/migrations");
export const reviewedHash = "e977de678237f7d4b786300fff1f1f6214c26e9d6ac5b8621ba75652e946cb99";
export const reviewedTimestamp = 1797739329298;

const foundation = { name: "0000_initial_foundation.sql", hash: reviewedHash, timestamp: reviewedTimestamp };
const authSpike = {
  name: "0001_f02_01_spike_auth.sql",
  hash: "1fae07e870bd50dd156c0f35d874f53255ab382d3a33de31ff0dfdf7ac0ddb80",
  timestamp: 1797827735042,
};
const applicationAuth = {
  name: "0001_f02_02_auth.sql",
  hash: "0f69e6181df5f03affe2369186fc5ef11872bc68fd98a2b32a3504621441c4a0",
  timestamp: 1797830577416,
};

export type MigrationPlan = "foundation" | "application" | "spike";

export function assertReviewedMigration(plan: MigrationPlan = "application") {
  const expected = plan === "spike" ? [foundation, authSpike] : [foundation, applicationAuth];
  const folder = plan === "spike" ? spikeMigrationsFolder : migrationsFolder;
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith(".sql")).sort(), expected.map(({ name }) => name));
  assert.deepEqual(JSON.parse(readFileSync(resolve(folder, "meta/_journal.json"), "utf8")), {
    version: "7", dialect: "postgresql", entries: expected.map(({ name, timestamp }, idx) => ({
      idx, version: "7", when: timestamp, tag: name.slice(0, -4), breakpoints: true,
    })),
  });
  assert.deepEqual(readMigrationFiles({ migrationsFolder: folder }).map(({ hash, folderMillis }) =>
    ({ hash, timestamp: folderMillis })), expected.map(({ hash, timestamp }) => ({ hash, timestamp })));
  const history = plan === "foundation" ? [foundation] : expected;
  return history.map(({ hash, timestamp }) => ({ hash, created_at: String(timestamp) }));
}

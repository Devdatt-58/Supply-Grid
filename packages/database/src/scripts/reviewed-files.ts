import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

const organizations = {
  name: "0002_f03_organizations.sql",
  hash: "53d8c5003b3e77551a31354c338df101afd21d2519b4ffc9e7683696984b57b7",
  timestamp: 1798312903982,
};

const settingsAudit = {
  name: "0003_f03_settings_audit.sql",
  hash: "e08e6363df8b8cd6a5cdcc8b95c80e68b459960bdc9b2df0e58b2d6a16735d28",
  timestamp: 1798314175825,
};

const sessionRevalidation = {
  name: "0004_f03_session_revalidation.sql",
  hash: "5a0457499ff8b92eb7584264c36953c546a55d6580c2e1706fa789d4e3de5ec8",
  timestamp: 1798317312610,
};

const transferSessionGuard = {
  name: "0005_f03_transfer_session_guard.sql",
  hash: "a7e4e9748f9f211c720831afc5f1a3e05473dc300b916e745b1cee5a3b973734",
  timestamp: 1798317746185,
};

const employees = {
  name: "0006_f04_employees.sql",
  hash: "2d01ebda72647fbb03ea9c570ce8b9eee8e09688dcbff3bc1db687a483bfda1e",
  timestamp: 1798361464853,
};

const catalogMasters = {
  name: "0007_f05_catalog_masters.sql",
  hash: "b620821a7da136c97699fa716decda893de325b61a83cc09afaf41d8a1cdd6bd",
  timestamp: 1798380672072,
};

const products = { name: "0008_f05_products.sql", hash: "ecfd0ff3b5a9dcb598acd97769d15b9576291146e7d246f958dafda22f9ddc5b", timestamp: 1798385170464 };
const warehouses = { name: "0009_f06_warehouses.sql", hash: "de73127711c15b702717624342108a5d8c3a18e6f57e556bc191c7776b4a2597", timestamp: 1798400204926 };
const inventory = { name: "0010_f07_inventory.sql", hash: "e2d3a2ce67ca1c51270f4265f475544e413c908b89440207c542ef965983a295", timestamp: 1798422104308 };
const suppliers = { name: "0011_f08_suppliers.sql", hash: "fbc151903a1cc8acae03e2f6017f880d6f8c717c27c71a448a24a97c3042c57c", timestamp: 1798449609183 };
const procurement = { name: "0012_f09_procurement.sql", hash: "25cd4482c457f53945d5f20fdfc749c053e4aa7fd48821ef53c135ec14d9be5a", timestamp: 1798452082799 };
const customers = { name: "0013_f10_customers.sql", hash: "7926a2855b4a6e21be4282655d84b9b17bec11a00c59611dd81722e8073de109", timestamp: 1798468391588 };
const sales = { name: "0014_f10_sales.sql", hash: "065b60bce4e6878a6760dbf73f5fbc4dc684659bc70a792a591f87bc3beaf7c5", timestamp: 1798468820950 };
const fulfillment = { name: "0015_f10_sales_reservations.sql", hash: "c727ad64ea8662bc5d32a9b3392a897e89d24f994ce9a1e1ffb09dee5745ca35", timestamp: 1798469211682 };
const returns = { name: "0016_f10_sales_returns.sql", hash: "5255e95054efcd2647656619fa6831046300d8d7eefeff87cafb993d6464c81c", timestamp: 1798469957633 };

const transfers = { name: "0017_f11_stock_transfers.sql", hash: "18701aab538d730b5383162ec8f99aab5b39cdfd1ebfabecda27ddcb5860f0b4", timestamp: 1798471657975 };

export type MigrationPlan = "foundation" | "auth" | "tenancy-base" | "tenancy-audit" | "tenancy-session" | "tenancy" |
  "employees" | "masters" | "products" | "warehouses" | "inventory" | "suppliers" | "procurement" | "customers" | "sales" | "fulfillment" | "returns" | "application" | "spike";

export function assertReviewedMigration(plan: MigrationPlan = "application") {
  const expected = plan === "spike" ? [foundation, authSpike] :
    [foundation, applicationAuth, organizations, settingsAudit, sessionRevalidation, transferSessionGuard, employees, catalogMasters, products, warehouses, inventory, suppliers, procurement, customers, sales, fulfillment, returns, transfers];
  const folder = plan === "spike" ? spikeMigrationsFolder : migrationsFolder;
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith(".sql")).sort(), expected.map(({ name }) => name));
  assert.deepEqual(JSON.parse(readFileSync(resolve(folder, "meta/_journal.json"), "utf8")), {
    version: "7", dialect: "postgresql", entries: expected.map(({ name, timestamp }, idx) => ({
      idx, version: "7", when: timestamp, tag: name.slice(0, -4), breakpoints: true,
    })),
  });
  assert.deepEqual(readMigrationFiles({ migrationsFolder: folder }).map(({ hash, folderMillis }) =>
    ({ hash, timestamp: folderMillis })), expected.map(({ hash, timestamp }) => ({ hash, timestamp })));
  if (plan !== "spike") {
    for (const [snapshot, hash] of [
      ["0011_snapshot.json", "7fb3b5f31cd580b7f4dcfed31866252cdddfaf4096bc6155c3fd580cb2413968"],
      ["0012_snapshot.json", "7bf6fe98c385eb718867362767da043252424261f2db7df7214814fd7cfb0e99"],
      ["0013_snapshot.json", "efa1c161cc142803dcc51212b73467a8e29a891e1a22f85298a8b682f855dfdf"],
      ["0014_snapshot.json", "cf84584fc1bcebd3d9dc0ec0df828e6e45c9b77e1b97d1afcca8b7e73a5735a3"],
      ["0015_snapshot.json", "c4e5483ef046fd17da3d8282d8f69f0728ab31a61c64e630f891810e554da4b4"],
      ["0016_snapshot.json", "d8a258543c35bf72dc48a483e54257cb99d3ba895c9ae931cd4b8b287fd4a943"],
      ["0017_snapshot.json", "4cbe272cb8a21a1cb1e6430968daf5f94262fa17f92984e3a6fa5ae27ac55793"],
    ] as const) {
      const bytes = readFileSync(resolve(folder, "meta", snapshot));
      assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, "Reviewed commercial snapshot drift");
    }
  }
  const applied = { foundation: 1, auth: 2, "tenancy-base": 3, "tenancy-audit": 4, "tenancy-session": 5, tenancy: 6,
    employees: 7, masters: 8, products: 9, warehouses: 10, inventory: 11, suppliers: 12, procurement: 13, customers: 14,
    sales: 15, fulfillment: 16, returns: 17, application: 18, spike: 2 }[plan];
  const history = expected.slice(0, applied);
  return history.map(({ hash, timestamp }) => ({ hash, created_at: String(timestamp) }));
}

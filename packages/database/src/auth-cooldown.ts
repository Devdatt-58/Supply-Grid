import { lt } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Database } from "./client.js";
import { auth_rate_limits as limits } from "./schema/auth.js";

export async function claimVerificationEmail(db: Database, key: string): Promise<boolean> {
  const now = Date.now();
  const claimed = await db.insert(limits).values({ id: randomUUID(), key, count: 1, lastRequest: now })
    .onConflictDoUpdate({
      target: limits.key,
      set: { count: 1, lastRequest: now },
      setWhere: lt(limits.lastRequest, now - 60_000),
    }).returning({ id: limits.id });
  return claimed.length === 1;
}

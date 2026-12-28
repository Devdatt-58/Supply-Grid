import { sql } from "drizzle-orm";
import { setTimeout as delay } from "node:timers/promises";
import type { TenantTransaction } from "./tenant.js";

export type InventoryView = "balances" | "low-stock" | "batches" | "expiring" | "movements" | "reservations" | "adjustments" | "reconciliation";
export type InventoryCommand = "opening" | "preview" | "confirm" | "request" | "approve" | "reject" | "policy" | "delegate";
type ReservationCommand = "reserve" | "release" | "consume" | "expire";

export async function readInventory({ tx, context }: TenantTransaction, view: InventoryView, filters: object) {
  const result = await tx.execute<{ data: unknown }>(sql`SELECT public.f07_read(
    ${context.organizationId}::uuid,${context.sessionId},${view},${filters}::jsonb) AS data`);
  return result.rows[0]?.data;
}

async function write({ tx, context }: TenantTransaction, command: InventoryCommand | ReservationCommand, input: object, key: string | null, requestId: string) {
  const result = await tx.execute<{ data: unknown }>(sql`SELECT public.f07_write(${context.organizationId}::uuid,
    ${context.sessionId},${command},${input}::jsonb,${key},${requestId}) AS data`);
  return result.rows[0]?.data;
}

export function writeInventory(scope: TenantTransaction, command: InventoryCommand, input: object, key: string | null, requestId: string) {
  return write(scope, command, input, key, requestId);
}

/** The reviewed database gate requires the isolated test identity and a verified fixture owner. */
export function runInventoryReservation(scope: TenantTransaction, command: ReservationCommand, input: object, key: string, requestId: string) {
  return write(scope, command, input, key, requestId);
}

export function inventoryErrorCode(error: unknown) {
  const cause = error instanceof Error && error.cause ? error.cause : error;
  return typeof cause === "object" && cause && "code" in cause ? cause.code : undefined;
}

/** The callback owns the complete transaction, including any future business-document changes. */
export async function retryInventoryTransaction<T>(transaction: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await transaction();
    } catch (error) {
      const code = inventoryErrorCode(error);
      if (attempt >= 2 || (code !== "40P01" && code !== "40001")) throw error;
      await delay(8 * 2 ** attempt + Math.floor(Math.random() * 8));
    }
  }
}

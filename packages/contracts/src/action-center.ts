import { z } from "zod";
import { decisionKindSchema, decisionRecordSchema } from "./decisions.js";

const id = z.uuid();
const instant = z.iso.datetime({ offset: true });
const version = z.number().int().min(1).max(2147483646);
const count = z.string().regex(/^\d+$/);
const reason = z.string().trim().min(1).max(400).regex(/^[^\p{Cc}]+$/u);
const command = z.strictObject({ version, reason });

export const actionCenterStatus = z.enum(["pending", "approved", "rejected", "snoozed", "executed", "expired", "superseded"]);
export const recommendationCommand = z.enum(["approve", "reject", "modify", "snooze", "execute"]);
export const recommendationCommandSchemas = {
  approve: command,
  reject: command,
  modify: command.extend({ quantity: z.string().regex(/^[1-9]\d{0,18}$/).refine(value => BigInt(value) <= 9223372036854775807n) }),
  snooze: command.extend({ until: instant }),
  execute: command,
} satisfies Record<z.infer<typeof recommendationCommand>, z.ZodType>;

export const actionCenterQuery = z.strictObject({
  warehouseId: id.optional(), kind: decisionKindSchema.optional(), status: actionCenterStatus.optional(),
  priority: z.enum(["1", "2", "3", "4"]).optional(), search: z.string().trim().max(100).optional(),
  after: id.optional(), limit: z.coerce.number().int().min(1).max(50).optional(),
});

export const actionCenterItem = z.strictObject({
  id, kind: decisionKindSchema, priority: z.number().int().min(1).max(4),
  warehouseId: id, sourceWarehouseId: id.nullable(), variantId: id, warehouse: z.string(), sku: z.string(), product: z.string(),
  status: actionCenterStatus, explanation: z.string(), createdAt: instant, expiresAt: instant,
});

export const actionCenterPage = z.strictObject({ items: actionCenterItem.array().max(50), nextCursor: id.nullable() });
export const actionCenterSummary = z.partialRecord(actionCenterStatus, count);
export const recommendationOutcome = z.strictObject({
  kind: z.enum(["purchase", "transfer"]), id, status: z.string(), quantity: count, fulfilled: count,
  linkedAt: instant, observedAt: instant,
}).nullable();

export const actionCenterDetail = z.strictObject({
  item: decisionRecordSchema, warehouseId: id, variantId: id, status: actionCenterStatus, version,
  runId: id, algorithmVersion: z.number().int().positive(), businessDate: z.iso.date(), quantity: count.nullable(),
  snoozedUntil: instant.nullable(), statusAt: instant.nullable(), canReview: z.boolean(), canExecute: z.boolean(),
  history: z.strictObject({ action: recommendationCommand, version, priorStatus: actionCenterStatus, actorId: id,
    at: instant, reason: z.string().nullable(), quantity: count.nullable(), snoozedUntil: instant.nullable() }).array().max(100),
  outcome: recommendationOutcome,
});

export const recommendationCommandResult = z.strictObject({ status: actionCenterStatus, version, outcome: recommendationOutcome });
export type ActionCenterQuery = z.infer<typeof actionCenterQuery>;
export type ActionCenterStatus = z.infer<typeof actionCenterStatus>;
export type RecommendationCommand = z.infer<typeof recommendationCommand>;

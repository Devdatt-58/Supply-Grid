import {
  apiSuccessSchema, csvHeadersSchema, inventoryAdjustmentSchema, inventoryBatchSchema, inventoryMovementSchema,
  inventoryOperationSchema, inventoryPageSchema, inventoryReconciliationSchema, inventoryReservationSchema,
  inventoryStockSchema, openingStockPreviewSchema,
} from "@supplygrid/contracts";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { ApiClientError, requestApi } from "@/lib/api-client";

export const inventoryKey = (viewer: string, org: string) => [...workspaceDataKey(viewer, org), "inventory"] as const;
const base = (org: string) => `/api/v1/organizations/${org}/inventory` as const;

export const inventorySchemas = {
  balances: inventoryPageSchema(inventoryStockSchema), "low-stock": inventoryPageSchema(inventoryStockSchema),
  batches: inventoryPageSchema(inventoryBatchSchema), expiring: inventoryPageSchema(inventoryBatchSchema),
  movements: inventoryPageSchema(inventoryMovementSchema), reservations: inventoryPageSchema(inventoryReservationSchema),
  adjustments: inventoryPageSchema(inventoryAdjustmentSchema), reconciliation: inventoryPageSchema(inventoryReconciliationSchema),
};
export type InventoryViewName = keyof typeof inventorySchemas;
type StockPage = ReturnType<(typeof inventorySchemas)[InventoryViewName]["parse"]>;

export async function fetchInventory(org: string, view: InventoryViewName, filters: Record<string, string>,
  signal: AbortSignal, variantDetail?: string): Promise<StockPage> {
  const params = new URLSearchParams();
  for (const [field, value] of Object.entries(filters)) if (value) params.set(field, value);
  const route = variantDetail ? `variants/${variantDetail}` : view;
  return (await requestApi<{ data: StockPage }>(`${base(org)}/${route}?${params}`,
    apiSuccessSchema(inventorySchemas[view]), { signal })).data;
}

export async function inventoryCommand(org: string, action: string, input: object, key: string, method = "POST") {
  return (await requestApi(`${base(org)}/${action}`, apiSuccessSchema(inventoryOperationSchema), {
    method, body: JSON.stringify(input), headers: { "Content-Type": "application/json", "Idempotency-Key": key },
  })).data;
}

function csvRequest(file: File, fields: Record<string, string>) {
  const body = new FormData();
  body.set("file", file);
  for (const [field, value] of Object.entries(fields)) body.set(field, value);
  return { method: "POST", body, timeoutMs: 30_000 };
}

export async function inventoryCsvHeaders(org: string, file: File) {
  return (await requestApi(`${base(org)}/opening-stock/imports`, apiSuccessSchema(csvHeadersSchema), csvRequest(file, {}))).data;
}

export async function inventoryCsvPreview(org: string, file: File, fields: Record<string, string>) {
  return (await requestApi(`${base(org)}/opening-stock/imports`, apiSuccessSchema(openingStockPreviewSchema),
    csvRequest(file, fields))).data;
}

export function inventoryError(error: unknown) {
  if (error instanceof ApiClientError) {
    if (error.code === "NOT_FOUND" || error.code === "FORBIDDEN") return "This stock action or record is unavailable with your current access.";
    if (error.code === "VERSION_CONFLICT") return "Stock changed while you were working. Reload the record and check the new quantity.";
    return error.publicMessage ?? "The inventory request could not be completed.";
  }
  return error instanceof Error ? error.message : "The inventory request could not be completed.";
}

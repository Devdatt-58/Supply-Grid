import {
  apiSuccessSchema, barcodeLookupSchema, csvHeadersSchema, csvImportResultSchema, csvPreviewSchema, productDetailSchema,
  productListSchema, productReferenceSchema, variantViewSchema, type CsvMapping, type ProductFilters,
} from "@supplygrid/contracts";
import { ApiClientError, requestApi } from "@/lib/api-client";
import { catalogError } from "./catalog-api";

const base = (id: string) => `/api/v1/organizations/${id}` as const;
const json = (method: "POST" | "PATCH", value: unknown, key?: string) => ({ method,
  headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, body: JSON.stringify(value) });

export async function listProducts(org: string, filters: ProductFilters, cursor: string, signal: AbortSignal) {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) query.set(name, value);
  if (cursor) query.set("cursor", cursor);
  return (await requestApi(`${base(org)}/products?${query}`, apiSuccessSchema(productListSchema), { signal })).data;
}

export async function readProduct(org: string, id: string, after: string, signal: AbortSignal) {
  return (await requestApi(`${base(org)}/products/${id}${after ? `?after=${after}` : ""}`, apiSuccessSchema(productDetailSchema), { signal })).data;
}

export async function readVariant(org: string, id: string, signal: AbortSignal) {
  return (await requestApi(`${base(org)}/variants/${id}`, apiSuccessSchema(variantViewSchema), { signal })).data;
}

export async function productCommand(org: string, path: string, method: "POST" | "PATCH", value: unknown, key?: string) {
  return (await requestApi(`${base(org)}/${path}`, apiSuccessSchema(productReferenceSchema), json(method, value, key))).data;
}

export async function barcodeLookup(org: string, barcode: string, signal: AbortSignal) {
  return (await requestApi(`${base(org)}/products/barcode/${encodeURIComponent(barcode)}`, apiSuccessSchema(barcodeLookupSchema), { signal })).data;
}

function upload(file: File, mapping?: CsvMapping, currency?: string) {
  const body = new FormData();
  body.set("file", file);
  if (mapping) body.set("mapping", JSON.stringify(mapping));
  if (currency) body.set("currency", currency);
  return { method: "POST", body, timeoutMs: 30_000 };
}

export async function readCsvHeader(org: string, file: File) {
  return (await requestApi(`${base(org)}/imports`, apiSuccessSchema(csvHeadersSchema), upload(file))).data;
}

export async function previewCsv(org: string, file: File, mapping: CsvMapping, currency: string) {
  return (await requestApi(`${base(org)}/imports`, apiSuccessSchema(csvPreviewSchema), upload(file, mapping, currency))).data;
}

export async function confirmCsv(org: string, id: string) {
  return (await requestApi(`${base(org)}/imports/${id}/confirm`, apiSuccessSchema(csvImportResultSchema), { method: "POST", timeoutMs: 30_000 })).data;
}

export async function downloadCsv(org: string, filters: ProductFilters, includePurchasePrice: boolean) {
  const response = await fetch(`${base(org)}/exports`, { ...json("POST", { filters, includePurchasePrice }),
    credentials: "same-origin", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (body?.error?.code === "CATALOG_EXPORT_LIMIT") throw new Error("Narrow the filters to export up to 10,000 SKUs and 8 MiB.");
    throw new Error("The catalog export is unavailable.");
  }
  if (!response.headers.get("content-type")?.startsWith("text/csv")) throw new Error("The export response was invalid.");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "supplygrid-catalog.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function productError(error: unknown) {
  if (error instanceof ApiClientError) {
    switch (error.code) {
      case "DUPLICATE_SKU": return "That SKU is already reserved.";
      case "DUPLICATE_BARCODE": return "That barcode is reserved for another SKU.";
      case "CATALOG_CURRENCY_LOCKED": return "Refresh the workspace currency before saving prices.";
      case "CATALOG_PREVIEW_STALE": return "The catalog changed since this preview. Validate the file again.";
      case "RATE_LIMITED": return "The workspace import limit was reached. Try again after a preview expires.";
      case "IDEMPOTENCY_KEY_CONFLICT": return "This product request has already been used with different details.";
      case "VALIDATION_ERROR": return error.publicMessage ?? "Check the supplied fields and file format.";
      case "DOMAIN_INPUT_ERROR": return "Check the catalog values and exact unit conversion.";
      case "CONFLICT": return "The current product or variant state prevents this change.";
    }
  }
  return catalogError(error);
}

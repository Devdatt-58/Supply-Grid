
import { apiSuccessSchema, forecastViewSchema, jobStatusSchema, type forecastRequestSchema, type historicalPreviewSchema } from "@supplygrid/contracts";
import { requestApi } from "@/lib/api-client";

const root = (org: string) => `/api/v1/organizations/${org}` as const;

export async function viewForecast(org: string, input: ReturnType<typeof forecastRequestSchema.parse>, signal: AbortSignal) {
  const query = new URLSearchParams({ ...input, horizon: String(input.horizon) });
  return (await requestApi(`${root(org)}/forecasts?${query}`, apiSuccessSchema(forecastViewSchema), { signal })).data;
}

async function submit(org: string, path: string, body: object, key?: string) {
  return (await requestApi(`${root(org)}/${path}`, apiSuccessSchema(jobStatusSchema), {
    method: "POST", headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: JSON.stringify(body),
  })).data;
}

export function runForecast(org: string, input: ReturnType<typeof forecastRequestSchema.parse>, key: string) {
  return submit(org, "forecast-runs", input, key);
}

export function previewHistorical(org: string, input: ReturnType<typeof historicalPreviewSchema.parse>, key: string) {
  return submit(org, "imports/demand-preview-jobs", input, key);
}

export function confirmHistorical(org: string, previewJobId: string) {
  return submit(org, "imports/demand-confirmation-jobs", { previewJobId });
}

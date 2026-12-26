import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { accountSummarySchema, apiSuccessSchema, type AccountSummary } from "@supplygrid/contracts";

export async function fetchAccountApi(path: `/api/v1/${string}`) {
  const cookie = (await headers()).get("cookie");
  if (!cookie) redirect("/login");
  const internal = process.env.API_INTERNAL_ORIGIN ??
    (process.env.NODE_ENV === "development" ? process.env.API_DEV_ORIGIN ?? "http://127.0.0.1:4000" : "");
  const origin = URL.parse(internal);
  if (!origin || origin.origin !== internal || !["http:", "https:"].includes(origin.protocol)) {
    throw new Error("The server-side API origin is unavailable.");
  }
  const response = await fetch(new URL(path, origin), {
    headers: { Cookie: cookie, Accept: "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (response.status === 401) redirect("/login");
  return response;
}

export const requireAccount = cache(async (): Promise<AccountSummary> => {
  const response = await fetchAccountApi("/api/v1/users/me");
  if (!response.ok) throw new Error("The account service is unavailable.");
  const result = apiSuccessSchema(accountSummarySchema).safeParse(await response.json());
  if (!result.success) throw new Error("The account service returned an invalid profile.");
  return result.data.data;
});

import {
  apiErrorSchema,
  liveSchema,
  requestIdHeader,
  requestIdSchema,
  unavailableSchema,
  authSuccessSchema,
  type ApiErrorCode,
} from "@supplygrid/contracts";

type Decoder<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

type ErrorKind = "http" | "network" | "timeout" | "invalid-response";

export class ApiClientError extends Error {
  readonly kind: ErrorKind;
  readonly status?: number;
  readonly code?: ApiErrorCode;
  readonly requestId?: string;
  readonly publicMessage?: string;

  constructor(
    kind: ErrorKind,
    status?: number,
    code?: ApiErrorCode,
    requestId?: string,
    publicMessage?: string,
  ) {
    super("The API request failed.");
    this.name = "ApiClientError";
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.publicMessage = publicMessage;
  }
}

type ClientOptions = Omit<RequestInit, "signal" | "credentials" | "cache" | "redirect"> & {
  signal?: AbortSignal;
  timeoutMs?: number;
};

async function apiFetch(path: `/api/v1/${string}`, options: ClientOptions = {}) {
  const { signal, timeoutMs = 8_000, ...init } = options;
  const base = "http://supplygrid.invalid";
  const url = new URL(path, base);
  if (url.origin !== base || !url.pathname.startsWith("/api/v1/") || url.hash) {
    throw new TypeError("Expected a same-origin API path.");
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  try {
    const response = await fetch(url.pathname + url.search, {
      ...init, headers, credentials: "same-origin", cache: "no-store", redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const requestId = requestIdSchema.safeParse(response.headers.get(requestIdHeader));
    const isJson = /^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "");
    let body: unknown;
    if (isJson) {
      try {
        body = await response.json();
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    return { response, body, requestId: requestId.data };
  } catch {
    if (signal?.aborted) throw signal.reason;
    throw new ApiClientError(timeout.aborted ? "timeout" : "network");
  }
}

export async function requestApi<T>(
  path: `/api/v1/${string}`,
  schema: Decoder<T>,
  options?: ClientOptions,
): Promise<T> {
  const { response, body, requestId } = await apiFetch(path, options);
  if (!response.ok) {
    const failure = apiErrorSchema.safeParse(body);
    throw new ApiClientError("http", response.status, failure.data?.error.code, requestId, failure.data?.error.message);
  }
  const result = schema.safeParse(body);
  if (!result.success) throw new ApiClientError("invalid-response", response.status, undefined, requestId);
  return result.data;
}

export class AuthRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super("The authentication request failed.");
    this.status = status;
    this.code = code;
  }
}

export async function submitAuth(path: string, values: object): Promise<void> {
  const { response, body } = await apiFetch(`/api/v1/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(values),
  });
  if (response.ok && authSuccessSchema.safeParse(body).success) return;
  const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : "";
  throw new AuthRequestError(response.status, code);
}

export type ServiceStatus = { database: "ready" | "unavailable" };

export async function getServiceStatus(signal: AbortSignal): Promise<ServiceStatus> {
  const { response, body, requestId } = await apiFetch("/api/v1/health/ready", { signal });
  if (response.status === 200 && liveSchema.safeParse(body).success) return { database: "ready" };
  if (response.status === 503 && unavailableSchema.safeParse(body).success) return { database: "unavailable" };
  throw new ApiClientError(response.ok ? "invalid-response" : "http", response.status, undefined, requestId);
}

// Used only for the GET readiness query. Mutations are never retried by the client.
export function retryServiceStatus(failureCount: number, error: unknown): boolean {
  return failureCount < 1 && error instanceof ApiClientError && (
    error.kind === "network" || (error.kind === "http" && [500, 502, 503, 504].includes(error.status ?? 0))
  );
}

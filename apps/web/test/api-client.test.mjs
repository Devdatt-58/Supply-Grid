import assert from "node:assert/strict";
import test from "node:test";
import { liveSchema } from "@supplygrid/contracts";
import { ApiClientError, getServiceStatus, requestApi, retryServiceStatus } from "../src/lib/api-client/index.ts";

test("readiness distinguishes server-confirmed database unavailability from proxy failures", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "ok" }));
  const signal = new AbortController().signal;
  assert.deepEqual(await getServiceStatus(signal), { database: "ready" });
  assert.equal(fetch.mock.calls[0].arguments[0], "/api/v1/health/ready");
  assert.equal(fetch.mock.calls[0].arguments[1].credentials, "same-origin");

  fetch.mock.mockImplementation(async () => Response.json({ status: "unavailable" }, { status: 503 }));
  assert.deepEqual(await getServiceStatus(signal), { database: "unavailable" });

  fetch.mock.mockImplementation(async () => new Response("proxy error", { status: 503 }));
  await assert.rejects(getServiceStatus(signal), (error) => {
    assert.equal(error.kind, "http");
    assert.equal(retryServiceStatus(0, error), true);
    assert.equal(retryServiceStatus(1, error), false);
    return true;
  });
});

test("timeouts and caller cancellation abort requests without replaying a POST", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    await new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error("Request was not aborted")), 500);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
  });
  await assert.rejects(requestApi("/api/v1/test", liveSchema, { method: "POST", timeoutMs: 10 }),
    (error) => error instanceof ApiClientError && error.kind === "timeout");
  assert.equal(fetch.mock.callCount(), 1);

  const controller = new AbortController();
  const pending = getServiceStatus(controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 2);
});

test("client rejects escaped API paths and malformed success bodies", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ status: "unexpected" }));
  await assert.rejects(requestApi("/api/v1/../../outside", liveSchema), TypeError);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(requestApi("/api/v1/health/live", liveSchema),
    (error) => error instanceof ApiClientError && error.kind === "invalid-response");
});

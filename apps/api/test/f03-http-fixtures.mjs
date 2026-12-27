import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { request } from "node:http";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const auth = "/api/v1/auth/";
export const orgs = "/api/v1/organizations";

export function tenantHttpFixture({ localAddress = "127.0.0.2" } = {}) {
  const { AUTH_TEST_API_ORIGIN: api, AUTH_TEST_PUBLIC_ORIGIN: origin, AUTH_TEST_OUTBOX: outbox } = process.env;
  assert.equal(process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED, "yes");
  assert.equal(process.env.TEST_DATABASE_NAME, "supplygrid_test");
  assert.ok(api && /^http:\/\/127\.0\.0\.1:\d+$/.test(api));
  assert.ok(origin && /^https?:\/\/127\.0\.0\.1:\d+$/.test(origin));
  assert.ok(outbox && isAbsolute(outbox) && /(?:^|[\\/])f02-mail$/.test(outbox));

  async function call(path, { body, cookie, method, key, requestId, requestOrigin = origin } = {}) {
    const headers = { Origin: requestOrigin };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookie) headers.Cookie = cookie;
    if (key) headers["Idempotency-Key"] = key;
    if (requestId) headers["X-Request-ID"] = requestId;
    // Use a separate real loopback source. F02 intentionally exhausts its own login budget.
    return new Promise((resolve, reject) => {
      const client = request(new URL(path, api), {
        method: method ?? (body === undefined ? "GET" : "POST"), headers,
        localAddress, signal: AbortSignal.timeout(10000),
      }, async (response) => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          const result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          resolve({ status: response.statusCode, result, cookies: response.headers["set-cookie"] ?? [] });
        } catch (error) { reject(error); }
      });
      client.on("error", reject);
      client.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  async function mailbox(email, purpose, previous = []) {
    const excluded = new Set(typeof previous === "string" ? [previous] : previous);
    for (let attempt = 0; attempt < 40; attempt++) {
      for (const file of await readdir(outbox).catch(() => [])) {
        if (!/^[a-f0-9-]+\.json$/.test(file)) continue;
        const message = await readFile(join(outbox, file), "utf8").then(JSON.parse).catch(() => null);
        if (message?.to !== email || message?.purpose !== purpose) continue;
        const url = new URL(message.link);
        assert.equal(url.origin, origin);
        const token = new URLSearchParams(url.hash.slice(1)).get("token");
        if (token && !excluded.has(token)) return { token, url };
      }
      await delay(150);
    }
    throw new Error("The tenant fixture verification email did not arrive.");
  }

  async function register(name, { verified = true } = {}) {
    const email = `f03-${randomUUID()}@example.invalid`;
    const password = randomBytes(24).toString("base64url");
    assert.equal((await call(auth + "sign-up/email", { body: { name, email, password, confirmPassword: password } })).status, 200);
    if (verified) {
      const { token } = await mailbox(email, "verify");
      assert.equal((await call(auth + "verify-email", { body: { token } })).status, 200);
    }
    const login = await call(auth + "sign-in/email", { body: { email, password } });
    assert.equal(login.status, 200);
    const cookie = login.cookies.find((value) => /^(?:__Secure-)?supplygrid\.session_token=/.test(value))?.split(";", 1)[0];
    assert.ok(cookie, "The fixture did not receive a session cookie.");
    const profile = await call("/api/v1/users/me", { cookie });
    assert.equal(profile.status, 200);
    return { id: profile.result.data.id, email, password, cookie };
  }

  return { call, register, origin, invitationMail: (email, previous) => mailbox(email, "invitation", previous) };
}

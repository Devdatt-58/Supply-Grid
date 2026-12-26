import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir, rename, writeFile, unlink } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { withLocalClient } from "../../../packages/database/dist/scripts/connection.js";

const api = process.env.AUTH_TEST_API_ORIGIN;
const origin = process.env.AUTH_TEST_PUBLIC_ORIGIN;
const outbox = process.env.AUTH_TEST_OUTBOX;
const logPath = process.env.AUTH_TEST_LOG_FILE;
const auth = "/api/v1/auth/";
const profile = "/api/v1/users/me";
const env = { NODE_ENV: "test" };
const privateValues = new Set();
for (const key of ["HOST", "PORT", "NAME", "USER", "PASSWORD_FILE"]) env[`TEST_DATABASE_${key}`] = process.env[`TEST_DATABASE_${key}`];

async function call(path, { body, cookie, method, requestOrigin = origin } = {}) {
  const headers = new Headers({ Origin: requestOrigin });
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(new URL(path, api), {
    method: method ?? (body === undefined ? "GET" : "POST"), headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  return { status: response.status, body: await response.json(), cookies: response.headers.getSetCookie() };
}

async function messages(email, purpose) {
  const files = (await readdir(outbox)).filter((file) => /^[a-f0-9-]+\.json$/.test(file));
  const result = [];
  for (const file of files) {
    try {
      const message = JSON.parse(await readFile(join(outbox, file), "utf8"));
      if (message.to === email && message.purpose === purpose) result.push(message);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return result;
}

async function waitForMessage(email, purpose, after = 0) {
  for (let attempt = 0; attempt < 35; attempt++) {
    const matching = await messages(email, purpose);
    if (matching.length > after) return matching;
    await sleep(100);
  }
  throw new Error("The disposable mailbox did not receive a message.");
}

function tokenFrom(message, path) {
  const url = new URL(message.link);
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, path);
  assert.equal(url.search, "");
  const token = new URLSearchParams(url.hash.slice(1)).get("token");
  assert.equal(Boolean(token), true);
  privateValues.add(token);
  return token;
}

async function login(email, password) {
  const response = await call(auth + "sign-in/email", { body: { email, password } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { success: true });
  const header = response.cookies.find((value) => /^(?:__Secure-)?supplygrid\.session_token=/.test(value));
  assert.equal(Boolean(header && /;\s*HttpOnly/i.test(header) && /;\s*SameSite=Lax/i.test(header) &&
    /;\s*Path=\/(?:;|$)/i.test(header) && !/;\s*Domain=/i.test(header)), true);
  const cookie = header.split(";", 1)[0];
  const value = cookie.slice(cookie.indexOf("=") + 1);
  privateValues.add(value);
  privateValues.add(decodeURIComponent(value));
  return cookie;
}

test("F02 account security against the guarded disposable database", async (context) => {
  assert.equal(process.env.NODE_ENV, "test");
  assert.ok(api && /^http:\/\/127\.0\.0\.1:\d+$/.test(api));
  assert.ok(origin && /^https?:\/\/127\.0\.0\.1:\d+$/.test(origin));
  assert.ok(outbox && isAbsolute(outbox) && /(?:^|[\\/])f02-mail$/.test(outbox));
  await withLocalClient("test", env, async () => {}, true);
  const email = `f02-http-${randomUUID()}@example.invalid`;
  const unknown = `f02-unknown-${randomUUID()}@example.invalid`;
  const password = randomBytes(24).toString("base64url");
  const newPassword = randomBytes(24).toString("base64url");
  for (const value of [email, unknown, password, newPassword]) privateValues.add(value);
  let first;
  let second;
  let accountId;
  async function step(name, work) {
    let passed = false;
    await context.test(name, async () => {
      try { await work(); passed = true; }
      catch (error) {
        if (typeof error?.actual === "number" && typeof error?.expected === "number") {
          assert.fail(`Expected ${error.expected}, received ${error.actual}.`);
        }
        assert.fail("F02 assertion failed. Credential-bearing diagnostics withheld.");
      }
    });
    assert.equal(passed, true, "Stopped after the failed F02 assertion.");
  }

  await step("registration validates confirmation and sends a verification link without disclosing an existing identity", async () => {
    const body = { name: "F02 HTTP fixture", email, password, confirmPassword: password };
    assert.equal((await call(auth + "sign-up/email", { body: { ...body, confirmPassword: newPassword } })).status, 400);
    assert.equal((await call(auth + "sign-up/email", { body: { ...body, email: "bad address" } })).status, 400);
    const registered = await call(auth + "sign-up/email", { body });
    const duplicate = await call(auth + "sign-up/email", { body });
    assert.equal(registered.status, 200);
    assert.equal(duplicate.status, 200);
    assert.deepEqual(registered.body, duplicate.body);
    assert.equal(registered.cookies.length, 0);
    const verification = (await waitForMessage(email, "verify"))[0];
    const known = await call(auth + "send-verification-email", { body: { email } });
    const unknownResponse = await call(auth + "send-verification-email", { body: { email: unknown } });
    assert.equal(known.status, 200);
    assert.equal(unknownResponse.status, 200);
    assert.deepEqual(known.body, unknownResponse.body);
    assert.equal((await messages(email, "verify")).length, 1);
    assert.equal((await call(auth + "verify-email", { body: { token: tokenFrom(verification, "/verify-email") } })).status, 200);
  });

  await step("one session protects direct Nest profile, projections, and same-origin mutations", async () => {
    assert.equal((await call(profile)).status, 401);
    assert.equal((await call(profile, { cookie: "supplygrid.session_token=synthetic.invalid" })).status, 401);
    assert.equal((await call(auth + "sign-in/email", { body: { email, password: newPassword } })).status, 401);
    first = await login(email, password);
    second = await login(email, password);
    const result = await call(profile, { cookie: first });
    assert.equal(result.status, 200);
    assert.equal(result.body.data.emailVerified, true);
    accountId = result.body.data.id;
    const publicSession = await call(auth + "get-session", { cookie: first });
    assert.equal(publicSession.status, 200);
    assert.deepEqual(Object.keys(publicSession.body.session).sort(), ["expiresAt", "id"]);
    const hostile = "http://127.0.0.1:1";
    assert.equal((await call(profile, { method: "PATCH", cookie: first, body: { name: "Rejected" }, requestOrigin: hostile })).status, 403);
    assert.equal((await call(auth + "sign-out", { cookie: first, body: {}, requestOrigin: hostile })).status, 403);
    assert.equal((await call(profile, { method: "PATCH", cookie: first, body: { name: "Updated fixture" } })).status, 200);
  });

  await step("session lists expose no tokens; revoking another session and signing out deny replay", async () => {
    const list = (await call(profile + "/sessions", { cookie: first })).body.data;
    assert.equal(list.length, 2);
    assert.equal(list.some((session) => Object.hasOwn(session, "token")), false);
    const current = list.find((session) => session.current);
    const originalTime = await withLocalClient("test", env, async (client) => {
      const result = await client.query("SELECT created_at FROM public.sessions WHERE id=$1 AND user_id=$2", [current.id, accountId]);
      await client.query("UPDATE public.sessions SET created_at=now()-interval '25 hours' WHERE id=$1 AND user_id=$2", [current.id, accountId]);
      return result.rows[0].created_at;
    }, true);
    try {
      assert.equal((await call(profile, { cookie: first })).status, 200);
      assert.equal((await call(profile + "/sessions", { cookie: first })).status, 403);
    } finally {
      await withLocalClient("test", env, async (client) => {
        await client.query("UPDATE public.sessions SET created_at=$3 WHERE id=$1 AND user_id=$2", [current.id, accountId, originalTime]);
      }, true);
    }
    const target = list.find((session) => !session.current);
    assert.equal((await call(profile + `/sessions/${target.id}/revoke`, { cookie: first, body: {} })).status, 200);
    assert.equal((await call(profile, { cookie: second })).status, 401);
    assert.equal((await call(auth + "sign-out", { body: {}, cookie: first })).status, 200);
    assert.equal((await call(profile, { cookie: first })).status, 401);
  });

  await step("failed delivery is non-enumerating and does not expose provider details", async () => {
    const hold = outbox + "-f02-failure-" + randomUUID();
    await rename(outbox, hold);
    try {
      await writeFile(outbox, "disposable test fault", { flag: "wx", mode: 0o600 });
      const known = await call(auth + "request-password-reset", { body: { email } });
      const missing = await call(auth + "request-password-reset", { body: { email: unknown } });
      assert.equal(known.status, 200);
      assert.equal(missing.status, 200);
      assert.deepEqual(known.body, missing.body);
      await sleep(400);
    } finally {
      await unlink(outbox).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      await rename(hold, outbox);
    }
  });

  await step("expired recovery and session rows are rejected; concurrent reset succeeds once and revokes existing sessions", async () => {
    first = await login(email, password);
    assert.equal((await call(auth + "request-password-reset", { body: { email } })).status, 200);
    const expired = (await waitForMessage(email, "reset"))[0];
    await withLocalClient("test", env, async (client) => {
      assert.equal((await client.query("UPDATE public.sessions SET expires_at=now()-interval '1 minute' WHERE user_id=$1", [accountId])).rowCount, 1);
      assert.ok((await client.query("UPDATE public.verifications SET expires_at=now()-interval '1 minute' WHERE value=$1", [accountId])).rowCount > 0);
    }, true);
    assert.equal((await call(profile, { cookie: first })).status, 401);
    assert.equal((await call(auth + "reset-password", {
      body: { token: tokenFrom(expired, "/reset-password"), newPassword, confirmPassword: newPassword },
    })).status, 400);
    first = await login(email, password);
    second = await login(email, password);
    assert.equal((await call(auth + "request-password-reset", { body: { email } })).status, 200);
    const matching = await waitForMessage(email, "reset", 1);
    const newLink = matching.find((message) => message.link !== expired.link);
    const body = { token: tokenFrom(newLink, "/reset-password"), newPassword, confirmPassword: newPassword };
    const responses = await Promise.all([call(auth + "reset-password", { body }), call(auth + "reset-password", { body })]);
    assert.deepEqual(responses.map((value) => value.status).sort(), [200, 400]);
    assert.equal((await call(auth + "reset-password", { body })).status, 400);
    assert.equal((await call(profile, { cookie: first })).status, 401);
    assert.equal((await call(profile, { cookie: second })).status, 401);
    assert.equal((await call(auth + "sign-in/email", { body: { email, password } })).status, 401);
    const replacement = await login(email, newPassword);
    assert.equal((await call(profile, { cookie: replacement })).status, 200);
  });

  await step("login attempts are bounded", async () => {
    let rejected = false;
    for (let attempt = 0; attempt < 9; attempt++) {
      const result = await call(auth + "sign-in/email", { body: { email: unknown, password: newPassword } });
      if (result.status === 429) {
        rejected = true;
        break;
      }
      assert.equal(result.status, 401);
    }
    assert.equal(rejected, true);
  });
  if (logPath) await step("request and mail failure logs exclude credentials, tokens, and the stored password hash", async () => {
    assert.ok(isAbsolute(logPath));
    const storedHash = await withLocalClient("test", env, async (client) => (await client.query(
      "SELECT password FROM public.accounts WHERE user_id=$1 AND provider_id='credential'", [accountId],
    )).rows[0]?.password, true);
    assert.ok(typeof storedHash === "string" && storedHash.length > 20);
    privateValues.add(storedHash);
    const log = await readFile(logPath, "utf8");
    assert.equal(log.includes('"event":"auth.mail.failed"'), true);
    assert.equal(log.includes('"event":"request.completed"'), true);
    assert.equal([...privateValues].some((value) => log.includes(value)), false);
  });
});

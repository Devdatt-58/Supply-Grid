import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();
const requested = process.argv.slice(2);
const notificationTest = "apps/web/test/f13-notifications-browser.mjs";
const mode = requested[0]?.startsWith("--") ? requested.shift() : "all";
const notificationSources = randomBytes(2);
const notificationFixtureSource = `127.1.${notificationSources[0]}.${notificationSources[1]}`;
const notificationBrowserSource = `127.2.${notificationSources[0]}.${notificationSources[1]}`;
if (!["all", "--notifications-only", "--without-notifications"].includes(mode) ||
    (mode === "--notifications-only" && requested.length)) {
  throw new Error("Invalid production browser suite selection.");
}
if (mode === "--notifications-only" && (!process.env.REDIS_QUEUE_URL || !process.env.REDIS_CACHE_URL)) {
  throw new Error("The notification browser requires dedicated queue and cache services.");
}
const local = "127.0.0.1";
const origin = (port) => `http://${local}:${port}`;
const { AUTH_TEST_BROWSER_EXECUTABLE, AUTH_TEST_PLAYWRIGHT_MODULE } = process.env;
if (process.env.SUPPLYGRID_TEST_LIFECYCLE_APPROVED !== "yes" ||
    process.env.TEST_DATABASE_NAME !== "supplygrid_test" || process.env.TEST_DATABASE_HOST !== local ||
    process.env.TEST_DATABASE_USER !== "supplygrid_test_runtime" || process.env.TEST_DATABASE_PORT !== "5432" ||
    !AUTH_TEST_BROWSER_EXECUTABLE || !isAbsolute(AUTH_TEST_BROWSER_EXECUTABLE) ||
    !AUTH_TEST_PLAYWRIGHT_MODULE || !isAbsolute(AUTH_TEST_PLAYWRIGHT_MODULE)) {
  throw new Error("An approved disposable PostgreSQL runtime and browser configuration are required.");
}

const temp = resolve(tmpdir());
const scratch = await mkdtemp(join(temp, "supplygrid-procurement-browser-"));
const outbox = join(scratch, "f02-mail");
const secret = join(scratch, "auth-secret");
const logPath = join(scratch, "api.log");
await mkdir(outbox, { mode: 0o700 });
await writeFile(secret, randomBytes(32).toString("base64url"), { flag: "wx", mode: 0o600 });
const logfile = await open(logPath, "wx", 0o600);

async function availablePort() {
  const listener = createServer();
  await new Promise((resolve, reject) => listener.once("error", reject).listen(0, local, resolve));
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

const apiPort = await availablePort();
let webPort = await availablePort();
while (webPort === apiPort) webPort = await availablePort();

let ingressSource = "127.0.0.14";
const proxy = createServer((incoming, response) => {
  const apiRequest = incoming.url?.startsWith("/api/");
  const upstream = request({
    host: local, port: apiRequest ? apiPort : webPort, localAddress: ingressSource,
    path: incoming.url, method: incoming.method, headers: incoming.headers,
  }, (backend) => {
    response.writeHead(backend.statusCode ?? 502, backend.headers);
    backend.pipe(response);
  });
  upstream.on("error", () => {
    if (!response.headersSent) response.writeHead(502);
    response.end();
  });
  incoming.pipe(upstream);
});

function launch(args, cwd, env, stdio = "inherit") {
  const process = spawn(processExecPath, args, { cwd, env, stdio, windowsHide: true });
  const done = new Promise((resolve) => {
    process.once("error", () => resolve(1));
    process.once("exit", (code) => resolve(code ?? 1));
  });
  return { process, done };
}

async function waitFor(url, service) {
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(800) })).ok) return;
    } catch {
      // The test process may still be starting its listener.
    }
    await delay(200);
  }
  throw new Error(`The isolated ${service} service did not become ready.`);
}

const processExecPath = process.execPath;
const children = [];
try {
  await new Promise((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, local, resolve);
  });
  const publicOrigin = origin(proxy.address().port);
  const testEnv = { ...process.env, NODE_ENV: "test", AUTH_TEST_API_ORIGIN: origin(apiPort), AUTH_TEST_PUBLIC_ORIGIN: publicOrigin,
    AUTH_TEST_NOTIFICATION_LOOPBACK_SOURCE: notificationFixtureSource,
    AUTH_TEST_OUTBOX: outbox, AUTH_TEST_LOG_FILE: logPath, NOTIFICATION_MAIL_OUTBOX:join(scratch,"f13-mail") };
  const apiEnv = Object.fromEntries(Object.entries(testEnv).filter(([name]) => !name.startsWith("TEST_MIGRATION_DB_")));
  const api = launch([join(root, "apps", "api", "dist", "main.js")], scratch, {
    ...apiEnv, SUPPLYGRID_F02_TEST_DATABASE: "yes", APP_PORT: String(apiPort), AUTH_ORIGIN: publicOrigin, AUTH_SECRET_FILE: secret, AUTH_MAIL_OUTBOX: outbox,
  }, ["ignore", logfile.fd, logfile.fd]);
  children.push(api);
  let worker;
  if (process.env.REDIS_QUEUE_URL) {
    worker = launch([join(root,"apps","api","dist","worker.js")],scratch,apiEnv,["ignore",logfile.fd,logfile.fd]);
    children.push(worker);
  }
  children.push(launch(["node_modules/next/dist/bin/next", "start", "--hostname", local, "--port", String(webPort)],
    join(root, "apps", "web"), { ...process.env, NODE_ENV: "production", API_INTERNAL_ORIGIN: origin(apiPort) }));
  await Promise.all([waitFor(origin(apiPort) + "/api/v1/health/ready", "API"), waitFor(publicOrigin + "/login", "web")]);
  if (worker) {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (worker.process.exitCode !== null) throw new Error("The isolated browser worker exited during startup.");
      const entries = (await readFile(logPath, "utf8")).split("\n").flatMap(line => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
      ready = entries.some(entry => entry.event === "worker.started") &&
        ["domain-events", "notifications"].every(queue =>
          entries.some(entry => entry.event === "worker.consumer.ready" && entry.queue === queue));
      if (ready) break;
      await delay(200);
    }
    if (!ready) throw new Error("The isolated browser event consumers did not become ready.");
  }
  const tests = mode === "--notifications-only" ? [notificationTest] : (requested.length ? requested : [
    "apps/web/test/f08-suppliers-browser.mjs", "apps/web/test/f09-procurement-browser.mjs",
    "apps/web/test/f10-sales-browser.mjs",
    "apps/web/test/f11-transfers-browser.mjs",
    ...(process.env.S3_PRIVATE_BUCKET ? ["apps/web/test/f12-jobs-browser.mjs","apps/web/test/f13-notifications-browser.mjs","apps/web/test/f14-forecast-browser.mjs","apps/web/test/f15-decision-browser.mjs","apps/web/test/f17-analytics-browser.mjs"] : []),
  ]).filter(file => mode !== "--without-notifications" || file !== notificationTest);
  let failed = false;
  for (const [index, file] of tests.entries()) {
    // Keep each scenario's auth budget isolated while preserving rate limits within the scenario.
    ingressSource = file === notificationTest ? notificationBrowserSource :
      `127.0.${Math.floor(index / 200)}.${30 + index % 200}`;
    const test = launch(["--test", "--test-concurrency=1", file], root, testEnv);
    children.push(test);
    failed = (await test.done) !== 0 || failed;
    if (worker && worker.process.exitCode !== null) throw new Error("The isolated browser worker exited during verification.");
  }
  process.exitCode = failed ? 1 : 0;
  if(failed) {
    const logs=(await readFile(logPath,"utf8")).trim().split(/\r?\n/);
    for (const line of logs.slice(-32)) { try { const {event,status,errorCode,type,code}=JSON.parse(line); console.log({event,status,errorCode,type,code}); } catch { /* local diagnostics are restricted to structured fields */ } }
  }
} finally {
  for (const child of children) if (child.process.exitCode === null) child.process.kill();
  await Promise.all(children.map(({ done }) => done));
  proxy.closeAllConnections();
  proxy.close();
  await logfile.close();
  if (dirname(scratch) === temp) await rm(scratch, { recursive: true, force: true });
}

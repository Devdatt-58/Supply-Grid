import { test } from "node:test";
import assert from "node:assert/strict";
import { Pool, type PoolClient } from "pg";
import { createServer, type Socket } from "node:net";
import { createReadinessCheck } from "../readiness.js";

test("successful readiness reuses and releases its pool client", async () => {
  let releases = 0;
  const client = { query: async () => ({ rows: [{ ready: 1 }] }), release: (destroy: boolean) => {
    assert.equal(destroy, false); releases++;
  } } as unknown as PoolClient;
  const check = createReadinessCheck({ connect: async () => client } as Pick<Pool, "connect">);
  assert.equal(await check(), true);
  assert.equal(await check(), true);
  assert.equal(releases, 2);
});
test("failed probes destroy checked-out clients and recover on the next probe", async () => {
  const released: boolean[] = [];
  let healthy = false;
  const client = { query: async () => {
    if (!healthy) throw new Error("sensitive synthetic diagnostic");
    return { rows: [{ ready: 1 }] };
  }, release: (destroy: boolean) => released.push(destroy) } as unknown as PoolClient;
  const check = createReadinessCheck({ connect: async () => client } as Pick<Pool, "connect">);
  for (let count = 0; count < 20; count++) assert.equal(await check(), false);
  healthy = true;
  assert.equal(await check(), true);
  assert.deepEqual(released, [...Array<boolean>(20).fill(true), false]);
});
test("concurrent probes create only one pending acquisition", async () => {
  let calls = 0;
  let reject!: (error: Error) => void;
  const acquisition = new Promise<PoolClient>((_resolve, fail) => { reject = fail; });
  const check = createReadinessCheck({ connect: () => { calls++; return acquisition; } } as Pick<Pool, "connect">);
  const probes = Array.from({ length: 100 }, () => check());
  assert.equal(calls, 1);
  reject(new Error("unavailable"));
  assert.ok((await Promise.all(probes)).every((value) => value === false));
});
test("real pg-pool exhausted acquisition expires and removes its waiter", async () => {
  // max=0 via options simulates an exhausted pool without connecting anywhere.
  const pool = new Pool({ max: 1, connectionTimeoutMillis: 30 });
  pool.options.max = 0;
  try {
    const check = createReadinessCheck(pool);
    // pg-pool unrefs its queue timeout; keep this test alive until it fires.
    const keepAlive = setInterval(() => {}, 1000);
    try {
      assert.equal(await check(), false);
      assert.equal(pool.waitingCount, 0);
      assert.equal(pool.totalCount, 0);
    } finally { clearInterval(keepAlive); }
  } finally { await pool.end(); }
});

test("real driver query timeout destroys a stalled connection and permits recovery", async () => {
  const sockets = new Set<Socket>();
  let respond = false;
  const ready = Buffer.from([90, 0, 0, 0, 5, 73]);
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let startup = true;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (startup) {
        if (buffer.length < 4 || buffer.length < buffer.readInt32BE(0)) return;
        buffer = buffer.subarray(buffer.readInt32BE(0));
        startup = false;
        // Synthetic PostgreSQL peer: AuthenticationOk followed by ReadyForQuery.
        socket.write(Buffer.concat([Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0]), ready]));
      }
      while (buffer.length >= 5 && buffer.length >= buffer.readInt32BE(1) + 1) {
        const type = buffer[0];
        buffer = buffer.subarray(buffer.readInt32BE(1) + 1);
        if (type === 88) { socket.end(); return; }
        if (type === 81 && respond) {
          // One int4 column named ready, one row containing 1, SELECT completion.
          const field = Buffer.alloc(18);
          field.writeInt32BE(23, 6); field.writeInt16BE(4, 10); field.writeInt32BE(-1, 12);
          const packet = (tag: string, body: Buffer) => {
            const header = Buffer.alloc(5); header[0] = tag.charCodeAt(0); header.writeInt32BE(body.length + 4, 1);
            return Buffer.concat([header, body]);
          };
          socket.write(Buffer.concat([
            packet("T", Buffer.concat([Buffer.from([0, 1]), Buffer.from("ready\0"), field])),
            packet("D", Buffer.from([0, 1, 0, 0, 0, 1, 49])), packet("C", Buffer.from("SELECT 1\0")), ready,
          ]));
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const pool = new Pool({ host: "127.0.0.1", port: address.port, user: "synthetic", database: "synthetic",
    password: "synthetic", ssl: false, connectionTimeoutMillis: 500 });
  pool.on("error", () => {});
  try {
    const check = createReadinessCheck(pool);
    const start = performance.now();
    assert.equal(await check(), false);
    assert.ok(performance.now() - start < 2500);
    assert.equal(pool.totalCount, 0);
    assert.equal(pool.waitingCount, 0);
    respond = true;
    assert.equal(await check(), true);
    assert.equal(pool.idleCount, 1);
  } finally {
    await pool.end();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

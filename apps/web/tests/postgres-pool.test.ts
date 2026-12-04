import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { expect, it, vi } from "vite-plus/test";

import { createPostgresPool } from "../src/server/db/pool";

const databaseUrl = process.env.TEST_DATABASE_URL;

it.skipIf(!databaseUrl)("survives a TCP reset on a checked-out client and replaces the connection", async () => {
  const target = new URL(databaseUrl!);
  const sockets = new Set<Socket>();
  let clientSocket: Socket | undefined;
  const proxy = createServer((downstream) => {
    clientSocket = downstream;
    const upstream = connect(Number(target.port || 5432), target.hostname);
    sockets.add(downstream);
    sockets.add(upstream);
    downstream.on("error", () => upstream.destroy());
    upstream.on("error", () => downstream.destroy());
    downstream.once("close", () => { sockets.delete(downstream); upstream.destroy(); });
    upstream.once("close", () => { sockets.delete(upstream); downstream.destroy(); });
    downstream.pipe(upstream).pipe(downstream);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const proxyUrl = new URL(target);
  proxyUrl.hostname = "127.0.0.1";
  proxyUrl.port = String((proxy.address() as AddressInfo).port);
  const pool = createPostgresPool(proxyUrl.toString());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN READ ONLY");
      expect(client.listenerCount("error")).toBeGreaterThan(0);
      const pending = client.query("SELECT pg_sleep(2)");
      clientSocket!.resetAndDestroy();
      await expect(pending).rejects.toMatchObject({ code: "ECONNRESET" });
      expect(log).toHaveBeenCalledWith("A checked-out PostgreSQL connection failed.", "ECONNRESET");
    } finally {
      client.release();
    }
    expect(pool.totalCount).toBe(0);
    expect((await pool.query("SELECT 1 AS value")).rows).toEqual([{ value: 1 }]);
  } finally {
    log.mockRestore();
    await pool.end();
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});

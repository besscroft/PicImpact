import type { R2Bucket } from "@cloudflare/workers-types";
import { Client } from "pg";

import { createApp } from "./app";
import { createAuth } from "./auth";
import { createPostgresDb } from "./db";
import { deriveInCloudflare } from "./processing/derive-cloudflare";
import { ProcessingRepository } from "./processing/repository";
import { ProcessingService } from "./processing/service";
import { ProcessingWorker } from "./processing/worker";
import { DrizzlePicImpactStore } from "./store";
import { S3FetchObjectStorage } from "./storage-s3-fetch";
import { createStorageResolver } from "./storage-config";

type Env = {
  HYPERDRIVE?: Pick<Hyperdrive, "connectionString">;
  DATABASE_URL?: string;
  BETTER_AUTH_SECRET?: string;
  BETTER_AUTH_URL?: string;
  BETTER_AUTH_PASSKEY_RP_ID?: string;
  BETTER_AUTH_PASSKEY_RP_NAME?: string;
  ASSETS?: Fetcher;
  R2?: R2Bucket;
  IMAGES?: ImagesBinding;
};

function createRuntime(client: Client, env: Env) {
  const db = createPostgresDb(client);
  const store = new DrizzlePicImpactStore(db);
  const storageResolver = createStorageResolver(store, {
    r2: env.R2,
    createS3: (options) => new S3FetchObjectStorage(options),
  });
  const repository = new ProcessingRepository(db);
  const processing = new ProcessingService(repository, storageResolver, Boolean(env.IMAGES), store);
  return { db, store, storageResolver, repository, processing };
}

export default {
  async fetch(request: Request, env: Env, executionContext: ExecutionContext) {
    const path = new URL(request.url).pathname;
    if (path !== "/api" && !path.startsWith("/api/")) {
      return env.ASSETS?.fetch(request) ?? new Response("Not found", { status: 404 });
    }

    const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
    if (!connectionString) {
      return Response.json(
        { code: 503, message: "Configure HYPERDRIVE or DATABASE_URL" },
        { status: 503 },
      );
    }

    const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
    client.on("error", () => console.error("The Worker PostgreSQL connection failed."));
    try {
      try {
        await client.connect();
      } catch (error) {
        console.error("Could not connect to PostgreSQL.", (error as { code?: string })?.code);
        return Response.json({ code: 503, message: "PostgreSQL is unavailable" }, { status: 503 });
      }

      const { db, store, storageResolver, processing } = createRuntime(client, env);
      const app = createApp({
        store,
        auth: createAuth(db, {
          baseURL: env.BETTER_AUTH_URL,
          secret: env.BETTER_AUTH_SECRET,
          passkeyRpId: env.BETTER_AUTH_PASSKEY_RP_ID,
          passkeyRpName: env.BETTER_AUTH_PASSKEY_RP_NAME,
        }),
        storageResolver,
        processing,
      });
      return await app.fetch(request, env, executionContext);
    } finally {
      executionContext.waitUntil(
        client
          .end()
          .catch(() => console.error("Could not close the Worker PostgreSQL connection.")),
      );
    }
  },
  async scheduled(_event: ScheduledController, env: Env, _context: ExecutionContext) {
    const connectionString = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
    if (!connectionString) throw new Error("Configure HYPERDRIVE or DATABASE_URL");
    const client = new Client({ connectionString, connectionTimeoutMillis: 10_000 });
    client.on("error", () => console.error("The Worker PostgreSQL connection failed."));
    try {
      await client.connect();
      const { repository, processing } = createRuntime(client, env);
      const worker = new ProcessingWorker({
        repository, service: processing,
        derive: (input, filename, resources) => deriveInCloudflare(env.IMAGES, input, filename, resources),
        maxSourceBytes: 24 * 1024 * 1024,
        fetchTimeoutMs: 30_000,
      });
      const deadline = Date.now() + 45_000;
      for (let count = 0; count < 5 && Date.now() < deadline; count += 1) {
        if (!(await worker.tick())) break;
      }
    } finally {
      await client.end();
    }
  },
};

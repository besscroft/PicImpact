import { createPostgresDb } from "./db";
import { createPostgresPool } from "./db/pool";
import { DrizzlePicImpactStore } from "./store";
import { createStorageResolver } from "./storage-config";
import { S3ObjectStorage } from "./storage-s3";
import { ProcessingRepository } from "./processing/repository";
import { ProcessingService } from "./processing/service";
import { createNodeProcessingWorker } from "./processing/worker-node";

const pool = createPostgresPool(process.env.DATABASE_URL);
const db = createPostgresDb(pool);
const store = new DrizzlePicImpactStore(db);
const storageResolver = createStorageResolver(store, {
  createS3: (options) => new S3ObjectStorage(options),
});
const worker = createNodeProcessingWorker(new ProcessingService(new ProcessingRepository(db), storageResolver, true, store));

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
try {
  await worker.run(controller.signal);
} finally {
  await pool.end();
}

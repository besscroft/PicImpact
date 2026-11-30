import { createPostgresDb } from "./db";
import { createPostgresPool } from "./db/pool";
import { DrizzlePicImpactStore } from "./store";
import { createStorageResolver } from "./storage-config";
import { S3ObjectStorage } from "./storage-s3";
import { ProcessingRepository } from "./processing/repository";
import { ProcessingService } from "./processing/service";
import { ProcessingWorker } from "./processing/worker";

const db = createPostgresDb(createPostgresPool(process.env.DATABASE_URL));
const store = new DrizzlePicImpactStore(db);
const storageResolver = createStorageResolver(store, {
  createS3: (options) => new S3ObjectStorage(options),
});
const worker = new ProcessingWorker({
  repository: new ProcessingRepository(db),
  service: new ProcessingService(new ProcessingRepository(db), storageResolver),
});

const controller = new AbortController();
const stop = () => controller.abort();
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
await worker.run(controller.signal);

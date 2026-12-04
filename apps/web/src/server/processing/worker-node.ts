import { generateDerivatives } from "./derive";
import type { ProcessingService } from "./service";
import { ProcessingWorker } from "./worker";

function positiveEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createNodeProcessingWorker(service: ProcessingService) {
  return new ProcessingWorker({
    repository: service.repo,
    service,
    derive: generateDerivatives,
    concurrency: positiveEnv("PICIMPACT_PROCESSING_CONCURRENCY", 1),
    leaseMs: positiveEnv("PICIMPACT_PROCESSING_LEASE_MS", 10 * 60 * 1000),
    maxSourceBytes: positiveEnv("PICIMPACT_PROCESSING_MAX_BYTES", 512 * 1024 * 1024),
    fetchTimeoutMs: positiveEnv("PICIMPACT_PROCESSING_FETCH_TIMEOUT_MS", 5 * 60 * 1000),
  });
}

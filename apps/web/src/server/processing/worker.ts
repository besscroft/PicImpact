import { createHash } from "node:crypto";

import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW } from "../../avif-preview";
import type { ObjectStorage } from "../storage";
import { generateDerivatives } from "./derive";
import { IMAGE_DERIVATIVE_KINDS, PROCESSING_VERSIONS, RESOURCE_KINDS, type ResourceKind } from "./model";
import type { ProcessingRepository } from "./repository";
import { sourceRevision, type ProcessingService } from "./service";

const LEASE_MS = positiveEnv("PICIMPACT_PROCESSING_LEASE_MS", 10 * 60 * 1000);
const MAX_CONCURRENCY = positiveEnv("PICIMPACT_PROCESSING_CONCURRENCY", 1);
const MAX_SOURCE_BYTES = positiveEnv("PICIMPACT_PROCESSING_MAX_BYTES", 512 * 1024 * 1024);
const FETCH_TIMEOUT_MS = positiveEnv("PICIMPACT_PROCESSING_FETCH_TIMEOUT_MS", 5 * 60 * 1000);

export type ProcessingWorkerOptions = {
  repository: ProcessingRepository;
  service: ProcessingService;
  stop?: AbortSignal;
  logger?: Pick<Console, "info" | "error">;
};

export class ProcessingWorker {
  private readonly repository: ProcessingRepository;
  private readonly service: ProcessingService;
  private readonly logger: Pick<Console, "info" | "error">;
  private stopped = false;
  private active = new Set<Promise<void>>();
  private lastCleanup = 0;

  constructor(options: ProcessingWorkerOptions) {
    this.repository = options.repository;
    this.service = options.service;
    this.logger = options.logger ?? console;
    options.stop?.addEventListener("abort", () => {
      this.stopped = true;
    });
  }

  async tick() {
    if (Date.now() - this.lastCleanup > 60_000) {
      this.lastCleanup = Date.now();
      await this.cleanupExpiredUploads();
    }
    const available = MAX_CONCURRENCY - this.active.size;
    for (let index = 0; index < available && !this.stopped; index += 1) {
      const job = await this.repository.claim(LEASE_MS);
      if (!job) break;
      const task = this.process(job).finally(() => this.active.delete(task));
      this.active.add(task);
    }
    await Promise.all(this.active);
    return this.active.size;
  }

  async run(signal?: AbortSignal) {
    if (signal) signal.addEventListener("abort", () => { this.stopped = true; });
    while (!this.stopped) {
      await this.tick();
      if (!this.stopped) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await Promise.all(this.active);
  }

  private async process(job: NonNullable<Awaited<ReturnType<ProcessingRepository["claim"]>>>) {
    const heartbeat = setInterval(() => {
      void this.repository.renew(job, LEASE_MS);
    }, Math.max(1000, Math.floor(LEASE_MS / 3)));
    try {
      const row = await this.repository.seen(job.imageId);
      if (!row) return;
      const sourceStorage = await this.service.locate(row.source.provider, row.source.location);
      const current = await sourceStorage.head?.(row.source.key, AbortSignal.timeout(15_000));
      if (!current || current.etag !== row.source.etag || current.size !== row.source.size || current.modified !== row.source.modified) {
        if (current) {
          await this.repository.schedule({
            ...row.source,
            ...current,
            revision: sourceRevision({ ...row.source, ...current }),
          }, [...RESOURCE_KINDS], true, job.priority);
        }
        return;
      }
      if (!sourceStorage.stream) throw new Error("Managed storage does not support streaming reads");
      const input = await sourceStorage.stream(row.source.key, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        etag: row.source.etag,
      });
      if (!input) throw new Error("Original object no longer exists or changed");
      const resources = job.resources.filter((kind): kind is ResourceKind => RESOURCE_KINDS.includes(kind));
      const derived = await generateDerivatives(await readBoundedBody(input, MAX_SOURCE_BYTES), row.source.filename, resources);
      const rows = [];
      const remaining: ResourceKind[] = [...derived.failures];
      if (derived.thumbnail || derived.gallery) {
        const derivativeTarget = (await this.service.resolve(row.source.provider)).managed;
        if (!derivativeTarget || derivativeTarget.location !== row.source.location) throw new Error("Source storage is not available for derivatives");
        for (const kind of IMAGE_DERIVATIVE_KINDS) {
          const derivative = derived[kind];
          if (!derivative) continue;
          const version = resourceVersion(row.source.revision, kind);
          const key = derivativeKey(derivativeTarget.storageFolder, row.source.imageId, row.source.revision, kind, AVIF_PREVIEW.extension);
          try {
            await put(derivativeTarget.storage, key, derivative.data, AVIF_PREVIEW.mime);
            rows.push({ imageId: job.imageId, kind, revision: row.source.revision, version, location: derivativeTarget.location, key,
              width: derivative.width, height: derivative.height });
          } catch (error) {
            remaining.push(kind);
            this.logger.error("Image derivative upload failed", { imageId: job.imageId, kind, error: error instanceof Error ? error.message : String(error) });
          }
        }
      }
      const patch: Record<string, unknown> = {};
      if (derived.thumbhash) {
        patch.blurhash = derived.thumbhash;
        rows.push({
          imageId: job.imageId,
          kind: "thumbhash" as const,
          revision: row.source.revision,
          version: resourceVersion(row.source.revision, "thumbhash"),
          location: null,
          key: null,
          width: null,
          height: null,
        });
      }
      if (derived.metadata) {
        patch.width = derived.metadata.width;
        patch.height = derived.metadata.height;
        patch.exif = derived.metadata.exif;
        patch.lat = derived.metadata.gpsLat || null;
        patch.lon = derived.metadata.gpsLon || null;
        rows.push({
          imageId: job.imageId,
          kind: "metadata" as const,
          revision: row.source.revision,
          version: resourceVersion(row.source.revision, "metadata"),
          location: null,
          key: null,
          width: derived.metadata.width,
          height: derived.metadata.height,
        });
      }
      if (derived.failures.length) this.logger.error("Image derivative failed", { imageId: job.imageId, resources: derived.failures });
      await this.repository.finish(job, { rows, patch: patch as never, remaining, error: remaining.length ? "One or more resources failed" : undefined });
    } catch (error) {
      this.logger.error("Image processing failed", { imageId: job.imageId, error: error instanceof Error ? error.message : String(error) });
      await this.repository.finish(job, { rows: [], patch: {}, remaining: job.resources, error: error instanceof Error ? error.message : String(error) });
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async cleanupExpiredUploads() {
    for (const upload of await this.repository.expiredUploads()) {
      try {
        const storage = await this.service.locate(upload.provider, upload.location);
        await storage.delete?.(upload.key);
        if (upload.videoKey) await storage.delete?.(upload.videoKey);
      } catch (error) {
        this.logger.error("Expired upload cleanup failed", { uploadId: upload.id, error });
      } finally {
        await this.repository.deleteUpload(upload.id);
      }
    }
  }
}

export function resourceVersionFor(revision: string, kind: ResourceKind) {
  const version = PROCESSING_VERSIONS[kind];
  const { maxEdge, quality, effort, chromaSubsampling } = AVIF_PREVIEW;
  const configuration = kind === "thumbnail" || kind === "gallery"
    ? `${kind === "gallery" ? AVIF_GALLERY_MAX_WIDTH : maxEdge}-${quality}-${effort}-${chromaSubsampling.replaceAll(":", "")}`
    : "1";
  return `${version}-${configuration}-${hash(revision).slice(0, 16)}`;
}

function derivativeKey(folder: string, id: string, revision: string, kind: ResourceKind, extension: string) {
  return `${folder ? `${folder}/` : ""}picimpact-media-v1/${id}/derivatives/${kind}/${resourceVersion(revision, kind)}.${extension}`;
}

async function put(storage: ObjectStorage, key: string, body: Buffer, contentType: string) {
  await storage.put({ key, body, contentLength: body.length, contentType, cacheControl: "public, max-age=31536000, immutable", ifAbsent: true });
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export async function readBoundedBody(response: Response, maxBytes: number) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new Error(`processing input exceeds ${maxBytes} bytes`);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = Buffer.from(next.value);
      total += chunk.length;
      if (total > maxBytes) throw new Error(`processing input exceeds ${maxBytes} bytes`);
      chunks.push(chunk);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks, total);
}

const resourceVersion = resourceVersionFor;

function positiveEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}


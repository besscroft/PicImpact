import { createHash } from "node:crypto";

import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW } from "../../avif-preview";
import type { ObjectStorage } from "../storage";
import type { generateDerivatives } from "./derive";
import { IMAGE_DERIVATIVE_KINDS, MANAGED_FOLDER, PROCESSING_VERSIONS, RESOURCE_KINDS, uploadPreviewKey, type ResourceKind } from "./model";
import type { ProcessingRepository } from "./repository";
import { sourceRevision, type ProcessingService } from "./service";

export type ProcessingWorkerOptions = {
  repository: ProcessingRepository;
  service: ProcessingService;
  derive: typeof generateDerivatives;
  concurrency?: number;
  leaseMs?: number;
  maxSourceBytes?: number;
  fetchTimeoutMs?: number;
  logger?: Pick<Console, "info" | "error">;
};

export class ProcessingWorker {
  private readonly logger: Pick<Console, "info" | "error">;
  private readonly leaseMs: number;
  private readonly maxSourceBytes: number;
  private readonly fetchTimeoutMs: number;
  private stopped = false;
  private active = new Set<Promise<void>>();
  private lastCleanup = 0;

  constructor(private readonly options: ProcessingWorkerOptions) {
    this.logger = options.logger ?? console;
    this.leaseMs = options.leaseMs ?? 10 * 60 * 1000;
    this.maxSourceBytes = options.maxSourceBytes ?? 512 * 1024 * 1024;
    this.fetchTimeoutMs = options.fetchTimeoutMs ?? 5 * 60 * 1000;
  }

  async tick() {
    if (Date.now() - this.lastCleanup > 60_000) {
      this.lastCleanup = Date.now();
      await this.cleanupExpiredUploads();
    }
    const available = (this.options.concurrency ?? 1) - this.active.size;
    let claimed = 0;
    for (let index = 0; index < available && !this.stopped; index += 1) {
      const { repository, service } = this.options;
      let job = await repository.claim(this.leaseMs);
      if (!job) {
        const batch = await repository.claimBatch(this.leaseMs, service.compressionAvailable);
        if (!batch) break;
        await service.enqueueBatchItem(batch);
        claimed += 1;
        job = await repository.claim(this.leaseMs);
        if (!job) continue;
      } else {
        claimed += 1;
      }
      if (!job) break;
      const imageId = job.imageId;
      const task = this.process(job)
        .catch((error) => this.logger.error("Could not finish image processing job", { imageId, error }))
        .finally(() => this.active.delete(task));
      this.active.add(task);
    }
    await Promise.all(this.active);
    return claimed;
  }

  async run(signal?: AbortSignal) {
    if (signal?.aborted) this.stopped = true;
    signal?.addEventListener("abort", () => { this.stopped = true; }, { once: true });
    while (!this.stopped) {
      try {
        await this.tick();
      } catch (error) {
        this.logger.error("Image processing queue unavailable", error);
      }
      if (!this.stopped) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await Promise.all(this.active);
  }

  private async process(job: NonNullable<Awaited<ReturnType<ProcessingRepository["claim"]>>>) {
    const { repository, service, derive } = this.options;
    const heartbeat = setInterval(() => {
      void repository.renew(job, this.leaseMs).catch((error) => this.logger.error("Could not renew processing lease", error));
    }, Math.max(1000, Math.floor(this.leaseMs / 3)));
    try {
      const row = await repository.seen(job.imageId);
      if (!row || row.source.revision !== job.revision || row.job?.token !== job.token) return;
      const sourceStorage = await service.locate(row.source.provider, row.source.location);
      const current = await sourceStorage.head?.(row.source.key, AbortSignal.timeout(15_000));
      if (!current) throw new Error("原图不存在。");
      if (current.etag !== row.source.etag || current.size !== row.source.size || current.modified !== row.source.modified) {
        const source = { ...row.source, ...current };
        await repository.schedule({ ...source, revision: sourceRevision(source) }, job.requestedResources ?? job.resources, true, job.priority, job);
        return;
      }
      if (!sourceStorage.stream) throw new Error("Managed storage does not support streaming reads");
      const input = await sourceStorage.stream(row.source.key, {
        signal: AbortSignal.timeout(this.fetchTimeoutMs),
        etag: row.source.etag,
      });
      if (!input) throw new Error("Original object no longer exists or changed");
      const resources = job.resources.filter((kind): kind is ResourceKind => RESOURCE_KINDS.includes(kind));
      const bytes = await readBoundedBody(input, this.maxSourceBytes);
      if (!(await repository.ownsClaim(job))) return;
      const derived = await derive(bytes, row.source.filename, resources);
      const rows = [];
      const remaining: ResourceKind[] = [...derived.failures];
      if (derived.thumbnail || derived.gallery) {
        const derivativeTarget = (await service.resolve(row.source.provider)).managed;
        if (!derivativeTarget || derivativeTarget.location !== row.source.location) throw new Error("Source storage is not available for derivatives");
        for (const kind of IMAGE_DERIVATIVE_KINDS) {
          const derivative = derived[kind];
          if (!derivative) continue;
          if (!(await repository.ownsClaim(job))) return;
          const version = resourceVersionFor(row.source.revision, kind, job.runId);
          const key = `${[derivativeTarget.storageFolder, MANAGED_FOLDER, job.imageId, "derivatives", kind, version].filter(Boolean).join("/")}.${AVIF_PREVIEW.extension}`;
          try {
            await put(derivativeTarget.storage, key, derivative.data, AVIF_PREVIEW.mime, AbortSignal.timeout(this.fetchTimeoutMs));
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
          version: resourceVersionFor(row.source.revision, "thumbhash"),
          location: null,
          key: null,
          width: null,
          height: null,
        });
      }
      if (derived.metadata) {
        if (derived.metadata.width && derived.metadata.height) {
          patch.width = derived.metadata.width;
          patch.height = derived.metadata.height;
        }
        patch.exif = derived.metadata.exif;
        patch.lat = derived.metadata.gpsLat || null;
        patch.lon = derived.metadata.gpsLon || null;
        rows.push({
          imageId: job.imageId,
          kind: "metadata" as const,
          revision: row.source.revision,
          version: resourceVersionFor(row.source.revision, "metadata"),
          location: null,
          key: null,
          width: derived.metadata.width,
          height: derived.metadata.height,
        });
      }
      if (derived.failures.length) this.logger.error("Image derivative failed", { imageId: job.imageId, resources: derived.failures });
      await repository.finish(job, { rows, patch: patch as never, remaining, error: remaining.length ? "部分资源处理失败，请检查原图格式和存储配置。" : undefined });
    } catch (error) {
      const details = error instanceof Error ? error.message : "处理图片失败。";
      const safeError = details === "原图不存在。" ? details : details.startsWith("processing input exceeds")
        ? "原图超过当前部署的处理大小限制。" : "读取或处理原图失败，请检查存储配置。";
      if (await repository.finish(job, { rows: [], patch: {}, remaining: job.resources, error: safeError })) {
        this.logger.error("Image processing failed", { imageId: job.imageId, error: details });
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  private async cleanupExpiredUploads() {
    const { repository, service } = this.options;
    for (const upload of await repository.expiredUploads()) {
      try {
        const storage = await service.locate(upload.provider, upload.location);
        await storage.delete?.(upload.key);
        if (upload.videoKey) await storage.delete?.(upload.videoKey);
        if (upload.previews) {
          for (const kind of IMAGE_DERIVATIVE_KINDS) await storage.delete?.(uploadPreviewKey(upload.key, kind, upload.previews[kind].mime));
        }
      } catch (error) {
        this.logger.error("Expired upload cleanup failed", { uploadId: upload.id, error });
      } finally {
        await repository.deleteUpload(upload.id);
      }
    }
  }
}

export function resourceVersionFor(revision: string, kind: ResourceKind, runId?: string | null) {
  const version = PROCESSING_VERSIONS[kind];
  const { maxEdge, quality, effort, chromaSubsampling } = AVIF_PREVIEW;
  const configuration = kind === "thumbnail" || kind === "gallery"
    ? `${kind === "gallery" ? AVIF_GALLERY_MAX_WIDTH : maxEdge}-${quality}-${effort}-${chromaSubsampling.replaceAll(":", "")}`
    : "1";
  return `${version}-${configuration}-${hash(runId ? JSON.stringify([revision, runId]) : revision).slice(0, 16)}`;
}

async function put(storage: ObjectStorage, key: string, body: Uint8Array, contentType: string, signal: AbortSignal) {
  await storage.put({ key, body, contentLength: body.length, contentType, cacheControl: "public, max-age=31536000, immutable", ifAbsent: true, signal });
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
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      total += chunk.length;
      if (total > maxBytes) throw new Error(`processing input exceeds ${maxBytes} bytes`);
      chunks.push(chunk);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks, total);
}


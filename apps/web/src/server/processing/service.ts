import { z } from "zod";
import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW, hasAvifBrand } from "../../avif-preview";
import { isStorageId } from "../../storage-provider";
import { withS3LegacyFallbacks, type StorageResolver } from "../storage-config";
import type { BackupImageRecord } from "../backup/types";
import type { images } from "../db/schema";
import { classifyUpload, IMAGE_DERIVATIVE_KINDS, isManagedKey, MANAGED_FOLDER, mediaUrl, TASK_KINDS, TASK_RESOURCES, uploadPreviewKey, type TaskKind, type UploadPart } from "./model";
import { ProcessingRepository, type BatchClaim, type Resource, type Source, type Upload } from "./repository";
import type { PicImpactStore } from "../store";

const file = z.object({ name: z.string().min(1).max(255), mime: z.string().max(120), size: z.number().int().positive().safe() });
const dimension = z.number().int().positive().max(1_000_000);
const preview = z.object({ mime: z.enum([AVIF_PREVIEW.mime, "image/jpeg"]), size: z.number().int().positive().max(8 * 1024 * 1024), width: dimension, height: dimension });
export const uploadRequest = z.object({ provider: z.string().refine(isStorageId), file, video: file.optional(), previews: z.object({
  thumbnail: preview.refine(({ width, height }) => Math.max(width, height) <= AVIF_PREVIEW.maxEdge),
  gallery: preview.refine(({ width, height }) => width <= AVIF_GALLERY_MAX_WIDTH && height <= 8192),
}).optional() });
const coordinate = (max: number) => z.string().max(32).refine((value) => /^-?\d+(?:\.\d+)?$/.test(value) && Math.abs(Number(value)) <= max).nullable().optional();
export const uploadConfirmation = z.object({ album: z.string().min(1), title: z.string().max(200).optional(), detail: z.string().optional(), labels: z.array(z.string()).max(100).optional(),
  metadata: z.object({ width: dimension, height: dimension, exif: z.record(z.string().max(64), z.string().max(1000)).nullable().optional(),
    lat: coordinate(90), lon: coordinate(180), blurhash: z.string().max(128).regex(/^[A-Za-z0-9+/]+={0,2}$/).optional() }).optional(),
});
export const taskRequest = z.object({ kind: z.enum(TASK_KINDS), ids: z.array(z.string().trim().min(1).max(50)).min(1).max(25) });
export const batchRequest = taskRequest.pick({ kind: true }).extend({ ids: z.array(taskRequest.shape.ids.element).min(1).max(10_000).optional() });

export class ProcessingError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 | 503) { super(message); }
}

export function sourceRevision(source: Pick<Source, "location" | "key" | "size" | "etag" | "modified">) {
  return JSON.stringify([source.location, source.key, source.size, source.etag, source.modified]);
}

export class ProcessingService {
  constructor(
    readonly repo: ProcessingRepository,
    readonly resolve: StorageResolver,
    readonly compressionAvailable = true,
    private readonly store?: Pick<PicImpactStore, "listConfigs">,
  ) {}

  async authorize(input: z.infer<typeof uploadRequest>) {
    const resolution = await this.resolve(input.provider);
    const target = resolution.managed;
    if (!target || resolution.enabled === false) throw new ProcessingError("所选对象存储不可用。", 503);
    const mime = input.file.mime || "application/octet-stream";
    const videoMime = input.video ? input.video.mime || "application/octet-stream" : null;
    const kind = classifyUpload(input.file.name, mime);
    if (!kind || (input.video && (kind !== "image" || classifyUpload(input.video.name, videoMime!) !== "video"))) {
      throw new ProcessingError("所选图片或视频格式不受支持。", 400);
    }
    if (kind === "image" && !input.previews) throw new ProcessingError("上传图片需要提供客户端生成的缩略图和画廊预览。", 400);
    if (kind === "video" && input.previews) throw new ProcessingError("单独上传的视频不接受图片预览。", 400);
    if (Math.max(input.file.size, input.video?.size ?? 0, input.previews?.thumbnail.size ?? 0, input.previews?.gallery.size ?? 0) > resolution.maxUploadBytes) {
      throw new ProcessingError(`文件超过上传限制（${resolution.maxUploadBytes} 字节）。`, 400);
    }
    const id = crypto.randomUUID();
    const folder = [resolution.storageFolder, MANAGED_FOLDER, id].filter(Boolean).join("/");
    const objectKey = (role: string, name: string) => `${folder}/${role}${name.match(/\.[a-z0-9]{1,10}$/i)?.[0].toLowerCase() ?? ""}`;
    const key = objectKey("original", input.file.name);
    const videoKey = input.video ? objectKey("video", input.video.name) : null;
    const ttl = 30 * 60;
    const upload: Upload = { id, provider: input.provider, location: target.location, key, filename: input.file.name, mime,
      size: input.file.size, videoKey, videoMime, videoSize: input.video?.size ?? null, previews: input.previews ?? null, expiresAt: new Date(Date.now() + ttl * 1000) };
    await this.repo.createUpload(upload);
    const sign = async (role: UploadPart, object: string, type: string, size: number) => {
      if ((resolution.provider ?? input.provider) !== "r2" || !target.storage.presignedPutUrl) {
        return { url: `/api/photos/uploads/${id}/objects/${role}`, headers: { "Content-Type": type } };
      }
      const url = await target.storage.presignedPutUrl(object, type, size, ttl);
      const signed = new URL(url).searchParams.get("X-Amz-SignedHeaders")?.split(";") ?? [];
      const headers: Record<string, string> = { "Content-Type": type };
      if (signed.includes("if-none-match")) headers["If-None-Match"] = "*";
      return { url, headers };
    };
    const signPreview = (kind: "thumbnail" | "gallery") => {
      const part = input.previews![kind];
      return sign(kind, uploadPreviewKey(key, kind, part.mime), part.mime, part.size);
    };
    const [original, videoTarget, thumbnail, gallery] = await Promise.all([
      sign("original", key, mime, upload.size), videoKey ? sign("video", videoKey, videoMime!, upload.videoSize!) : null,
      input.previews ? signPreview("thumbnail") : null, input.previews ? signPreview("gallery") : null,
    ]);
    return { id, original, video: videoTarget, previews: thumbnail && gallery ? { thumbnail, gallery } : null };
  }

  async uploadObject(id: string, role: UploadPart, request: Request) {
    const upload = await this.repo.getUpload(id);
    if (!upload || upload.expiresAt <= new Date()) throw new ProcessingError("上传会话已过期。", 409);
    const preview = role === "thumbnail" || role === "gallery" ? upload.previews?.[role] : null;
    const [key, size, mime] = role === "original" ? [upload.key, upload.size, upload.mime]
      : role === "video" ? [upload.videoKey, upload.videoSize, upload.videoMime]
        : preview ? [uploadPreviewKey(upload.key, role, preview.mime), preview.size, preview.mime] : [null, null, null];
    const length = request.headers.get("Content-Length");
    if (!key || !size || !mime || request.headers.get("Content-Type") !== mime || (length !== null && Number(length) !== size)) {
      throw new ProcessingError("上传对象与授权内容不一致。", 400);
    }
    const resolution = await this.resolve(upload.provider);
    const target = resolution.managed;
    if (!target || target.location !== upload.location || resolution.enabled === false) throw new ProcessingError("照片所在的对象存储不可用。", 503);
    if ((resolution.provider ?? upload.provider) === "r2" && target.storage.presignedPutUrl) {
      throw new ProcessingError("此存储必须使用已签名的直传地址。", 400);
    }
    if (size > resolution.maxUploadBytes) throw new ProcessingError("文件超过上传限制。", 400);
    const reader = request.body?.getReader();
    let body: Uint8Array<ArrayBuffer> | undefined;
    let offset = 0;
    if (reader) {
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          if (offset + next.value.length > size) throw new ProcessingError("上传对象与授权内容不一致。", 400);
          body ??= new Uint8Array(size);
          body.set(next.value, offset);
          offset += next.value.length;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
    if (!body || offset !== size) throw new ProcessingError("上传对象与授权内容不一致。", 400);
    if (preview && (mime === AVIF_PREVIEW.mime ? !hasAvifBrand(body.buffer)
      : body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff)) {
      throw new ProcessingError("上传对象与授权内容不一致。", 400);
    }
    await target.storage.put({ key, body, contentType: mime, contentLength: size, ifAbsent: true, signal: request.signal });
  }

  async confirm(id: string, input: z.infer<typeof uploadConfirmation>) {
    const existing = await this.repo.seen(id);
    if (existing) return { id, processing_status: existing.job?.status ?? null };
    const upload = await this.repo.getUpload(id);
    if (!upload || upload.expiresAt <= new Date()) throw new ProcessingError("上传会话已过期。", 409);
    const target = await this.locate(upload.provider, upload.location);
    const verify = async (key: string, size: number, mime: string) => {
      const info = await target.head!(key, AbortSignal.timeout(15_000));
      if (!info) {
        throw new ProcessingError("无法确认上传对象，请检查上传结果。", 409);
      }
      if (info.size !== size || info.mime !== mime || !info.etag || !info.modified) {
        await target.delete?.(key);
        throw new ProcessingError("上传对象与授权内容不一致。", 409);
      }
      return info;
    };
    const videoOnly = classifyUpload(upload.filename, upload.mime) === "video";
    if (!videoOnly && (!upload.previews || !input.metadata)) throw new ProcessingError("缺少客户端生成的图片预览或元数据。", 409);
    const [info] = await Promise.all([verify(upload.key, upload.size, upload.mime),
      upload.videoKey ? verify(upload.videoKey, upload.videoSize!, upload.videoMime!) : null]);
    const source = { ...info, imageId: id, provider: upload.provider, location: upload.location, key: upload.key,
      filename: upload.filename, videoKey: upload.videoKey, videoMime: upload.videoMime };
    const revision = sourceRevision(source);
    const resources = !videoOnly && upload.previews ? await Promise.all(IMAGE_DERIVATIVE_KINDS.map(async (kind): Promise<Resource> => {
      const { mime, size, width, height } = upload.previews![kind];
      const key = uploadPreviewKey(upload.key, kind, mime);
      await verify(key, size, mime);
      return { imageId: id, kind, key, location: upload.location, version: `client-${id}`, revision, width, height };
    })) : [];
    if (!(await this.repo.confirm(upload, { ...source, revision }, { ...input, videoOnly }, resources))) {
      throw new ProcessingError("上传会话已过期。", 409);
    }
    return { id, processing_status: null };
  }

  async locate(provider: string, location: string) {
    const target = (await this.resolve(provider)).managed;
    if (!target || target.location !== location) throw new ProcessingError("照片所在的对象存储不可用。", 503);
    return target.storage;
  }

  async presentation(ids: string[], publicOnly: boolean) {
    const rows = await this.repo.presentation(ids, publicOnly);
    return rows.map(({ image, job, thumbnail, gallery, source }) => {
      const videoOnly = !job && classifyUpload(source.filename, source.mime) === "video";
      const originalUrl = videoOnly ? null : mediaUrl(image.id, "original");
      const previewUrl = thumbnail
        ? mediaUrl(image.id, "thumbnail", thumbnail.version)
        : image.preview_url ?? (image.url || !job || job.status === "failed" || job.status === "cancelled" ? originalUrl : null);
      return {
        id: image.id, url: originalUrl,
        video_url: videoOnly || source.videoKey ? mediaUrl(image.id, "video") : image.video_url ?? null,
        preview_url: previewUrl,
        preview_width: thumbnail?.width ?? null,
        gallery_url: gallery ? mediaUrl(image.id, "gallery", gallery.version) : null,
        gallery_width: gallery?.width ?? null,
        processing_status: job?.status ?? null, media_managed: true,
        width: image.width, height: image.height, blurhash: image.blurhash, exif: image.exif, lat: image.lat, lon: image.lon,
      };
    });
  }

  async decorate<T extends Pick<BackupImageRecord, "id">>(items: T[], publicOnly: boolean) {
    const values = new Map((await this.presentation(items.map((item) => item.id), publicOnly)).map((item) => [item.id, item]));
    return items.map((item) => {
      const managed = values.get(item.id);
      if (!managed) return item;
      const { image_key: _, ...safe } = item as T & { image_key?: string };
      return { ...safe, ...managed };
    });
  }

  async submitTask(kind: TaskKind, ids: string[], resolveOriginal: (image: typeof images.$inferSelect) => Promise<Source | null>) {
    this.requireTaskCapability(kind);
    const uniqueIds = [...new Set(ids)];
    const scheduled = await this.repo.enqueue(uniqueIds, [...TASK_RESOURCES[kind]], resolveOriginal);
    const accepted = new Set(scheduled);
    return { scheduled, skipped: uniqueIds.filter((id) => !accepted.has(id)) };
  }

  async startBatch(kind: TaskKind, ids?: string[]) {
    this.requireTaskCapability(kind);
    const batch = await this.repo.startBatch(kind, ids);
    if (!batch) throw new ProcessingError("已有全量任务正在执行。", 409);
    return batch;
  }

  async enqueueBatchItem(batch: BatchClaim) {
    if (!this.store) throw new Error("Task processor is missing storage configuration");
    await this.repo.enqueue([batch.imageId], [...TASK_RESOURCES[batch.kind]], this.originalResolver(this.store), batch);
  }

  private requireTaskCapability(kind: TaskKind) {
    if (kind === "compression" && !this.compressionAvailable) {
      throw new ProcessingError("当前部署未配置图片压缩服务。", 503);
    }
  }

  originalResolver(store: Pick<PicImpactStore, "listConfigs">) {
    let valuesPromise: Promise<Map<string, string>> | undefined;
    return async (image: typeof images.$inferSelect): Promise<Source | null> => {
      if ((!image.url && !image.image_key) || (image.url && image.url === image.video_url)) return null;
      const values = await (valuesPromise ??= store.listConfigs().then((rows) => withS3LegacyFallbacks(new Map(
        rows.map((row) => [row.config_key, row.config_value ?? ""]),
      ))));
      const selected = photoStorageId(image);
      const providers = selected ? [selected] : [values.get("storage.driver"), "s3", "r2"].filter(isStorageId);
      for (const provider of new Set(providers)) {
        const target = (await this.resolve(provider, values)).managed;
        if (!target?.storage.head) continue;
        const base = target.storage.url("", "http://picimpact.invalid");
        const proxy = /^https?:\/\/[^/]+\/api\/storage\//i.test(image.url ?? "");
        if (!selected && !image.image_key && /^https?:\/\//i.test(image.url ?? "") && !proxy && !image.url?.startsWith(base)) continue;
        const key = image.image_key ?? (image.url?.startsWith(base)
          ? deriveKeyFromUrl(image.url.slice(base.length)) : downloadObjectKey(image, target.storageFolder));
        if (!key || isManagedKey(key)) continue;
        try {
          const info = await target.storage.head(key, AbortSignal.timeout(5_000));
          if (!info?.etag || !info.modified) continue;
          const source = {
            ...info, imageId: image.id, provider, location: target.location, key,
            filename: image.image_name || key.split("/").at(-1)!, videoKey: null, videoMime: null,
          };
          return { ...source, revision: sourceRevision(source) };
        } catch {
          continue;
        }
      }
      return null;
    };
  }
}

export function downloadObjectKey(
  image: { image_key?: string | null; storage_id?: string | null; url?: string | null },
  storageFolder: string,
) {
  const raw = image.image_key || deriveKeyFromUrl(image.url ?? null);
  if (!raw) return null;
  if (image.image_key && isStorageId(image.storage_id)) return image.image_key;
  const stripped = storageFolder && raw.startsWith(`${storageFolder}/`) ? raw.slice(storageFolder.length + 1) : raw;
  return storageFolder ? `${storageFolder}/${stripped}` : stripped;
}

export function photoStorageId(image: Pick<BackupImageRecord, "storage_id" | "url">) {
  if (isStorageId(image.storage_id)) return image.storage_id;
  if (!image.url) return undefined;
  try {
    const url = new URL(image.url, "http://localhost");
    const id = url.searchParams.get("storage");
    if (url.pathname.startsWith("/api/storage/") && isStorageId(id)) return id;
  } catch {}
  return undefined;
}

export function deriveKeyFromUrl(url: string | null): string | null {
  if (!url) return null;
  let key = url.split("?")[0];
  if (/^https?:\/\//i.test(key)) {
    const match = key.match(/^https?:\/\/[^/]+(\/.*)$/);
    if (!match) return null;
    key = match[1].slice(1);
  }
  return key.replace(/^\/?api\/storage\//, "").split("/").map((segment) => {
    try { return decodeURIComponent(segment); } catch { return segment; }
  }).join("/");
}

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import { type Context, type Next } from "hono";

import { isReservedAlbumRoute } from "../album-route";
import { AVIF_PREVIEW, hasAvifBrand } from "../avif-preview";
import { isLibraryDimension, libraryDimensions, type LibraryGroup } from "../library";
import { livePhotoExtension, uploadContentType } from "../live-photo-file";
import { isNamedStorage, isStorageId, isStorageProvider, type StorageProfile, type UploadStorage } from "../storage-provider";
import { BackupValidationError, parseBackupEnvelope } from "./backup/format";
import type { BackupImageRecord, BackupImportMode, BackupJsonValue } from "./backup/types";
import { encodePath, StorageWriteDeniedError, type ObjectStorage } from "./storage";
import { listStorageProfiles, STORAGE_KEYS, STORAGE_LOCATION_KEYS, STORAGE_REQUIRED, storageProfileKey, storageValues, withS3LegacyFallbacks, type StorageResolver } from "./storage-config";
import type { PicImpactStore } from "./store";
import { exportBackup, importBackup } from "./store";
import { compatibleLiveVideoKey, hasLegacyLivePhoto, streamLivePhotoZip } from "./live-photo";
import { classifyUpload, isManagedKey, PROCESSING_STATUSES } from "./processing/model";
import { batchRequest, deriveKeyFromUrl, downloadObjectKey, jobRequest, photoStorageId, ProcessingError, taskRequest, uploadConfirmation, uploadRequest, type ProcessingService } from "./processing/service";

type AuthHandler = {
  handler(request: Request): Response | Promise<Response>;
  isRegistrationOpen(): Promise<boolean>;
  api: {
    getSession(input: { headers: Headers }): Promise<unknown>;
  };
};

const photoInputSchema = z.object({
  id: z.string().min(1),
  image_name: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  preview_url: z.string().nullable().optional(),
  video_url: z.string().nullable().optional(),
  image_key: z.string().nullable().optional(),
  storage_id: z.string().refine(isStorageId).nullable().optional(),
  blurhash: z.string().nullable().optional(),
  exif: z.any().nullable().optional(),
  labels: z.any().nullable().optional(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  lon: z.string().nullable().optional(),
  lat: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
  type: z.number().int().optional(),
  show: z.number().int().optional(),
  show_on_mainpage: z.number().int().optional(),
  sort: z.number().int().optional(),
  del: z.number().int().optional(),
});
const photoUpdateSchema = photoInputSchema.omit({ id: true }).partial();
const livePhotoInput = photoInputSchema.pick({ image_name: true, preview_url: true, blurhash: true, exif: true, labels: true,
  width: true, height: true, lon: true, lat: true, title: true, detail: true }).extend({
  id: z.uuid(),
  album: z.string().min(1),
  storage: z.string().refine(isStorageId).optional(),
  photoKey: z.string().min(1).max(1024),
  videoKey: z.string().min(1).max(1024),
});

const albumBindSchema = z.object({
  album_value: z.string().min(1),
});

const albumShowSchema = z.object({
  show: z.number().int().min(0).max(1),
});

const batchDeleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});

const batchAlbumSchema = batchDeleteSchema.extend({
  album_value: albumBindSchema.shape.album_value.nullable(),
});

const batchVisibilitySchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  field: z.enum(["show", "show_on_mainpage"]),
  value: z.number().int().min(0).max(1),
});

const albumInputSchema = z.object({
  album_value: z.string().min(1),
  name: z.string().min(1),
  detail: z.string().nullable().optional(),
  show: z.number().int().optional(),
  sort: z.number().int().optional(),
  license: z.string().nullable().optional(),
  image_sorting: z.number().int().optional(),
  del: z.number().int().optional(),
});

const STORAGE_CONFIG_KEYS = [...STORAGE_KEYS.s3, ...STORAGE_KEYS.r2];

// 站点展示配置（对齐 v3 的 configs key：custom_title / custom_favicon_url / custom_author / umami_*）
const SITE_CONFIG_KEYS = {
  title: "custom_title",
  faviconUrl: "custom_favicon_url",
  author: "custom_author",
  umamiHost: "umami_host",
  umamiAnalytics: "umami_analytics",
} as const;

const DEFAULT_SITE_TITLE = "PicImpact";

const siteConfigSchema = z
  .object({
    title: z.string().trim().max(100).optional(),
    faviconUrl: z.union([z.literal(""), z.string().trim().url()]).optional(),
    author: z.string().trim().max(100).optional(),
    umamiHost: z.union([z.literal(""), z.string().trim().url()]).optional(),
    umamiAnalytics: z.string().trim().max(200).optional(),
  })
  .refine((input) => Object.keys(input).length > 0, { message: "至少提供一个配置项" });

const STORAGE_CONFIG_KEY_SET = new Set<string>(STORAGE_CONFIG_KEYS);

const storageConfigSchema = z.record(z.string(), z.string());
const newStorageSchema = z.object({
  provider: z.enum(["s3", "r2"]), name: z.string().trim().min(1).max(80), values: storageConfigSchema,
});
const storageUpdateSchema = newStorageSchema.omit({ provider: true }).extend({ enabled: z.boolean() }).partial();

function jsonError(message: string, status = 400, details?: unknown) {
  return {
    code: status,
    message,
    ...(details === undefined ? {} : { details }),
  };
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HTTPInputError("Invalid request body", result.error.flatten());
  }
  return result.data;
}

class HTTPInputError extends Error {
  constructor(
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HTTPInputError";
  }
}

function parseAlbumInput(value: unknown) {
  const input = parseBody(albumInputSchema, value);
  if (!input.album_value.startsWith("/")) throw new HTTPInputError("The route must start with /");
  if (isReservedAlbumRoute(input.album_value)) throw new HTTPInputError("This route is reserved by the system");
  return input;
}

export function createApp(options: {
  store: PicImpactStore;
  auth?: AuthHandler;
  storage?: ObjectStorage;
  maxUploadBytes?: number;
  storageResolver?: StorageResolver;
  processing?: ProcessingService;
}) {
  const app = new Hono();
  const resolveStorage: StorageResolver = async (id, snapshot) =>
    options.storageResolver?.(id, snapshot) ?? {
      storage: isNamedStorage(id) ? null : options.storage ?? null,
      maxUploadBytes: options.maxUploadBytes ?? 200 * 1024 * 1024,
      storageFolder: "",
    };
  const configuredValues = async () => withS3LegacyFallbacks(new Map(
    (await options.store.listConfigs()).map((row) => [row.config_key, row.config_value ?? ""]),
  ));
  async function profiles() {
    const values = await configuredValues();
    const data = listStorageProfiles(values);
    if (!data.some(({ id }) => id === "r2") && (await resolveStorage("r2", values)).storage) {
      data.push({ id: "r2", provider: "r2", name: "Cloudflare R2", enabled: true, ready: false, binding: true, values: {} });
    }
    return { values, data };
  }
  app.use(
    "/api/*",
    cors({
      origin: "*",
      allowHeaders: ["Content-Type", "Authorization"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    }),
  );

  app.on(["GET", "POST"], "/api/auth/*", (c) => {
    if (!options.auth) {
      return c.json(jsonError("Authentication requires DATABASE_URL", 503), 503);
    }
    return options.auth.handler(c.req.raw);
  });

  const requireAuth = async (c: Context, next: Next) => {
    if (!options.auth) {
      await next();
      return;
    }
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) {
      c.res = c.json(jsonError("Authentication required", 401), 401);
      return;
    }
    await next();
  };

  app.use("/api/photos", requireAuth);
  app.use("/api/photos/*", requireAuth);
  app.use("/api/albums", requireAuth);
  app.use("/api/albums/*", requireAuth);
  app.use("/api/config", requireAuth);
  app.use("/api/config/*", requireAuth);
  app.use("/api/storage-config", requireAuth);
  app.use("/api/storage-config/*", requireAuth);
  app.use("/api/storage-profiles", async (c, next) => { c.header("Cache-Control", "no-store"); await next(); });
  app.use("/api/storage-profiles/*", async (c, next) => { c.header("Cache-Control", "no-store"); await next(); });
  app.use("/api/storage-profiles", requireAuth);
  app.use("/api/storage-profiles/*", requireAuth);
  app.use("/api/site", requireAuth);
  app.use("/api/site/*", requireAuth);
  app.use("/api/backup", requireAuth);
  app.use("/api/backup/*", requireAuth);
  app.use("/api/admin", requireAuth);
  app.use("/api/admin/*", requireAuth);

  const processing = options.processing;
  const decorate = async <T extends { id: string }>(items: T[], publicOnly: boolean) =>
    processing ? processing.decorate(items, publicOnly) : items;
  if (processing) {
    app.get("/api/photos/uploads/capabilities", async (c) => c.json({
      data: { s3: false, r2: await processing.available() },
    }));
    app.post("/api/photos/uploads/authorize", async (c) => {
      const input = parseBody(uploadRequest, await c.req.json().catch(() => null));
      return c.json(await processing.authorize(input), 201);
    });
    app.post("/api/photos/uploads/:id/confirm", async (c) => {
      const input = parseBody(uploadConfirmation, await c.req.json().catch(() => null));
      if (!(await options.store.listAlbums()).some((album) => album.album_value === input.album && album.del === 0)) {
        return c.json(jsonError("找不到所选相册", 400), 400);
      }
      return c.json({ data: await processing.confirm(c.req.param("id"), input) }, 201);
    });
    app.get("/api/admin/processing", async (c) => c.json({ data: await processing.repo.statistics() }));
    app.get("/api/admin/tasks", async (c) => {
      const query = parseBody(z.object({
        page: z.coerce.number().int().min(1).max(100_000).default(1),
        status: z.enum(PROCESSING_STATUSES).optional(),
        batch: z.uuid().optional(),
      }), c.req.query());
      const rows = await processing.repo.tasks(query.page, query.status, query.batch);
      c.header("Cache-Control", "private, no-store");
      return c.json({ data: rows.slice(0, 25), hasNext: rows.length > 25, compressionAvailable: processing.compressionAvailable });
    });
    app.post("/api/admin/tasks", async (c) => {
      const { kind, ids } = parseBody(taskRequest, await c.req.json().catch(() => null));
      const result = await processing.submitTask(kind, ids, processing.originalResolver(options.store));
      return c.json({ data: result }, 202);
    });
    app.get("/api/admin/tasks/batches", async (c) => {
      const { page } = parseBody(z.object({ page: z.coerce.number().int().min(1).max(100_000).default(1) }), c.req.query());
      c.header("Cache-Control", "private, no-store");
      return c.json({ ...await processing.repo.batches(page), compressionAvailable: processing.compressionAvailable });
    });
    app.post("/api/admin/tasks/batches", async (c) => {
      const { kind, ids } = parseBody(batchRequest, await c.req.json().catch(() => null));
      return c.json({ data: await processing.startBatch(kind, ids) }, 202);
    });
    app.get("/api/admin/tasks/batches/:id", async (c) => {
      const id = parseBody(z.uuid(), c.req.param("id"));
      const { page } = parseBody(z.object({ page: z.coerce.number().int().min(1).max(100_000).default(1) }), c.req.query());
      c.header("Cache-Control", "private, no-store");
      const detail = await processing.repo.batchDetail(id, page);
      return detail ? c.json({ data: detail }) : c.json(jsonError("找不到这项任务。", 404), 404);
    });
    app.post("/api/admin/tasks/batches/:id/cancel", async (c) => {
      const id = parseBody(z.uuid(), c.req.param("id"));
      const cancelled = await processing.repo.cancelBatch(id);
      return cancelled ? c.json({ data: { cancelled } }) : c.json(jsonError("任务不存在或已结束，无法取消。", 409), 409);
    });
    app.post("/api/admin/tasks/batches/:id/items/:imageId/retry", async (c) => {
      const id = parseBody(z.uuid(), c.req.param("id"));
      const scheduled = await processing.repo.retry(c.req.param("imageId"), id);
      return scheduled ? c.json({ data: { scheduled } }, 202) : c.json(jsonError("任务不存在或当前无法重试。", 409), 409);
    });
    app.get("/api/admin/tasks/:id", async (c) => {
      c.header("Cache-Control", "private, no-store");
      const task = await processing.repo.task(c.req.param("id"));
      return task ? c.json({ data: task }) : c.json(jsonError("找不到这项任务。", 404), 404);
    });
    app.post("/api/admin/tasks/:id/cancel", async (c) => {
      const { runId } = parseBody(z.object({ runId: z.string().max(100).nullable() }), await c.req.json().catch(() => null));
      const cancelled = await processing.repo.cancelTask(c.req.param("id"), runId);
      return cancelled ? c.json({ data: { cancelled } }) : c.json(jsonError("任务状态已变化，无法取消。", 409), 409);
    });
    app.post("/api/admin/tasks/:id/retry", async (c) => {
      const scheduled = await processing.repo.retry(c.req.param("id"));
      return scheduled ? c.json({ data: { scheduled } }, 202) : c.json(jsonError("任务不存在或当前无法重试。", 409), 409);
    });
    app.post("/api/photos/:id/processing", async (c) => {
      const input = parseBody(jobRequest, await c.req.json().catch(() => null));
      return c.json({ data: { scheduled: await processing.manage(c.req.param("id"), input) } });
    });
    const status = (publicOnly: boolean) => async (c: Context) => {
      const ids = [...new Set(c.req.queries("id") ?? [])];
      if (ids.length > 100 || ids.some((id) => id.length > 50)) return c.json(jsonError("Invalid photo IDs", 400), 400);
      c.header("Cache-Control", "private, no-store");
      return c.json({ data: await processing.presentation(ids, publicOnly) });
    };
    app.get("/api/photos/processing", status(false));
    app.get("/api/public/processing", status(true));

    const media = async (c: Context) => {
      const notFound = () => c.json(jsonError("Object not found", 404), 404);
      c.header("Cache-Control", "private, no-store");
      const id = c.req.param("id")!;
      const kind = c.req.param("kind");
      const version = c.req.param("version");
      const [row] = await processing.repo.presentation([id], false);
      if (!row) return notFound();
      const publicPhoto = row.image.show === 0;
      if (!publicPhoto && options.auth && !(await options.auth.api.getSession({ headers: c.req.raw.headers }))) return notFound();
      const { source } = row;
      const videoOnly = classifyUpload(source.filename, source.mime) === "video";
      const isDerivative = kind === "thumbnail" || kind === "gallery";
      const derivative = isDerivative ? row[kind] : null;
      if (isDerivative && (!derivative?.key || !derivative.location || version !== derivative.version)) return notFound();
      if (!isDerivative && version) return notFound();
      const key = isDerivative ? derivative?.key : kind === "video" ? source.videoKey ?? (videoOnly ? source.key : null)
        : kind === "original" && !videoOnly ? source.key : null;
      if (!key) return notFound();
      const storage = await processing.locate(source.provider, derivative?.location ?? source.location);
      const etag = isDerivative ? `"${version}"` : undefined;
      const headers = new Headers({
        "Cache-Control": publicPhoto && isDerivative ? "private, no-cache" : "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Type": isDerivative ? AVIF_PREVIEW.mime : kind === "video" ? source.videoMime ?? source.mime : source.mime,
      });
      if (etag) headers.set("ETag", etag);
      if (etag && publicPhoto && c.req.header("If-None-Match") === etag) return new Response(null, { status: 304, headers });
      const object = await storage.stream!(key, { signal: c.req.raw.signal, etag: key === source.key ? source.etag : undefined,
        range: isDerivative ? undefined : c.req.header("Range") });
      if (!object) return notFound();
      for (const name of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
        const value = object.headers.get(name);
        if (value) headers.set(name, value);
      }
      const response = new Response(object.body, { status: object.status, headers });
      return response;
    };
    app.get("/api/media/:id/:kind", media);
    app.get("/api/media/:id/:kind/:version", media);
  }

  app.get("/api/session", async (c) => {
    c.header("Cache-Control", "no-store");
    if (!options.auth) {
      return c.json({
        configured: false,
        authenticated: true,
        registrationOpen: false,
        session: null,
      });
    }
    const session = await options.auth.api.getSession({ headers: c.req.raw.headers });
    return c.json({
      configured: true,
      authenticated: Boolean(session),
      registrationOpen: await options.auth.isRegistrationOpen(),
      session,
    });
  });

  /**
   * GET /api/public/site
   *
   * 公开端站点展示配置：网站标题 / favicon / 作者 / Umami 统计。
   * 前端启动时读取并应用到 document.title、favicon 与 Umami 脚本注入。
   */
  app.get("/api/public/site", async (c) => {
    c.header("Cache-Control", "public, max-age=60");
    const config = await readSiteConfig(options.store);
    const umamiAnalytics = config.umamiAnalytics.trim();
    const umamiHost = config.umamiHost.trim() || (umamiAnalytics ? "https://cloud.umami.is/script.js" : "");
    return c.json({ data: { ...config, umamiHost, umamiAnalytics } });
  });

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      app: "picimpact-web",
      version: "4.0.0",
      storage: options.store.getSource(),
    }),
  );

  app.get("/api/public/albums", async (c) =>
    c.json({
      data: await options.store.listPublicAlbums(),
    }),
  );

  async function decorateLibraryGroups(groups: LibraryGroup[]) {
    const uniqueCovers = new Map(groups.flatMap(({ covers }) => covers.map((cover) => [cover.id, cover] as const)));
    const covers = new Map((await decorate([...uniqueCovers.values()], true))
      .map(({ id, preview_url, blurhash }) => [id, { id, preview_url, blurhash }]));
    return (section: LibraryGroup[]) => section.map((group) => ({
      ...group,
      covers: group.covers.map((cover) => covers.get(cover.id) ?? cover),
    }));
  }

  app.get("/api/public/library", async (c) => {
    const dimension = c.req.query("dimension") ?? "year";
    if (!isLibraryDimension(dimension)) return c.json(jsonError("Invalid library dimension", 400), 400);
    const groups = await options.store.listPublicLibrary(dimension);
    const decorateSection = await decorateLibraryGroups(groups);
    return c.json({ data: decorateSection(groups) });
  });

  app.get("/api/public/library/overview", async (c) => {
    const overview = await options.store.getPublicLibraryOverview();
    const decorateSection = await decorateLibraryGroups(Object.values(overview).flat());
    return c.json({ data: Object.fromEntries(libraryDimensions.map((dimension) => [
      dimension, decorateSection(overview[dimension]),
    ])) });
  });

  app.get("/api/public/images", async (c) => {
    const page = Number(c.req.query("page") ?? 1);
    const pageSize = Number(c.req.query("pageSize") ?? c.req.query("limit") ?? 24);
    const album = c.req.query("album") ?? "/";
    const dimension = c.req.query("dimension");
    const value = c.req.query("value");
    if ((dimension !== undefined || value !== undefined) && (!isLibraryDimension(dimension) || !value?.trim())) {
      return c.json(jsonError("Invalid library filter", 400), 400);
    }
    const library = isLibraryDimension(dimension) && value ? { dimension, value } : undefined;
    const result = await options.store.listPublicImages({ album, library, page, pageSize });
    return c.json({ ...result, data: await decorate(result.data, true) });
  });

  /**
   * GET /api/public/map
   *
   * 公开地图图片：所有已展示且带有效经纬度的照片，供 /map 地图打点（对齐 v3 fetchMapImages）。
   */
  app.get("/api/public/map", async (c) => {
    c.header("Cache-Control", "public, max-age=60");
    return c.json({ data: await decorate(await options.store.listMapImages(), true) });
  });

  app.get("/api/public/images/:id", async (c) => {
    const id = c.req.param("id");
    const image = await options.store.getPublicImage(id);
    if (!image) return c.json(jsonError("Image not found", 404), 404);
    const requestedAlbum = c.req.query("album");
    const album = image.album_value ?? "/";
    let sequence = await options.store.getPublicImageNeighbors(id, requestedAlbum ?? album);
    if (sequence.index < 0 && requestedAlbum !== undefined && requestedAlbum !== album) {
      sequence = await options.store.getPublicImageNeighbors(id, album);
    }
    const [data, ...items] = await decorate([image, ...sequence.items.filter((item) => item.id !== id)], true);
    const byId = new Map([data, ...items].map((item) => [item.id, item]));
    return c.json({
      data,
      neighbors: {
        previous: sequence.previous ? { id: sequence.previous.id } : null,
        next: sequence.next ? { id: sequence.next.id } : null,
      },
      window: {
        index: Math.max(0, sequence.index),
        total: sequence.total || 1,
        items: (sequence.items.length ? sequence.items : [image]).map(({ id }) => {
          const item = byId.get(id)!;
          return { id, title: item.title || item.image_name, blurhash: item.blurhash,
            preview_url: item.preview_url === item.url || item.preview_url === item.video_url ? null : item.preview_url };
        }),
      },
    });
  });

  /**
   * GET /api/public/download/config
   *
   * 对齐 v3 的 direct-download 业务：返回 S3/R2 各自的直链下载开关，
   * 每个标志 = 配置开关开启 && 当前存储实现支持 presign（R2 binding 不支持时
   * 前端自动回落到代理下载）。driver 作为前端缺省 storage 参数。
   */
  app.get("/api/public/download/config", async (c) => {
    const values = await configuredValues();
    const presignSupported = async (provider: string) => {
      const { storage } = await resolveStorage(provider, values);
      return typeof storage?.presignedGetUrl === "function";
    };
    const directDownloadIds = (await Promise.all(listStorageProfiles(values).map(async (profile) => {
      if (!isNamedStorage(profile.id)) return null;
      const key = profile.provider === "s3" ? "s3_direct_download" : "storage.r2.direct_download";
      return profile.values[key] === "true" && await presignSupported(profile.id) ? profile.id : null;
    }))).filter(Boolean);
    c.header("Cache-Control", "private, max-age=60");
    return c.json({
      data: {
        s3DirectDownload:
          values.get("s3_direct_download") === "true" && (await presignSupported("s3")),
        r2DirectDownload:
          values.get("storage.r2.direct_download") === "true" && (await presignSupported("r2")),
        driver: values.get("storage.driver") || "",
        ...(directDownloadIds.length ? { directDownloadIds } : {}),
      },
    });
  });

  app.get("/api/public/download/:id/presigned", async (c) => {
    const image = await options.store.getPublicImage(c.req.param("id"));
    if (!image) return c.json(jsonError("Image not found", 404), 404);
    if (hasLegacyLivePhoto(image)) return c.json(jsonError("Use Photos to save this Live Photo", 404), 404);
    if (processing) {
      const source = await processing.repo.seen(c.req.param("id"));
      if (source?.source.videoKey) return c.json(jsonError("Use Photos to save this Live Photo", 404), 404);
      if (image && source) {
        const storage = await processing.locate(source.source.provider, source.source.location);
        if (storage.presignedGetUrl) {
          const url = await storage.presignedGetUrl(source.source.key);
          c.header("Cache-Control", "private, max-age=60");
          return c.json({ data: { url, filename: deriveDownloadFilename(image.image_name, image.image_name) } });
        }
      }
    }
    const selection = c.req.query("storage");
    if (selection !== undefined && !isStorageId(selection)) {
      return c.json(jsonError("Unsupported storage type", 400), 400);
    }
    const id = photoStorageId(image) ?? (isStorageProvider(selection) ? selection : undefined);
    const { storage, storageFolder, directDownload } = await resolveStorage(id);
    if (!storage?.presignedGetUrl || (isNamedStorage(id) && !directDownload)) {
      return c.json(jsonError("Presigned download is not available for the current storage", 400), 400);
    }
    const key = downloadObjectKey(image, storageFolder);
    if (!key) return c.json(jsonError("Image URL not found", 404), 404);
    const url = await storage.presignedGetUrl(key);
    c.header("Cache-Control", "private, max-age=60");
    return c.json({
      data: { url, filename: deriveDownloadFilename(image.image_name, image.url) },
    });
  });

  app.get("/api/public/download/:id", async (c) => {
    const selection = c.req.query("storage");
    if (selection !== undefined && !isStorageId(selection)) {
      return c.json(jsonError("Unsupported storage type", 400), 400);
    }
    const image = await options.store.getPublicImage(c.req.param("id"));
    if (!image) return c.json(jsonError("Image not found", 404), 404);
    if (hasLegacyLivePhoto(image)) return c.json(jsonError("Use Photos to save this Live Photo", 404), 404);
    if (processing) {
      const source = await processing.repo.seen(c.req.param("id"));
      if (source?.source.videoKey) return c.json(jsonError("Use Photos to save this Live Photo", 404), 404);
      if (image && source) {
        const storage = await processing.locate(source.source.provider, source.source.location);
        const object = await storage.stream?.(source.source.key, { signal: c.req.raw.signal });
        if (!object) return c.json(jsonError("Object not found", 404), 404);
        const contentLength = object.headers.get("Content-Length");
        return new Response(object.body, {
          status: object.status,
          headers: {
            "Content-Type": source.source.mime,
            ...(contentLength === null ? {} : { "Content-Length": contentLength }),
            "Content-Disposition": buildContentDisposition(deriveDownloadFilename(image.image_name, image.image_name)),
            "Cache-Control": "private, no-store",
          },
        });
      }
    }
    const { storage, storageFolder } = await resolveStorage(photoStorageId(image) ?? (isStorageProvider(selection) ? selection : undefined));
    if (!storage) return c.json(jsonError("Object storage is not configured", 503), 503);
    const key = downloadObjectKey(image, storageFolder);
    if (!key) return c.json(jsonError("Image URL not found", 404), 404);
    const object = await storage.get(key);
    if (!object) return c.json(jsonError("Object not found", 404), 404);
    return new Response(object.body as unknown as BodyInit, {
      headers: {
        "Content-Type": object.contentType,
        "Content-Length": String(object.body.byteLength),
        "Content-Disposition": buildContentDisposition(
          deriveDownloadFilename(image.image_name, image.url),
        ),
        "Cache-Control": "private, no-store",
      },
    });
  });

  const nativeLivePhoto = async (c: Context) => {
    c.header("Cache-Control", "private, no-store");
    const notFound = () => c.json(jsonError("Live Photo resources not found", 404), 404);
    const id = c.req.param("id")!;
    const resource: string | undefined = c.req.param("resource") || undefined;
    if (resource !== undefined && resource !== "photo" && resource !== "video" && resource !== "zip") return notFound();
    let image = await options.store.getPublicImage(id);
    if (!image) {
      if (options.auth && !(await options.auth.api.getSession({ headers: c.req.raw.headers }))) return notFound();
      image = (await options.store.listImages()).find((photo) => photo.id === id && photo.del === 0) ?? null;
    }
    if (!image) return notFound();
    const source = (await processing?.repo.seen(id))?.source;
    const legacyVideo = hasLegacyLivePhoto(image) ? deriveKeyFromUrl(image.video_url) : null;
    const videoName = source?.videoKey ?? legacyVideo;
    const photoName = source?.filename || image.image_name || image.image_key || deriveKeyFromUrl(image.url);
    if (!videoName || !photoName) return notFound();
    if (source && classifyUpload(source.filename, source.mime) !== "image") return notFound();
    const resolveCompatible = () => resolveStorage(photoStorageId(image));
    let compatible: ReturnType<typeof resolveCompatible> | undefined;
    let managedStorage: ReturnType<ProcessingService["locate"]> | undefined;
    const readPart = async (part: "photo" | "video") => {
      const managed = source && (part === "photo" || source.videoKey);
      const target = managed ? null : await (compatible ??= resolveCompatible());
      const storage = managed ? await (managedStorage ??= processing!.locate(source!.provider, source!.location)) : target?.storage;
      if (!storage) return null;
      const key = part === "photo" ? source?.key ?? downloadObjectKey(image, target?.storageFolder ?? "")
        : source?.videoKey ?? compatibleLiveVideoKey(image, storage, new URL(c.req.url).origin, target?.storageFolder ?? "");
      if (!key || (!managed && isManagedKey(key))) return null;
      return readOriginal(storage, key, c.req.raw.signal, part === "photo" ? source?.etag : undefined);
    };
    if (resource === "zip") {
      const photo = await readPart("photo");
      if (!photo?.body) return notFound();
      let video: Response | null;
      try {
        video = await readPart("video");
      } catch (error) {
        await photo.body.cancel().catch(() => {});
        throw error;
      }
      if (!video?.body) {
        await photo.body.cancel().catch(() => {});
        return notFound();
      }
      const stem = photoName.split(/[\\/]/).at(-1)?.replace(/\.[^.]+$/, "")
        .replace(/[<>:"|?*\x00-\x1f\x7f]/g, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 100) || "live-photo";
      const ext = (name: string, fallback: string) => /\.([a-z\d]{1,10})$/i.exec(name)?.[1].toLowerCase() ?? fallback;
      const stillName = `${stem}.${ext(photoName, "image")}`;
      const motionName = `${stem}.${ext(videoName, "video")}`;
      return new Response(streamLivePhotoZip([
        { name: stillName, body: photo.body },
        { name: stillName === motionName ? `${stem}-video.${ext(videoName, "video")}` : motionName, body: video.body },
      ]), { headers: { "Content-Type": "application/zip", "Content-Disposition": buildContentDisposition(`${stem}.zip`),
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    }
    const photoExtension = livePhotoExtension(photoName);
    const videoExtension = livePhotoExtension(videoName);
    if (!photoExtension || photoExtension === "mov" || videoExtension !== "mov") return notFound();
    if (resource === undefined) return c.json({ photoExtension, videoExtension });
    const object = await readPart(resource);
    if (!object) return notFound();
    const headers = new Headers({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Type": resource === "video" ? "video/quicktime" : photoExtension === "jpg" ? "image/jpeg" : `image/${photoExtension}`,
    });
    const size = object.headers.get("Content-Length");
    if (size !== null) headers.set("Content-Length", size);
    return new Response(object.body, { headers });
  };
  app.get("/api/live-photos/:id", nativeLivePhoto);
  app.get("/api/live-photos/:id/:resource", nativeLivePhoto);

  app.get("/api/admin/dashboard", async (c) => {
    const data = await options.store.getDashboard();
    return c.json({ data: { ...data, recentUploads: await decorate(data.recentUploads, false) } });
  });

  app.get("/api/photos", async (c) => {
    const query = c.req.query();
    const page = await options.store.listAdminImages({
      album: query.album,
      show: query.show === undefined || query.show === "" ? undefined : Number(query.show),
      camera: query.camera,
      lens: query.lens,
      page: query.page ? Number(query.page) : undefined,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
      focus: query.focus,
    });
    return c.json({
      data: await decorate(page.data, false),
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
      pages: page.pages,
    });
  });

  app.get("/api/photos/camera-lens-list", async (c) => {
    const images = await options.store.listImages();
    const cameras = new Set<string>();
    const lenses = new Set<string>();
    for (const image of images) {
      if (image.del !== 0) continue;
      const exif =
        image.exif && typeof image.exif === "object" && !Array.isArray(image.exif)
          ? (image.exif as Record<string, unknown>)
          : null;
      const model = typeof exif?.model === "string" && exif.model.trim() ? exif.model.trim() : null;
      const lensModel =
        typeof exif?.lens_model === "string" && exif.lens_model.trim() ? exif.lens_model.trim() : null;
      if (model) cameras.add(model);
      if (lensModel) lenses.add(lensModel);
    }
    return c.json({
      data: { cameras: [...cameras].sort(), lenses: [...lenses].sort() },
    });
  });

  app.post("/api/photos/batch-delete", async (c) => {
    const input = parseBody(batchDeleteSchema, await c.req.json().catch(() => null));
    const deleted = await options.store.deleteImages(input.ids);
    return c.json({ data: { deleted } });
  });

  app.post("/api/photos/batch-visibility", async (c) => {
    const input = parseBody(batchVisibilitySchema, await c.req.json().catch(() => null));
    const updated = await options.store.updateImagesVisibility(input.ids, input.field, input.value);
    return c.json({ data: { updated } });
  });

  app.post("/api/photos/batch-album", async (c) => {
    const input = parseBody(batchAlbumSchema, await c.req.json().catch(() => null));
    const updated = await options.store.setImagesAlbum(input.ids, input.album_value);
    if (updated === null) return c.json(jsonError("找不到所选相册，可能已被删除", 400), 400);
    return c.json({ data: { updated } });
  });

  app.post("/api/photos", async (c) => {
    const input = parseBody(photoInputSchema, await c.req.json().catch(() => null));
    return c.json({ data: await options.store.upsertImage(input) }, 201);
  });

  app.post("/api/photos/live-photos", async (c) => {
    const { id, album, storage: selection, photoKey, videoKey, ...input } = parseBody(livePhotoInput, await c.req.json().catch(() => null));
    const { storage, storageFolder, enabled } = await resolveStorage(selection);
    if (!storage || enabled === false) return c.json(jsonError("Object storage is not configured", 503), 503);
    const prefix = [storageFolder, "photos"].filter(Boolean).join("/") + "/";
    const isUpload = (key: string) => key.startsWith(prefix) && /^\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}-[\w.-]+$/.test(key.slice(prefix.length));
    if (photoKey === videoKey || !isUpload(photoKey) || !isUpload(videoKey)) {
      return c.json(jsonError("Invalid Live Photo object keys", 400), 400);
    }
    if (!(await options.store.listAlbums()).some((item) => item.album_value === album && item.del === 0)) {
      return c.json(jsonError("找不到所选相册", 400), 400);
    }
    const objectType = async (key: string) => storage.head ? (await storage.head(key))?.mime : (await storage.get(key))?.contentType;
    const [photoType, videoType] = await Promise.all([objectType(photoKey), objectType(videoKey)]);
    if (!photoType?.startsWith("image/") || !videoType?.startsWith("video/")) {
      return c.json(jsonError("Live Photo requires both original resources", 409), 409);
    }
    const origin = new URL(c.req.url).origin;
    const url = uploadObjectUrl(storage, photoKey, origin, selection);
    const data = await options.store.upsertImage({ ...input, id, type: 2, image_key: photoKey, storage_id: selection,
      url, preview_url: input.preview_url ?? url, video_url: uploadObjectUrl(storage, videoKey, origin, selection) }, album);
    return c.json({ data }, 201);
  });

  app.put("/api/photos/:id", async (c) => {
    const id = c.req.param("id");
    const existing = (await options.store.listImages()).find((photo) => photo.id === id);
    if (!existing) return c.json(jsonError("Image not found", 404), 404);
    const input = parseBody(photoUpdateSchema, await c.req.json().catch(() => null));
    return c.json({ data: await options.store.upsertImage({ ...existing, ...input, id }) });
  });

  app.put("/api/photos/:id/album", async (c) => {
    const id = c.req.param("id");
    const existing = (await options.store.listImages()).find(
      (photo) => photo.id === id && photo.del === 0,
    );
    if (!existing) return c.json(jsonError("Image not found", 404), 404);
    const input = parseBody(albumBindSchema, await c.req.json().catch(() => null));
    await options.store.setImageAlbum(id, input.album_value);
    return c.json({ data: { updated: true } });
  });

  app.delete("/api/photos/:id", async (c) => {
    const deleted = await options.store.deleteImage(c.req.param("id"));
    if (!deleted) return c.json(jsonError("Image not found", 404), 404);
    return c.json({ data: { deleted: true } });
  });

  app.post("/api/photos/upload", async (c) => {
    const formData = await c.req.raw.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return c.json(jsonError("Upload a file in the `file` field"), 400);
    }
    const selection = formData?.get("storage") ?? undefined;
    if (selection !== undefined && !isStorageId(selection)) {
      return c.json(jsonError("不支持所选的存储类型"), 400);
    }
    const { storage, maxUploadBytes, storageFolder, enabled } = await resolveStorage(selection);
    if (!storage || enabled === false) {
      return c.json(jsonError(selection ? "所选存储尚未配置，请在存储配置中设置后重试。" : "Object storage is not configured", 503), 503);
    }
    if (file.size <= 0 || file.size > maxUploadBytes) {
      return c.json(jsonError(`File size must be between 1 and ${maxUploadBytes} bytes`), 400);
    }
    const contentType = await uploadContentType(file);
    if (!contentType) {
      return c.json(jsonError("Only image and video files are supported"), 400);
    }
    const key = createUploadKey(file.name, undefined, storageFolder);
    const body = await file.arrayBuffer();
    await storage.put({
      key,
      body,
      contentType,
      contentLength: file.size,
    });
    const origin = new URL(c.req.url).origin;
    const url = uploadObjectUrl(storage, key, origin, selection);

    let previewUrl = url;
    const isVideo = contentType.startsWith("video/");
    const previewFile = formData?.get("preview");
    if (!isVideo && previewFile instanceof File && previewFile.type === AVIF_PREVIEW.mime &&
      previewFile.size > 0 && previewFile.size <= maxUploadBytes) {
      const previewBody = await previewFile.arrayBuffer();
      if (hasAvifBrand(previewBody)) {
        const name = previewFile.name.replace(/\.[^.]*$/, "").slice(0, 80) || "preview";
        const previewKey = createUploadKey(`${name}.${AVIF_PREVIEW.extension}`, "preview", storageFolder);
        await storage.put({
          key: previewKey,
          body: previewBody,
          contentType: AVIF_PREVIEW.mime,
          contentLength: previewFile.size,
        });
        previewUrl = uploadObjectUrl(storage, previewKey, origin, selection);
      }
    }

    // persist=0 时仅上传到对象存储，不入库；由客户端拿到对象信息后按需调用 /api/photos 保存
    if (stringField(formData?.get("persist")) === "0") {
      return c.json(
        { object: { key, url, previewUrl, contentType, isVideo, storageId: selection } },
        201,
      );
    }

    const photo = await options.store.upsertImage({
      id: crypto.randomUUID(),
      image_name: file.name,
      url,
      preview_url: previewUrl,
      video_url: isVideo ? url : null,
      image_key: key,
      storage_id: selection,
      type: isVideo ? 2 : 1,
      title: stringField(formData?.get("title")),
      detail: stringField(formData?.get("detail")),
      width: numberField(formData?.get("width")) ?? 0,
      height: numberField(formData?.get("height")) ?? 0,
      lat: stringField(formData?.get("lat")),
      lon: stringField(formData?.get("lon")),
      blurhash: stringField(formData?.get("blurhash")),
      exif: jsonField(formData?.get("exif")) as BackupJsonValue | null,
      labels: jsonField(formData?.get("labels")) as BackupJsonValue | null,
    });
    const album = stringField(formData?.get("album"));
    if (album) {
      await options.store.setImageAlbum(photo.id, album);
    }
    return c.json({ data: photo, object: { key, url, contentType } }, 201);
  });

  app.get("/api/storage/*", async (c) => {
    const selection = c.req.query("storage");
    if (selection !== undefined && !isStorageId(selection)) {
      return c.json(jsonError("Unsupported storage type"), 400);
    }
    const { storage } = await resolveStorage(selection);
    if (!storage) return c.json(jsonError("Object storage is not configured", 503), 503);
    const path = new URL(c.req.url).pathname.replace(/^\/api\/storage\//, "");
    const key = path
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    if (isManagedKey(key)) return c.json(jsonError("Object not found", 404), 404);
    const session = options.auth
      ? await options.auth.api.getSession({ headers: c.req.raw.headers })
      : null;
    const legacyImages = await options.store.listImages();
    const image = legacyImages.find((item) => {
      const matches = [(item as BackupImageRecord & { image_key?: string | null }).image_key, deriveKeyFromUrl(item.url), deriveKeyFromUrl(item.preview_url), deriveKeyFromUrl(item.video_url)]
        .some((candidate) => candidate === key);
      if (!matches) return false;
      const id = photoStorageId(item);
      return isNamedStorage(selection) || isNamedStorage(id) ? selection === id : true;
    });
    if (image?.del !== undefined && image.del !== 0) return c.json(jsonError("Object not found", 404), 404);
    if (image && image.show !== 0 && options.auth && !session) return c.json(jsonError("Object not found", 404), 404);
    if (!image && options.auth && !session) return c.json(jsonError("Object not found", 404), 404);
    const object = await storage.get(key);
    if (!object) return c.json(jsonError("Object not found", 404), 404);
    return new Response(object.body as unknown as BodyInit, {
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Type": object.contentType,
        "Content-Length": String(object.body.byteLength),
      },
    });
  });

  app.get("/api/albums", async (c) =>
    c.json({
      data: await options.store.listAdminAlbums(),
    }),
  );

  app.post("/api/albums", async (c) => {
    const input = parseAlbumInput(await c.req.json().catch(() => null));
    return c.json({ data: await options.store.upsertAlbum(input) }, 201);
  });

  app.put("/api/albums/:id", async (c) => {
    const id = c.req.param("id");
    const input = parseAlbumInput(await c.req.json().catch(() => null));
    const album = await options.store.updateAlbum(id, input);
    if (!album) return c.json(jsonError("Album not found", 404), 404);
    return c.json({ data: album });
  });

  app.put("/api/albums/:id/show", async (c) => {
    const id = c.req.param("id");
    const input = parseBody(albumShowSchema, await c.req.json().catch(() => null));
    await options.store.updateAlbumShow(id, input.show);
    return c.json({ data: { updated: true } });
  });

  app.delete("/api/albums/:id", async (c) => {
    const deleted = await options.store.deleteAlbum(c.req.param("id"));
    if (!deleted) return c.json(jsonError("Album not found", 404), 404);
    return c.json({ data: { deleted: true } });
  });

  app.get("/api/config", async (c) =>
    c.json({
      data: await options.store.listConfigs(),
    }),
  );

  app.get("/api/site", async (c) =>
    c.json({ data: await readSiteConfig(options.store) }),
  );

  app.put("/api/site", async (c) => {
    const input = parseBody(siteConfigSchema, await c.req.json().catch(() => null));
    const saved = await Promise.all(
      Object.entries(SITE_CONFIG_KEYS)
        .filter(([field]) => input[field as keyof typeof input] !== undefined)
        .map(([field, key]) => {
          const value = input[field as keyof typeof input];
          // 空字符串表示清空配置，存储为 null
          return options.store.upsertConfig({
            config_key: key,
            config_value: value ? value : null,
          });
        }),
    );
    return c.json({ data: await readSiteConfig(options.store), saved });
  });

  app.get("/api/storage-config", async (c) => {
    const configs = await options.store.listConfigs();
    const values = withS3LegacyFallbacks(
      new Map(configs.map((row) => [row.config_key, row.config_value ?? ""])),
    );
    const data = Object.fromEntries(
      STORAGE_CONFIG_KEYS.map((key) => [key, values.get(key) ?? ""]),
    );
    return c.json({ data });
  });

  app.get("/api/storage-profiles", async (c) => {
    const { data, values } = await profiles();
    return c.json({ data: await Promise.all(data.map(async (profile) => {
      const { storage, managed } = await resolveStorage(profile.id, values);
      const binding = profile.id === "r2" && Boolean(storage) && !managed && !STORAGE_REQUIRED.r2.every((key) => profile.values[key]);
      return { ...profile, ready: Boolean(storage), binding };
    })) });
  });

  app.get("/api/photos/upload-storages", async (c) => {
    const { data, values } = await profiles();
    const available = await Promise.all(data.filter((profile) => profile.enabled).map(async (profile): Promise<UploadStorage | null> => {
      const target = await resolveStorage(profile.id, values);
      if (!target.storage) return null;
      return { id: profile.id, name: profile.name, provider: profile.provider, managed: Boolean(processing?.compressionAvailable && profile.provider === "r2" && target.managed?.storage.presignedPutUrl) };
    }));
    const storages = available.filter((profile) => profile !== null);
    const preferred = storages.find(({ id }) => id === values.get("storage.driver")) ?? storages.find(({ id }) => id === "r2") ?? storages[0];
    c.header("Cache-Control", "no-store");
    return c.json({ data: storages, defaultId: preferred?.id ?? "" });
  });

  app.post("/api/storage-profiles", async (c) => {
    const input = parseBody(newStorageSchema, await c.req.json().catch(() => null));
    const values = storageValues(input.provider, input.values);
    if (!STORAGE_REQUIRED[input.provider].every((key) => values[key])) {
      return c.json(jsonError("请填写存储的必填连接信息。"), 400);
    }
    const id = crypto.randomUUID();
    const profile = { ...input, id, values, enabled: true };
    await options.store.upsertConfig({ config_key: storageProfileKey(id), config_value: JSON.stringify(profile) });
    const { storage } = await resolveStorage(id);
    return c.json({ data: { ...profile, ready: Boolean(storage), binding: false } }, 201);
  });

  app.patch("/api/storage-profiles/:id", async (c) => {
    const id = c.req.param("id");
    const { data } = await profiles();
    const profile = data.find((item) => item.id === id);
    if (!profile) return c.json(jsonError("找不到该存储。", 404), 404);
    const input = parseBody(storageUpdateSchema, await c.req.json().catch(() => null));
    const provider = profile.provider;
    const values = storageValues(provider, { ...profile.values, ...input.values });
    if (isNamedStorage(id) && STORAGE_LOCATION_KEYS[provider].some((key) => values[key] !== profile.values[key])) {
      return c.json(jsonError("不能更换已有存储的桶或连接位置，请新增存储。", 409), 409);
    }
    if (input.values && !STORAGE_REQUIRED[provider].every((key) => values[key])) {
      return c.json(jsonError("请填写存储的必填连接信息。"), 400);
    }
    const next = { id, provider, name: input.name ?? profile.name, enabled: input.enabled ?? profile.enabled };
    if (isStorageProvider(id) && input.values) {
      await Promise.all(Object.entries(values).map(([key, value]) => options.store.upsertConfig({ config_key: key, config_value: value || null })));
    }
    await options.store.upsertConfig({ config_key: storageProfileKey(id), config_value: JSON.stringify(isNamedStorage(id) ? { ...next, values } : next) });
    const { storage, managed } = await resolveStorage(id);
    const binding = id === "r2" && Boolean(storage) && !managed && !STORAGE_REQUIRED.r2.every((key) => values[key]);
    return c.json({ data: { ...next, values, ready: Boolean(storage), binding } satisfies StorageProfile });
  });

  app.put("/api/storage-config", async (c) => {
    const input = parseBody(storageConfigSchema, await c.req.json().catch(() => null));
    const saved = await Promise.all(
      Object.entries(input)
        .filter(([key]) => STORAGE_CONFIG_KEY_SET.has(key))
        .map(([key, value]) => {
          const trimmed = value.trim();
          return options.store.upsertConfig({
            config_key: key,
            config_value: trimmed ? trimmed : null,
          });
        }),
    );
    return c.json({ data: saved });
  });

  app.get("/api/backup/export", async () => {
    const envelope = await exportBackup(options.store);
    const filename = `picimpact-backup-v${envelope.version}-${envelope.exportedAt.replaceAll(":", "-")}.json`;
    return new Response(JSON.stringify(envelope, null, 2), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Type": "application/json; charset=utf-8",
      },
    });
  });

  const backupImportHandler = (mode: BackupImportMode, preview: boolean) => async (c: Context) => {
    const input = await c.req.json().catch(() => null);
    try {
      const data = preview ? parseBackupEnvelope(input, mode).preview : await importBackup(options.store, input, mode);
      return c.json({ data });
    } catch (error) {
      if (error instanceof BackupValidationError) {
        return c.json(jsonError(error.message, 400, error.preview), 400);
      }
      throw error;
    }
  };
  app.post("/api/backup/import/preview", backupImportHandler("current", true));
  app.post("/api/backup/import", backupImportHandler("current", false));
  app.post("/api/backup/import/v3/preview", backupImportHandler("v3", true));
  app.post("/api/backup/import/v3", backupImportHandler("v3", false));

  app.notFound((c) => c.json(jsonError("Not found", 404), 404));
  app.onError((error, c) => {
    if (error instanceof ProcessingError) {
      return c.json(jsonError(error.message, error.status), error.status);
    }
    if (error instanceof HTTPInputError) {
      return c.json(jsonError(error.message, 400, error.details), 400);
    }
    if (error instanceof StorageWriteDeniedError) {
      return c.json(jsonError(error.message, 502), 502);
    }
    console.error(error);
    return c.json(jsonError("Internal server error", 500), 500);
  });
  return app;
}

function stringField(value: FormDataEntryValue | null | undefined) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

type SiteConfig = {
  title: string;
  faviconUrl: string;
  author: string;
  umamiHost: string;
  umamiAnalytics: string;
};

/** 读取站点展示配置，空值回落到默认标题 PicImpact（favicon/umami 留空表示未配置）。 */
async function readSiteConfig(store: PicImpactStore): Promise<SiteConfig> {
  const rows = await store.listConfigs();
  const values = new Map(rows.map((row) => [row.config_key, row.config_value ?? ""]));
  const value = (key: string) => values.get(key) ?? "";
  return {
    title: value(SITE_CONFIG_KEYS.title) || DEFAULT_SITE_TITLE,
    faviconUrl: value(SITE_CONFIG_KEYS.faviconUrl),
    author: value(SITE_CONFIG_KEYS.author),
    umamiHost: value(SITE_CONFIG_KEYS.umamiHost),
    umamiAnalytics: value(SITE_CONFIG_KEYS.umamiAnalytics),
  };
}

function numberField(value: FormDataEntryValue | null | undefined) {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function jsonField(value: FormDataEntryValue | null | undefined) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

async function readOriginal(storage: ObjectStorage, key: string, signal: AbortSignal, etag?: string) {
  if (storage.stream) {
    const response = await storage.stream(key, { signal, etag });
    return response?.ok ? response : null;
  }
  const object = await storage.get(key);
  return object ? new Response(object.body as unknown as BodyInit, { headers: { "Content-Length": String(object.body.byteLength) } }) : null;
}

function uploadObjectUrl(storage: ObjectStorage, key: string, origin: string, provider?: string) {
  const url = storage.url(key, origin);
  return provider && url === `${origin}/api/storage/${encodePath(key)}`
    ? `${url}?storage=${provider}`
    : url;
}

function createUploadKey(fileName: string, kind?: "preview", folderPrefix?: string) {
  const safeName =
    fileName
      .normalize("NFKD")
      .replace(/[^\w.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "upload";
  const prefix = kind === "preview" ? "photos/preview" : "photos";
  const path = `${prefix}/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${safeName}`;
  return folderPrefix ? `${folderPrefix}/${path}` : path;
}

/** v3 的 deriveFilename：image_name 优先，否则取 url 尾段。 */
function deriveDownloadFilename(imageName: string | null | undefined, url: string | null | undefined) {
  if (imageName) return imageName;
  const tail = (url ?? "").split("?")[0].split("/").pop() || "download.jpg";
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}

function buildContentDisposition(filename: string) {
  const encoded = encodeURIComponent(filename);
  // 引号部分只能是 ByteString（Latin-1），非 ASCII 字符替换后用 filename* 携带真实名
  const asciiFallback = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "download";
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

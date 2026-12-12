import { z } from "zod";
import { isStorageId } from "../../storage-provider";
import { RESOURCE_KINDS } from "../processing/model";

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  LEGACY_BACKUP_VERSION,
  type BackupEnvelope,
  type BackupImportMode,
  type BackupImportPayload,
  type BackupJsonValue,
  type BackupPreviewCounts,
  type BackupPreviewData,
  type BackupValidationIssue,
} from "./types";

const migrationScope = ["albums", "images", "imageAlbumRelations"] as const;
const includedScope = ["configs", ...migrationScope, "photoSources", "photoResources"] as const;
const excludedScope = [
  "user",
  "session",
  "account",
  "two_factor",
  "passkey",
  "verification",
  "admin_task_runs",
  "daily_images",
  "photo_jobs",
  "photo_task_batches",
  "photo_task_items",
  "photo_uploads",
] as const;

const emptyCounts: BackupPreviewCounts = {
  configs: 0,
  albums: 0,
  images: 0,
  imageAlbumRelations: 0,
};

const isoDateStringSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)), {
  message: "Expected a valid ISO datetime string",
});

const backupJsonSchema: z.ZodType<BackupJsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(backupJsonSchema),
    z.record(z.string(), backupJsonSchema),
  ]),
);

const backupSourceSchema = z
  .object({
    orm: z.enum(["prisma", "drizzle", "unknown"]),
    database: z.literal("postgresql"),
  })
  .strict();

const backupConfigRecordSchema = z
  .object({
    config_key: z.string().min(1),
    config_value: z.string().nullable(),
    detail: z.string().nullable(),
    createdAt: isoDateStringSchema,
    updatedAt: isoDateStringSchema.nullable(),
  })
  .strict();

const backupAlbumRecordSchema = z
  .object({
    album_value: z.string().min(1),
    name: z.string().min(1),
    detail: z.string().nullable(),
    show: z.number().int(),
    sort: z.number().int(),
    license: z.string().nullable(),
    image_sorting: z.number().int(),
    del: z.number().int(),
    createdAt: isoDateStringSchema,
    updatedAt: isoDateStringSchema.nullable(),
  })
  .strict();

const backupImageRecordSchema = z
  .object({
    id: z.string().min(1),
    image_name: z.string().nullable(),
    image_key: z.string().nullable().optional(),
    storage_id: z.string().refine(isStorageId).nullable().optional(),
    url: z.string().nullable(),
    preview_url: z.string().nullable(),
    video_url: z.string().nullable(),
    blurhash: z.string().nullable(),
    exif: backupJsonSchema.nullable(),
    labels: backupJsonSchema.nullable(),
    width: z.number().int().nonnegative(),
    height: z.number().int().nonnegative(),
    lon: z.string().nullable(),
    lat: z.string().nullable(),
    title: z.string().nullable(),
    detail: z.string().nullable(),
    type: z.number().int(),
    show: z.number().int(),
    show_on_mainpage: z.number().int(),
    sort: z.number().int(),
    del: z.number().int(),
    createdAt: isoDateStringSchema,
    updatedAt: isoDateStringSchema.nullable(),
  })
  .strict();

const backupImageAlbumRelationRecordSchema = z
  .object({
    imageId: z.string().min(1),
    album_value: z.string().min(1),
  })
  .strict();

const photoSourceSchema = z.strictObject({
  imageId: z.string().min(1),
  provider: z.string().refine(isStorageId),
  location: z.string().min(1),
  key: z.string().min(1),
  size: z.number().int().nonnegative(),
  etag: z.string(),
  modified: z.string(),
  mime: z.string().min(1),
  filename: z.string().min(1),
  videoKey: z.string().nullable(),
  videoMime: z.string().nullable(),
  revision: z.string().min(1),
});

const photoResourceSchema = z.strictObject({
  imageId: z.string().min(1),
  kind: z.enum(RESOURCE_KINDS),
  revision: z.string().min(1),
  version: z.string().min(1),
  location: z.string().nullable(),
  key: z.string().nullable(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
});

const envelopeFields = { format: z.literal(BACKUP_FORMAT), exportedAt: isoDateStringSchema };
const backupEnvelopeSchema: z.ZodType<BackupEnvelope> = z
  .object({
    ...envelopeFields,
    version: z.literal(BACKUP_VERSION),
    source: backupSourceSchema.extend({ orm: z.literal("drizzle") }),
    payload: z
      .object({
        configs: z.array(backupConfigRecordSchema),
        albums: z.array(backupAlbumRecordSchema),
        images: z.array(backupImageRecordSchema),
        imageAlbumRelations: z.array(backupImageAlbumRelationRecordSchema),
        photoSources: z.array(photoSourceSchema),
        photoResources: z.array(photoResourceSchema),
      })
      .strict(),
  })
  .strict();

const v3EnvelopeSchema = z.strictObject({
  ...envelopeFields,
  version: z.literal(LEGACY_BACKUP_VERSION),
  source: backupSourceSchema.extend({ orm: z.literal("prisma") }),
  payload: z.strictObject({
    configs: z.unknown().optional(),
    albums: z.array(z.object(backupAlbumRecordSchema.shape)),
    images: z.array(z.object(backupImageRecordSchema.omit({ storage_id: true }).shape)),
    imageAlbumRelations: z.array(backupImageAlbumRelationRecordSchema),
  }).transform(({ albums, images, imageAlbumRelations }) => ({
    configs: [], albums, images, imageAlbumRelations,
  })),
});

function createPreviewData(mode: BackupImportMode, partial?: Partial<BackupPreviewData>): BackupPreviewData {
  return {
    valid: false,
    format: null,
    version: null,
    exportedAt: null,
    source: null,
    scope: {
      included: mode === "v3" ? [...migrationScope] : [...includedScope],
      excluded: mode === "v3" ? ["configs", "photoSources", "photoResources", ...excludedScope] : [...excludedScope],
    },
    counts: emptyCounts,
    warnings: [],
    issues: [],
    ...partial,
  };
}

function pathToString(path: readonly PropertyKey[]): string {
  return path.length === 0
    ? "$"
    : path.reduce<string>((result, segment) => {
        if (typeof segment === "number") {
          return `${result}[${segment}]`;
        }
        return `${result}.${String(segment)}`;
      }, "$");
}

function zodIssuesToValidationIssues(error: z.ZodError): BackupValidationIssue[] {
  return error.issues.map((issue) => ({
    path: pathToString(issue.path),
    message: issue.message,
  }));
}

export class BackupValidationError extends Error {
  constructor(
    message: string,
    readonly preview: BackupPreviewData,
  ) {
    super(message);
    this.name = "BackupValidationError";
  }
}

function appendDuplicateIssues<T>(
  issues: BackupValidationIssue[],
  items: T[],
  getKey: (value: T) => string,
  getPath: (position: number) => string,
  label: string,
) {
  const seen = new Map<string, number>();
  items.forEach((item, index) => {
    const key = getKey(item);
    const previousIndex = seen.get(key);
    if (previousIndex !== undefined) {
      issues.push({
        path: getPath(index),
        message: `Duplicate ${label}: "${key}" also appears at index ${previousIndex}`,
      });
      return;
    }
    seen.set(key, index);
  });
}

function getPreviewCounts(payload: BackupImportPayload): BackupPreviewCounts {
  return {
    configs: payload.configs.length,
    albums: payload.albums.length,
    images: payload.images.length,
    imageAlbumRelations: payload.imageAlbumRelations.length,
  };
}

function appendRelationReferenceIssues(
  payload: BackupImportPayload,
  issues: BackupValidationIssue[],
) {
  const imageIds = new Set(payload.images.map((item) => item.id));
  const albumValues = new Set(payload.albums.map((item) => item.album_value));
  payload.imageAlbumRelations.forEach((relation, index) => {
    if (!imageIds.has(relation.imageId)) {
      issues.push({
        path: `$.payload.imageAlbumRelations[${index}].imageId`,
        message: `Referenced image "${relation.imageId}" does not exist in payload.images`,
      });
    }
    if (!albumValues.has(relation.album_value)) {
      issues.push({
        path: `$.payload.imageAlbumRelations[${index}].album_value`,
        message: `Referenced album "${relation.album_value}" does not exist in payload.albums`,
      });
    }
  });
  const sources = payload.photoSources ?? [];
  const resources = payload.photoResources ?? [];
  const sourceIds = new Set(sources.map((item) => item.imageId));
  appendDuplicateIssues(issues, sources, (item) => item.imageId, (index) => `$.payload.photoSources[${index}].imageId`, "photo source");
  appendDuplicateIssues(issues, sources, (item) => JSON.stringify([item.location, item.key]), (index) => `$.payload.photoSources[${index}].key`, "source object");
  appendDuplicateIssues(issues, resources, (item) => JSON.stringify([item.imageId, item.kind]), (index) => `$.payload.photoResources[${index}]`, "photo resource");
  sources.forEach((source, index) => {
    if (!imageIds.has(source.imageId)) issues.push({
      path: `$.payload.photoSources[${index}].imageId`, message: "Source image is missing from the backup",
    });
  });
  resources.forEach((resource, index) => {
    if (!sourceIds.has(resource.imageId)) issues.push({
      path: `$.payload.photoResources[${index}].imageId`, message: "Photo source is missing from the backup",
    });
  });
}

function buildWarnings(mode: BackupImportMode): string[] {
  return mode === "v3"
    ? ["不会导入 v3 的站点设置、存储配置或账号。", "仅迁移图片记录和原有链接，不复制图片文件。"]
    : ["备份含站点配置，可能包含存储密钥，请妥善保管。", "不包含账号、处理任务或对象存储中的文件。"];
}

export function parseBackupEnvelope(input: unknown, mode: BackupImportMode = "current") {
  const baseResult = z
    .object({
      format: z.string().nullable().optional(),
      version: z.number().int().nullable().optional(),
      exportedAt: z.string().nullable().optional(),
      source: backupSourceSchema.nullable().optional(),
    })
    .safeParse(input);

  if (!baseResult.success) {
    throw new BackupValidationError(
      "Invalid backup package",
      createPreviewData(mode, { issues: zodIssuesToValidationIssues(baseResult.error) }),
    );
  }

  const base = baseResult.data;
  if (base.format !== BACKUP_FORMAT) {
    throw new BackupValidationError(
      "Unsupported backup format",
      createPreviewData(mode, {
        format: base.format ?? null,
        version: base.version ?? null,
        exportedAt: base.exportedAt ?? null,
        source: base.source ?? null,
        issues: [{ path: "$.format", message: `Expected "${BACKUP_FORMAT}"` }],
      }),
    );
  }
  const expectedVersion = mode === "v3" ? LEGACY_BACKUP_VERSION : BACKUP_VERSION;
  if (base.version !== expectedVersion) {
    throw new BackupValidationError(
      "Unsupported backup version",
      createPreviewData(mode, {
        format: base.format,
        version: base.version ?? null,
        exportedAt: base.exportedAt ?? null,
        source: base.source ?? null,
        issues: [
          {
            path: "$.version",
            message: mode === "v3" ? "请选择 v3 导出的备份文件。" : "请选择新版备份文件；v3 备份请使用「从v3备份导入」。",
          },
        ],
      }),
    );
  }

  const envelopeResult = (mode === "v3" ? v3EnvelopeSchema : backupEnvelopeSchema).safeParse(input);
  if (!envelopeResult.success) {
    throw new BackupValidationError(
      "Invalid backup package",
      createPreviewData(mode, {
        format: base.format,
        version: base.version,
        exportedAt: base.exportedAt ?? null,
        source: base.source ?? null,
        issues: zodIssuesToValidationIssues(envelopeResult.error),
      }),
    );
  }

  const envelope = envelopeResult.data;
  const semanticIssues: BackupValidationIssue[] = [];
  appendDuplicateIssues(
    semanticIssues,
    envelope.payload.configs,
    (item) => item.config_key,
    (index) => `$.payload.configs[${index}].config_key`,
    "config_key",
  );
  appendDuplicateIssues(
    semanticIssues,
    envelope.payload.albums,
    (item) => item.album_value,
    (index) => `$.payload.albums[${index}].album_value`,
    "album_value",
  );
  appendDuplicateIssues(
    semanticIssues,
    envelope.payload.images,
    (item) => item.id,
    (index) => `$.payload.images[${index}].id`,
    "image.id",
  );
  appendDuplicateIssues(
    semanticIssues,
    envelope.payload.imageAlbumRelations,
    (item) => JSON.stringify([item.imageId, item.album_value]),
    (index) => `$.payload.imageAlbumRelations[${index}]`,
    "image-album relation",
  );
  appendRelationReferenceIssues(envelope.payload, semanticIssues);

  const preview = createPreviewData(mode, {
    valid: semanticIssues.length === 0,
    format: envelope.format,
    version: envelope.version,
    exportedAt: envelope.exportedAt,
    source: envelope.source,
    counts: getPreviewCounts(envelope.payload),
    warnings: buildWarnings(mode),
    issues: semanticIssues,
  });
  if (semanticIssues.length > 0) {
    throw new BackupValidationError("Invalid backup package", preview);
  }
  return { envelope, preview };
}

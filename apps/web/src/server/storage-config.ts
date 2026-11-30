import type { R2Bucket } from "@cloudflare/workers-types";

import type { StorageProvider } from "../storage-provider";
import type { PicImpactStore } from "./store";
import { R2ObjectStorage, type ObjectStorage } from "./storage";
import type { S3StorageOptions } from "./storage-s3-types";

export type StorageRuntime = {
  r2?: R2Bucket;
  createS3?: (options: S3StorageOptions) => ObjectStorage;
  createManagedS3?: (options: S3StorageOptions) => ObjectStorage;
};

export type ResolvedStorage = {
  storage: ObjectStorage | null;
  maxUploadBytes: number;
  /** 对象 key 的目录前缀（无首尾斜杠），'' 表示桶根路径。参考 v3 storage_folder。 */
  storageFolder: string;
  managed?: { storage: ObjectStorage; location: string; storageFolder: string };
};

export type StorageResolver = (provider?: StorageProvider) => Promise<ResolvedStorage>;

/**
 * S3 配置键 —— 与 v3 一致。v3 备份导入会原样写入 configs 表，键名对齐后
 * 迁移来的备份无需重新填写存储配置即可生效。
 */
const S3_CONFIG_KEYS = [
  "accesskey_id",
  "accesskey_secret",
  "region",
  "endpoint",
  "bucket",
  "storage_folder",
  "force_path_style",
  "s3_cdn",
  "s3_cdn_url",
  "s3_direct_download",
] as const;

/**
 * v4 早期的 S3 键名 → v3 键名。读取时作为回退，兼容旧实例已写入的数据；
 * s3_cdn 无旧开关，旧数据里 public_url 非空即视为开启。
 */
const S3_CONFIG_FALLBACKS: Record<string, string> = {
  accesskey_id: "storage.access_key_id",
  accesskey_secret: "storage.secret_access_key",
  region: "storage.region",
  endpoint: "storage.endpoint",
  bucket: "storage.bucket",
  storage_folder: "storage.storage_folder",
  force_path_style: "storage.force_path_style",
  s3_cdn_url: "storage.public_url",
  s3_direct_download: "storage.direct_download",
};

/** 把 v4 早期 S3 键名的值回填到 v3 键名上（v3 键为空时生效），返回新 Map。 */
export function withS3LegacyFallbacks(values: Map<string, string>): Map<string, string> {
  const merged = new Map(values);
  for (const [key, legacy] of Object.entries(S3_CONFIG_FALLBACKS)) {
    if (!merged.get(key) && merged.get(legacy)) merged.set(key, merged.get(legacy)!);
  }
  if (!merged.get("s3_cdn") && merged.get("storage.public_url")) merged.set("s3_cdn", "true");
  return merged;
}

/** v3 桶直链：路径式 endpoint/bucket，虚拟主机式 bucket.endpoint。 */
function buildS3BucketUrl(endpoint: string | undefined, bucket: string, forcePathStyle: boolean) {
  if (!endpoint) return undefined;
  const host = endpoint.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return forcePathStyle ? `https://${host}/${bucket}` : `https://${bucket}.${host}`;
}

const DEFAULT_MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

export function createStorageResolver(store: PicImpactStore, runtime: StorageRuntime = {}): StorageResolver {
  let cachedFingerprint: string | undefined;
  const cachedResolutions = new Map<string, ResolvedStorage>();

  return async (provider) => {
    const configs = await store.listConfigs();
    // v3 的 S3 键名不带 storage. 前缀，需要一并纳入读取与缓存指纹
    const relevant = configs.filter(
      (config) =>
        config.config_key.startsWith("storage.") ||
        (S3_CONFIG_KEYS as readonly string[]).includes(config.config_key),
    );
    const values = withS3LegacyFallbacks(
      new Map(relevant.map((config) => [config.config_key, config.config_value ?? ""])),
    );
    const fingerprint = JSON.stringify(
      [...values.entries()].sort(([left], [right]) => left.localeCompare(right)),
    );
    if (fingerprint !== cachedFingerprint) {
      cachedResolutions.clear();
      cachedFingerprint = fingerprint;
    }

    const driver = provider ?? (values.get("storage.driver") || "");
    const cached = cachedResolutions.get(driver);
    if (cached) return cached;

    const maxUploadBytes = parseMaxUploadBytes(values.get("storage.max_upload_bytes"));
    const storageFolder = normalizeFolder(
      driver === "r2"
        ? values.get("storage.r2.storage_folder")
        : values.get("storage_folder"),
    );
    let storage: ObjectStorage | null = null;
    let managed: ResolvedStorage["managed"];
    function configure(options: S3StorageOptions) {
      const adapter = runtime.createS3!(options);
      const managedAdapter = runtime.createManagedS3?.(options) ?? adapter;
      if (managedAdapter.presignedPutUrl && managedAdapter.head && managedAdapter.stream) {
        managed = {
          storage: managedAdapter,
          location: JSON.stringify([options.endpoint ?? null, options.region, options.bucket]),
          storageFolder,
        };
      }
      return adapter;
    }

    if (
      driver === "s3" &&
      runtime.createS3 &&
      values.get("bucket") &&
      values.get("accesskey_id") &&
      values.get("accesskey_secret")
    ) {
      const endpoint = normalizeHttpUrl(values.get("endpoint"));
      const bucket = values.get("bucket")!;
      // 对齐 v3：路径式寻址严格按开关生效（关闭即虚拟主机式），区域原样使用不推导
      const forcePathStyle = values.get("force_path_style") === "true";
      const cdnUrl =
        values.get("s3_cdn") === "true" ? normalizeHttpUrl(values.get("s3_cdn_url")) : undefined;
      storage = configure({
        endpoint,
        region: values.get("region") || "",
        bucket,
        accessKeyId: values.get("accesskey_id")!,
        secretAccessKey: values.get("accesskey_secret")!,
        forcePathStyle,
        // 对齐 v3 的对象地址：CDN 优先，其次按寻址方式拼桶直链；都不可用时回退服务端代理
        publicUrl: cdnUrl ?? buildS3BucketUrl(endpoint, bucket, forcePathStyle),
      });
    } else if (driver === "r2") {
      // 参考 v3：R2 通过 API 凭证走 S3 兼容端点；未配置凭证时回退 Workers R2 binding。
      const accountId = values.get("storage.r2.account_id") || "";
      const accessKeyId = values.get("storage.r2.access_key_id") || "";
      const secretAccessKey = values.get("storage.r2.secret_access_key") || "";
      const bucket = values.get("storage.r2.bucket") || "";
      const publicUrl = normalizeHttpUrl(values.get("storage.r2.public_url"));
      if (runtime.createS3 && accountId && accessKeyId && secretAccessKey && bucket) {
        storage = configure({
          endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
          region: "auto",
          bucket,
          accessKeyId,
          secretAccessKey,
          forcePathStyle: true,
          publicUrl,
        });
      } else if (runtime.r2) {
        storage = new R2ObjectStorage(runtime.r2, publicUrl);
      }
    }

    const resolution = { storage, maxUploadBytes, storageFolder, managed };
    cachedResolutions.set(driver, resolution);
    return resolution;
  };
}

function normalizeHttpUrl(value: string | undefined) {
  const url = value?.trim();
  return url && !/^https?:\/\//i.test(url) ? `https://${url}` : url || undefined;
}

function normalizeFolder(value: string | undefined) {
  return (value || "").replace(/^\/+|\/+$/g, "");
}

function parseMaxUploadBytes(value: string | undefined) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_UPLOAD_BYTES;
}

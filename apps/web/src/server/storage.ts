import type { R2Bucket } from "@cloudflare/workers-types";

export type StoragePutInput = {
  key: string;
  body: ArrayBuffer | Uint8Array;
  contentType: string;
  contentLength: number;
  cacheControl?: string;
  ifAbsent?: boolean;
  signal?: AbortSignal;
};

export type ObjectInfo = { size: number; etag: string; modified: string; mime: string };

export type StoredObject = {
  body: Uint8Array;
  contentType: string;
};

export interface ObjectStorage {
  put(input: StoragePutInput): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  url(key: string, requestOrigin: string): string;
  /** 生成对象读取的预签名 URL；不支持预签名的实现（如 R2 binding）可不提供。 */
  presignedGetUrl?(key: string, expiresIn?: number): Promise<string>;
  presignedPutUrl?(key: string, mime: string, size: number, expiresIn: number): Promise<string>;
  head?(key: string, signal?: AbortSignal): Promise<ObjectInfo | null>;
  stream?(key: string, options?: { signal?: AbortSignal; etag?: string; range?: string }): Promise<Response | null>;
  delete?(key: string): Promise<void>;
}

export class StorageWriteDeniedError extends Error {
  constructor() {
    super("对象存储拒绝写入，请检查 S3/R2 凭证、存储桶及写入权限。");
    this.name = "StorageWriteDeniedError";
  }
}

export class R2ObjectStorage implements ObjectStorage {
  constructor(
    private readonly bucket: R2Bucket,
    private readonly publicUrl?: string,
  ) {}

  async put(input: StoragePutInput) {
    await this.bucket.put(input.key, input.body, {
      ...(input.ifAbsent ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
      httpMetadata: {
        contentType: input.contentType,
        cacheControl: input.cacheControl,
      },
      customMetadata: {
        contentLength: String(input.contentLength),
      },
    });
  }

  async get(key: string) {
    const object = await this.bucket.get(key);
    if (!object) return null;
    return {
      body: new Uint8Array(await object.arrayBuffer()),
      contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
    };
  }

  url(key: string, requestOrigin: string) {
    return this.publicUrl
      ? `${trimTrailingSlash(this.publicUrl)}/${encodePath(key)}`
      : `${requestOrigin}/api/storage/${encodePath(key)}`;
  }

  async head(key: string) {
    const object = await this.bucket.head(key);
    if (!object) return null;
    return {
      size: object.size,
      etag: object.etag,
      modified: object.uploaded?.toISOString() ?? "",
      mime: object.httpMetadata?.contentType ?? "application/octet-stream",
    };
  }

  async stream(key: string, options?: { signal?: AbortSignal; etag?: string; range?: string }) {
    options?.signal?.throwIfAborted();
    const object = await this.bucket.get(key, {
      ...(options?.etag ? { onlyIf: { etagMatches: options.etag } } : {}),
      ...(options?.range ? { range: parseRange(options.range) } : {}),
    });
    if (!object || !("body" in object)) return null;
    const headers = new Headers({
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "Content-Length": String(object.size),
      "Accept-Ranges": "bytes",
    });
    if (
      options?.range && object.range &&
      "offset" in object.range &&
      "length" in object.range &&
      typeof object.range.offset === "number" &&
      typeof object.range.length === "number"
    ) {
      const end = object.range.offset + object.range.length - 1;
      headers.set("Content-Range", `bytes ${object.range.offset}-${end}/${object.size}`);
      return new Response(object.body as unknown as BodyInit, { status: 206, headers });
    }
    return new Response(object.body as unknown as BodyInit, { status: 200, headers });
  }

  async delete(key: string) {
    await this.bucket.delete(key);
  }
}

export function encodePath(value: string) {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, "");
}

function parseRange(value: string) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(value);
  if (!match) return { suffix: 0 };
  const offset = Number(match[1]);
  const length = match[2] ? Math.max(0, Number(match[2]) - offset + 1) : undefined;
  return { offset, length };
}

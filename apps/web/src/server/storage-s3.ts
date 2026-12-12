import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import type { ObjectStorage, StoragePutInput, StoredObject } from "./storage";
import { encodePath, StorageWriteDeniedError } from "./storage";
import type { S3StorageOptions } from "./storage-s3-types";

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;

  constructor(private readonly options: S3StorageOptions) {
    // 对齐 v3：路径式寻址只由配置开关决定，不做端点推导
    this.client = new S3Client({
      endpoint: options.endpoint,
      region: options.region,
      forcePathStyle: options.forcePathStyle ?? false,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    });
  }

  async put(input: StoragePutInput) {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.options.bucket,
          Key: input.key,
          Body: input.body instanceof Uint8Array ? input.body : new Uint8Array(input.body),
          ContentLength: input.contentLength,
          ContentType: input.contentType,
          CacheControl: input.cacheControl,
          IfNoneMatch: input.ifAbsent ? "*" : undefined,
        }),
        { abortSignal: input.signal },
      );
    } catch (error) {
      if (error instanceof S3ServiceException && [401, 403].includes(error.$metadata.httpStatusCode ?? 0)) {
        throw new StorageWriteDeniedError();
      }
      if (input.ifAbsent && error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412) return;
      throw error;
    }
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
        }),
      );
      if (!response.Body) return null;
      return {
        body: new Uint8Array(await response.Body.transformToByteArray()),
        contentType: response.ContentType ?? "application/octet-stream",
      };
    } catch (error) {
      if (error instanceof Error && error.name === "NoSuchKey") return null;
      throw error;
    }
  }

  url(key: string, requestOrigin: string) {
    return this.options.publicUrl
      ? `${this.options.publicUrl.replace(/\/+$/, "")}/${encodePath(key)}`
      : `${requestOrigin}/api/storage/${encodePath(key)}`;
  }

  presignedGetUrl(key: string, expiresIn = 3600) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.options.bucket, Key: key }),
      { expiresIn },
    );
  }

  presignedPutUrl(key: string, mime: string, _size: number, expiresIn: number) {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.options.bucket,
        Key: key,
        ContentType: mime,
        IfNoneMatch: "*",
      }),
      { expiresIn, signableHeaders: new Set(["content-type"]) },
    );
  }

  async head(key: string, signal?: AbortSignal) {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }),
        { abortSignal: signal },
      );
      return {
        size: response.ContentLength ?? -1,
        etag: response.ETag ?? "",
        modified: response.LastModified?.toISOString() ?? "",
        mime: response.ContentType ?? "application/octet-stream",
      };
    } catch (error) {
      if (error instanceof Error && error.name === "NotFound") return null;
      throw error;
    }
  }

  async stream(key: string, options?: { signal?: AbortSignal; etag?: string; range?: string }) {
    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.options.bucket,
          Key: key,
          IfMatch: options?.etag,
          Range: options?.range,
        }),
        { abortSignal: options?.signal },
      );
      if (!response.Body) return null;
      const headers = new Headers();
      if (response.ContentLength !== undefined) headers.set("content-length", String(response.ContentLength));
      if (response.ContentRange) headers.set("content-range", response.ContentRange);
      headers.set("accept-ranges", "bytes");
      return new Response(response.Body.transformToWebStream(), { status: response.ContentRange ? 206 : 200, headers });
    } catch (error) {
      if (error instanceof Error && ["NoSuchKey", "NotFound", "PreconditionFailed"].includes(error.name)) return null;
      throw error;
    }
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }));
  }
}

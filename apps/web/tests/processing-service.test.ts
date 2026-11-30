import { expect, it } from "vite-plus/test";

import type { ObjectStorage } from "../src/server/storage";
import { ProcessingService } from "../src/server/processing/service";

function storage() {
  return {
    put: async () => undefined,
    get: async () => null,
    url: (key: string) => `https://example.test/${key}`,
    presignedPutUrl: async (key: string) => `https://upload.test/${key}`,
    presignedGetUrl: async (key: string) => `https://download.test/${key}`,
    head: async () => ({ size: 10, etag: "etag", modified: "date", mime: "image/jpeg" }),
    stream: async () => null,
  } satisfies ObjectStorage;
}

it("authorizes a managed original without changing its filename or bytes", async () => {
  const target = storage();
  const repo = {
    createUpload: async (upload: unknown) => upload,
  } as never;
  const resolve = async () => ({
    storage: target,
    maxUploadBytes: 100,
    storageFolder: "photos",
    managed: { storage: target, location: "r2-location", storageFolder: "photos" },
  });
  const service = new ProcessingService(repo, resolve);
  const result = await service.authorize({
    provider: "r2",
    file: { name: "IMG_0001.HEIC", mime: "image/heic", size: 10 },
  });
  expect(result.original.url).toContain("original.heic");
  expect(result.original.headers).toMatchObject({ "Content-Type": "image/heic" });
});

import { expect, it } from "vite-plus/test";

import type { ObjectStorage } from "../src/server/storage";
import { ProcessingService } from "../src/server/processing/service";
import { createApp } from "../src/server/app";
import { MemoryPicImpactStore } from "./helpers";

it("serves managed thumbnails as AVIF and keeps the original available", async () => {
  const target = { ...storage(), stream: async (key: string) => key === "original.jpg"
    ? new Response("original", { headers: { "Content-Length": "8" } })
    : new Response(key) };
  const source = { key: "original.jpg", mime: "image/jpeg", filename: "original.jpg", provider: "r2", location: "r2-location" };
  const repo = {
    presentation: async () => [{
      image: { id: "photo", show: 0 }, job: { status: "completed" },
      source,
      thumbnail: { key: "thumbnail.avif", location: "r2-location", version: "version", width: 480 },
      gallery: { key: "gallery.avif", location: "r2-location", version: "gallery-version", width: 1536 },
    }],
    seen: async () => ({ source }),
  } as never;
  const service = new ProcessingService(repo, async () => ({
    storage: target, maxUploadBytes: 100, storageFolder: "photos",
    managed: { storage: target, location: "r2-location", storageFolder: "photos" },
  }));
  const store = new MemoryPicImpactStore();
  await store.upsertImage({ id: "photo", image_name: "original.jpg", show: 0 });
  const app = createApp({ store, processing: service });
  const url = "/api/media/photo/thumbnail/version";
  const response = await app.request(url);

  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/avif");
  const galleryUrl = "/api/media/photo/gallery/gallery-version";
  expect(await service.presentation(["photo"], true)).toMatchObject([{
    preview_url: url,
    preview_width: 480,
    gallery_url: galleryUrl,
    gallery_width: 1536,
    url: "/api/media/photo/original",
  }]);
  const gallery = await app.request(galleryUrl);
  expect(gallery.status).toBe(200);
  expect(gallery.headers.get("content-type")).toBe("image/avif");
  expect(gallery.headers.get("etag")).toBe('"gallery-version"');
  expect(await gallery.text()).toBe("gallery.avif");
  expect((await app.request("/api/media/photo/gallery/version")).status).toBe(404);
  expect((await app.request("/api/media/photo/gallery")).status).toBe(404);
  const original = await app.request("/api/media/photo/original");
  expect(original.status).toBe(200);
  expect(original.headers.get("content-type")).toBe("image/jpeg");
  const download = await app.request("/api/public/download/photo");
  expect(download.status).toBe(200);
  expect(download.headers.get("content-length")).toBe("8");
  expect(download.headers.get("content-disposition")).toContain('filename="original.jpg"');
  expect(await download.text()).toBe("original");
});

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

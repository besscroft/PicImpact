import { expect, it } from "vite-plus/test";
import { unzipSync } from "fflate";

import { createApp } from "../src/server/app";
import { ProcessingService } from "../src/server/processing/service";
import { S3FetchObjectStorage } from "../src/server/storage-s3-fetch";
import { authorizePhoto, createUploadProcessing, memoryUploadStorage, MemoryObjectStorage, MemoryPicImpactStore, postJson, putUploadPart, type TestUpload } from "./helpers";

const image = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 104, 101, 105, 99, 0, 0, 0, 0, 109, 105, 102, 49, 104, 101, 105, 99]);
const video = new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112, 113, 116, 32, 32, 0, 0, 0, 0, 113, 116, 32, 32]);
const id = "01ab2345-6789-4abc-8def-001122334455";

it("only saves a complete prepared pair and downloads its unchanged originals as a ZIP", async () => {
  const store = new MemoryPicImpactStore();
  const storage = memoryUploadStorage();
  const resolve = async () => ({ storage, maxUploadBytes: 100, storageFolder: "", managed: { storage, location: "live", storageFolder: "" } });
  const { processing } = createUploadProcessing(store, resolve);
  const app = createApp({ store, storage, processing });
  await store.upsertAlbum({ album_value: "live", name: "Live" });
  const original = new File([image], "IMG_1234.HEIC", { type: "image/heic" });
  const motion = new File([video], "different-name.MOV", { type: "video/quicktime" });
  const preview = new Blob([Uint8Array.of(255, 216, 255, 217)], { type: "image/jpeg" });
  const response = await authorizePhoto(app, "s3", original, preview, motion);
  expect(response.status).toBe(201);
  const upload = await response.json() as TestUpload;
  const { id } = upload;
  for (const target of [upload.previews.thumbnail, upload.previews.gallery]) expect((await putUploadPart(app, target, preview)).status).toBe(204);
  expect((await putUploadPart(app, upload.original, original)).status).toBe(204);
  const confirm = () => postJson(app, `/api/photos/uploads/${id}/confirm`, { album: "live", metadata: { width: 4, height: 4 } });
  expect((await confirm()).status).toBe(409);
  expect(await store.listImages()).toHaveLength(0);
  expect((await putUploadPart(app, upload.video!, motion)).status).toBe(204);
  expect((await confirm()).status).toBe(201);
  expect((await confirm()).status).toBe(201);
  expect(await store.listImages()).toHaveLength(1);
  expect(await store.listImageRelations()).toEqual([{ imageId: id, album_value: "live" }]);

  for (const suffix of ["", "/photo", "/video"]) {
    expect((await app.request(`/api/live-photos/${id}${suffix}`)).status).toBe(404);
  }
  expect((await app.request(`/api/public/download/${id}`)).status).toBe(404);
  expect((await app.request(`/api/public/download/${id}/presigned`)).status).toBe(404);
  const zip = await app.request(`/api/live-photos/${id}/zip`);
  expect(zip.status).toBe(200);
  expect(zip.headers.get("content-type")).toBe("application/zip");
  expect(zip.headers.get("content-disposition")).toContain('filename="IMG_1234.zip"');
  expect(unzipSync(new Uint8Array(await zip.arrayBuffer()))).toEqual({ "IMG_1234.heic": image, "IMG_1234.mov": video });
});

it("requires an admin session for private Live Photo ZIPs and excludes standalone video", async () => {
  const store = new MemoryPicImpactStore();
  const memory = new MemoryObjectStorage();
  const photoKey = "photos/id/original.heic";
  const videoKey = "photos/id/video.mov";
  await memory.put({ key: photoKey, body: image, contentLength: image.byteLength, contentType: "image/heic" });
  await memory.put({ key: videoKey, body: video, contentLength: video.byteLength, contentType: "video/quicktime" });
  const source = { key: photoKey, videoKey, videoMime: "video/quicktime", mime: "image/heic", filename: "IMG_1234.HEIC", provider: "r2", location: "location" };
  const standalone = { ...source, key: videoKey, videoKey: null, videoMime: null, filename: "video.mov", mime: "video/quicktime" };
  const storage = Object.assign(memory, { stream: async (key: string) => {
    const object = await memory.get(key);
    return object ? new Response(new Uint8Array(object.body)) : null;
  } });
  const repo = { seen: async (photoId: string) => ({ source: photoId === id ? source : standalone }) } as never;
  const service = new ProcessingService(repo, async () => ({ storage, maxUploadBytes: 100, storageFolder: "", managed: { storage, location: "location", storageFolder: "" } }));
  await store.upsertImage({ id, show: 1, type: 2 });
  await store.upsertImage({ id: "standalone", show: 0, type: 2 });
  const app = createApp({ store, processing: service, auth: {
    handler: () => new Response(null, { status: 404 }),
    isRegistrationOpen: async () => false,
    api: { getSession: async ({ headers }) => headers.get("Cookie") === "test=admin" ? {} : null },
  } });
  const headers = { Cookie: "test=admin" };
  expect((await app.request(`/api/live-photos/${id}/zip`)).status).toBe(404);
  expect((await app.request("/api/live-photos/standalone/zip", { headers })).status).toBe(404);
  const zip = await app.request(`/api/live-photos/${id}/zip`, { headers });
  expect(zip.status).toBe(200);
  expect(zip.status).toBe(200);
  expect(zip.headers.get("cache-control")).toBe("private, no-store");
  expect(unzipSync(new Uint8Array(await zip.arrayBuffer()))).toEqual({ "IMG_1234.heic": image, "IMG_1234.mov": video });
  expect((await app.request("/api/public/download/standalone")).status).toBe(200);
});

it("resolves an existing path-style S3 video without treating the bucket name as part of its key", async () => {
  const store = new MemoryPicImpactStore();
  const memory = new MemoryObjectStorage();
  const storage = Object.assign(memory, { url: (key: string) => `https://storage.example/bucket/${key}` });
  await memory.put({ key: "media/photos/photo.heic", body: image, contentLength: image.byteLength, contentType: "image/heic" });
  await memory.put({ key: "media/photos/photo.mov", body: video, contentLength: video.byteLength, contentType: "video/quicktime" });
  await store.upsertImage({ id, show: 0, type: 2, image_name: "IMG_1234.HEIC", image_key: "media/photos/photo.heic",
    url: "https://storage.example/bucket/media/photos/photo.heic", video_url: "https://storage.example/bucket/media/photos/photo.mov", storage_id: "s3" });
  const app = createApp({ store, storageResolver: async () => ({ storage, maxUploadBytes: 100, storageFolder: "media" }) });
  const response = await app.request(`/api/live-photos/${id}/zip`);
  expect(response.status).toBe(200);
  expect(unzipSync(new Uint8Array(await response.arrayBuffer()))).toEqual({ "IMG_1234.heic": image, "IMG_1234.mov": video });
});

it("returns signed write-once headers for both originals", async () => {
  const storage = new S3FetchObjectStorage({ endpoint: "https://storage.example", bucket: "photos", region: "auto", accessKeyId: "test-id", secretAccessKey: "test-key" });
  const service = new ProcessingService({ createUpload: async () => {} } as never, async () => ({
    storage, maxUploadBytes: 100, storageFolder: "", managed: { storage, location: "location", storageFolder: "" },
  }));
  const result = await service.authorize({ provider: "r2", file: { name: "photo.heic", mime: "image/heic", size: 24 },
    video: { name: "video.mov", mime: "video/quicktime", size: 20 }, previews: {
      thumbnail: { mime: "image/jpeg", size: 24, width: 640, height: 480 }, gallery: { mime: "image/jpeg", size: 48, width: 1200, height: 900 },
    } });
  expect(result.original.headers).toEqual({ "Content-Type": "image/heic", "If-None-Match": "*" });
  expect(result.video?.headers).toEqual({ "Content-Type": "video/quicktime", "If-None-Match": "*" });
  for (const target of [result.original, result.video!, result.previews!.thumbnail, result.previews!.gallery]) {
    expect(new URL(target.url).searchParams.get("X-Amz-SignedHeaders")?.split(";")).toContain("if-none-match");
  }
});

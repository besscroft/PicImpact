import { expect, it } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { ProcessingService } from "../src/server/processing/service";
import { createStorageResolver } from "../src/server/storage-config";
import type { UploadStorage } from "../src/storage-provider";
import { MemoryObjectStorage, MemoryPicImpactStore } from "./helpers";

const s3 = {
  provider: "s3",
  name: "图库",
  values: { bucket: "gallery", region: "us-east-1", accesskey_id: "id", accesskey_secret: "secret" },
} as const;

const r2 = {
  provider: "r2",
  name: "归档",
  values: {
    "storage.r2.account_id": "test-account",
    "storage.r2.access_key_id": "id",
    "storage.r2.secret_access_key": "secret",
    "storage.r2.bucket": "archive",
  },
} as const;

function fixture(buckets = new Map<string, MemoryObjectStorage>()) {
  const store = new MemoryPicImpactStore();
  const resolve = createStorageResolver(store, {
    createS3: ({ bucket, publicUrl }) => {
      let storage = buckets.get(bucket);
      if (!storage) {
        storage = new MemoryObjectStorage();
        if (publicUrl) storage.url = (key) => `${publicUrl}/${key}`;
        buckets.set(bucket, storage);
      }
      return storage;
    },
    createManagedS3: ({ bucket }) => ({
      put: async () => {},
      get: async () => null,
      url: (key) => `https://${bucket}.example/${key}`,
      presignedPutUrl: async (key) => `https://${bucket}.example/${key}`,
      head: async () => null,
      stream: async () => new Response(bucket),
    }),
  });
  const app = createApp({ store, storageResolver: resolve });
  return { app, store, buckets, resolve };
}

function request(method: string, input: unknown) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) };
}

type UploadResult = { data: { id: string }; object: { key: string; url: string } };

async function add(app: ReturnType<typeof createApp>, input: unknown) {
  const response = await app.request("/api/storage-profiles", request("POST", input));
  expect(response.status).toBe(201);
  return (await response.json() as { data: { id: string } }).data.id;
}

function upload(id: string, bytes = "original") {
  const body = new FormData();
  body.set("storage", id);
  body.set("file", new File([bytes], "photo.jpg", { type: "image/jpeg" }));
  return { method: "POST", body };
}

it("routes multiple S3 profiles to their own bucket and reads photos from the original profile", async () => {
  const { app, store, buckets } = fixture();
  const first = await add(app, s3);
  const second = await add(app, { ...s3, name: "第二个桶", values: { ...s3.values, bucket: "second" } });
  expect(first).not.toBe(second);

  const uploaded = await app.request("/api/photos/upload", upload(second));
  expect(uploaded.status).toBe(201);
  const { data: photo, object } = await uploaded.json() as UploadResult;
  expect(object.url).toContain(`?storage=${second}`);
  expect(await buckets.get("second")!.get(object.key)).not.toBeNull();
  expect(await buckets.get("gallery")!.get(object.key)).toBeNull();
  await store.updateImagesVisibility([photo.id], "show", 0);
  expect(await (await app.request(`/api/public/download/${photo.id}?storage=${first}`)).text()).toBe("original");
});

it("keeps disabled profiles readable without exposing credentials in upload options", async () => {
  const { app, store } = fixture();
  const id = await add(app, r2);
  const { data: photo, object } = await (await app.request("/api/photos/upload", upload(id))).json() as UploadResult;
  await store.updateImagesVisibility([photo.id], "show", 0);
  expect((await app.request(`/api/storage-profiles/${id}`, request("PATCH", { enabled: false, name: "旧归档" }))).status).toBe(200);
  expect((await app.request("/api/photos/upload", upload(id))).status).toBe(503);
  expect(await (await app.request(object.url)).text()).toBe("original");
  expect(await (await app.request(`/api/public/download/${photo.id}`)).text()).toBe("original");

  const other = await add(app, { ...r2, values: { ...r2.values, "storage.r2.bucket": "new-archive" } });
  const { data } = await (await app.request("/api/photos/upload-storages")).json() as { data: UploadStorage[] };
  expect(data).toEqual([
    { id: other, provider: "r2", name: "归档", managed: false },
  ]);
});

it("restores the exact storage ID and object key for a photo with a CDN URL", async () => {
  const { app, store, buckets } = fixture();
  const id = await add(app, { ...s3, values: {
    ...s3.values, s3_cdn: "true", s3_cdn_url: "https://cdn.example/assets", storage_folder: "old-folder",
  } });
  const uploaded = await app.request("/api/photos/upload", upload(id));
  const { data: photo, object } = await uploaded.json() as UploadResult;
  expect(object.url).toMatch(/^https:\/\/cdn\.example\/assets\/old-folder\//);
  await store.updateImagesVisibility([photo.id], "show", 0);
  await app.request(`/api/storage-profiles/${id}`, request("PATCH", { values: { storage_folder: "new-folder" } }));

  const backup = await (await app.request("/api/backup/export")).json();
  const { app: restored } = fixture(buckets);
  expect((await restored.request("/api/backup/import", request("POST", backup))).status).toBe(200);
  expect(await (await restored.request(`/api/public/download/${photo.id}`)).text()).toBe("original");
});

it("requires authentication before listing connection credentials", async () => {
  const { store, resolve } = fixture();
  const app = createApp({
    store, storageResolver: resolve,
    auth: { api: { getSession: async () => null }, isRegistrationOpen: async () => false, handler: () => new Response(null, { status: 404 }) },
  });
  expect((await app.request("/api/storage-profiles")).status).toBe(401);
  expect((await app.request("/api/storage-profiles", request("POST", s3))).status).toBe(401);
});

it("keeps the legacy storage ID and rejects incomplete or retargeted named profiles", async () => {
  const { app, store } = fixture();
  for (const [key, value] of Object.entries(s3.values)) {
    await store.upsertConfig({ config_key: key, config_value: value });
  }
  expect(await (await app.request("/api/storage-profiles")).json()).toMatchObject({ data: [
    { id: "s3", provider: "s3", enabled: true, ready: true },
  ] });
  expect((await app.request("/api/photos/upload", upload("s3"))).status).toBe(201);
  expect((await app.request("/api/storage-profiles", request("POST", { ...s3, values: { bucket: "incomplete" } }))).status).toBe(400);
  const id = await add(app, s3);
  expect((await app.request(`/api/storage-profiles/${id}`, request("PATCH", { values: { bucket: "different" } }))).status).toBe(409);
});

it("uses the selected R2 profile for managed upload and still locates it after disabling", async () => {
  const { app, store, resolve } = fixture();
  const id = await add(app, r2);
  const uploads = new Map<string, { provider: string; location: string }>();
  const repo = { createUpload: async (record: { id: string; provider: string; location: string }) => uploads.set(record.id, record) } as never;
  const processing = new ProcessingService(repo, resolve);
  const managedApp = createApp({ store, storageResolver: resolve, processing });
  const response = await managedApp.request("/api/photos/uploads/authorize", request("POST", {
    provider: id, file: { name: "photo.jpg", mime: "image/jpeg", size: 8 },
  }));
  expect(response.status).toBe(201);
  const result = await response.json() as { id: string; original: { url: string } };
  expect(result.original.url).toMatch(/^https:\/\/archive\.example\//);
  const stored = uploads.get(result.id)!;
  expect(stored.provider).toBe(id);
  await app.request(`/api/storage-profiles/${id}`, request("PATCH", { enabled: false }));
  expect((await managedApp.request("/api/photos/uploads/authorize", request("POST", {
    provider: id, file: { name: "photo.jpg", mime: "image/jpeg", size: 8 },
  }))).status).toBe(503);
  const storage = await processing.locate(stored.provider, stored.location);
  expect(await (await storage.stream!("photo.jpg"))?.text()).toBe("archive");
});

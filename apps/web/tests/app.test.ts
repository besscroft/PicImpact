import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { authorizePhoto, createUploadProcessing, memoryUploadStorage, MemoryObjectStorage, MemoryPicImpactStore, putUploadPart, testPhotoUpload, type TestUpload } from "./helpers";
import { schema } from "../src/server/db/schema";
import { createStorageResolver } from "../src/server/storage-config";
import { S3FetchObjectStorage } from "../src/server/storage-s3-fetch";
import sharp from "sharp";

async function avifPreview(name: string) {
  const bytes = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } }).avif().toBuffer();
  return new File([new Uint8Array(bytes)], name, { type: "image/avif" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PicImpact web API", () => {
  it("requires authentication for admin APIs and keeps public endpoints available", async () => {
    const store = new MemoryPicImpactStore();
    const paths = ["/api/photos", "/api/albums", "/api/config", "/api/storage-profiles", "/api/site", "/api/backup/export", "/api/admin/dashboard"];
    const unconfiguredApp = createApp({ store });
    for (const path of paths) {
      expect((await unconfiguredApp.request(path)).status, path).toBe(503);
    }
    expect(await (await unconfiguredApp.request("/api/session")).json()).toMatchObject({
      configured: false,
      authenticated: false,
    });

    const auth = {
      handler: () => new Response(),
      isRegistrationOpen: async () => false,
      api: { getSession: async ({ headers }: { headers: Headers }) => headers.get("Authorization") === "Bearer admin" ? { user: { id: "admin" } } : null },
    };
    const app = createApp({ store, auth });
    for (const path of paths) {
      expect((await app.request(path)).status, path).toBe(401);
    }
    expect((await app.request("/api/public/albums")).status).toBe(200);
    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/api/photos", { headers: { Authorization: "Bearer admin" } })).status).toBe(200);
  });

  it.each(["image/webp", "image/avif"])("rejects a non-AVIF preview declared as %s", async (mime) => {
    const store = new MemoryPicImpactStore();
    const storage = memoryUploadStorage();
    const put = vi.spyOn(storage, "put");
    const { processing } = createUploadProcessing(store, async () => ({ storage, maxUploadBytes: 100, storageFolder: "",
      managed: { storage, location: "preview", storageFolder: "" } }));
    const app = createApp({ store, processing });
    const preview = new Blob(["not an AVIF"], { type: mime });
    const response = await authorizePhoto(app, "s3", new File(["original"], "original.jpg", { type: "image/jpeg" }), preview);
    if (mime === "image/avif") {
      expect(response.status).toBe(201);
      const { previews } = await response.json() as TestUpload;
      expect((await putUploadPart(app, previews.thumbnail, preview)).status).toBe(400);
    } else expect(response.status).toBe(400);
    expect(put).not.toHaveBeenCalled();
  });
  it("serves the public homepage feed and albums without admin auth", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({
      album_value: "travel",
      name: "Travel",
      show: 0,
      sort: 1,
    });
    await store.upsertImage({
      id: "public-photo",
      image_name: "lake.jpg",
      url: "https://cdn.example.test/lake.jpg",
      preview_url: "https://cdn.example.test/lake-thumb.jpg",
      width: 1600,
      height: 1000,
      show: 0,
      show_on_mainpage: 0,
      sort: 2,
    });
    await store.upsertImage({
      id: "private-photo",
      image_name: "private.jpg",
      url: "https://cdn.example.test/private.jpg",
      width: 1200,
      height: 800,
      show: 1,
      show_on_mainpage: 0,
      sort: 1,
    });
    const app = createApp({ store });

    const albums = await app.request("http://localhost/api/public/albums");
    expect(albums.status).toBe(200);
    expect(await albums.json()).toMatchObject({
      data: [expect.objectContaining({ album_value: "travel", show: 0 })],
    });

    const images = await app.request("http://localhost/api/public/images?album=/");
    expect(images.status).toBe(200);
    expect(await images.json()).toMatchObject({
      data: [expect.objectContaining({ id: "public-photo" })],
      page: 1,
      total: 1,
    });
  });

  it("serves public map images with valid coordinates only", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertImage({
      id: "geo-photo",
      url: "https://cdn.example.test/geo.jpg",
      preview_url: "https://cdn.example.test/geo-thumb.jpg",
      width: 1000,
      height: 600,
      show: 0,
      // 地图不限首页展示位，仅要求已展示且坐标有效（对齐 v3 fetchMapImages）
      show_on_mainpage: 1,
      lat: "31.2304",
      lon: "121.4737",
      sort: 1,
    });
    await store.upsertImage({
      id: "hidden-geo-photo",
      url: "https://cdn.example.test/hidden.jpg",
      width: 1000,
      height: 600,
      show: 1,
      show_on_mainpage: 0,
      lat: "1",
      lon: "1",
      sort: 2,
    });
    await store.upsertImage({
      id: "bad-geo-photo",
      url: "https://cdn.example.test/bad.jpg",
      width: 1000,
      height: 600,
      show: 0,
      show_on_mainpage: 0,
      lat: "not-a-number",
      lon: "200",
      sort: 3,
    });
    const app = createApp({ store });

    const response = await app.request("http://localhost/api/public/map");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [expect.objectContaining({ id: "geo-photo" })],
    });
  });

  it("returns a public image detail with neighboring photos", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertImage({
      id: "photo-1",
      url: "https://cdn.example.test/1.jpg",
      width: 100,
      height: 100,
      show: 0,
      show_on_mainpage: 0,
      sort: 3,
    });
    await store.upsertImage({
      id: "photo-2",
      url: "https://cdn.example.test/2.jpg",
      width: 100,
      height: 100,
      show: 0,
      show_on_mainpage: 0,
      sort: 2,
    });
    const app = createApp({ store });

    const detail = await app.request("http://localhost/api/public/images/photo-1");
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({
      data: expect.objectContaining({ id: "photo-1" }),
      neighbors: {
        previous: null,
        next: expect.objectContaining({ id: "photo-2" }),
      },
      window: {
        items: [expect.objectContaining({ id: "photo-1", preview_url: null }), expect.objectContaining({ id: "photo-2", preview_url: null })],
        index: 0,
        total: 2,
      },
    });
  });

  it("includes public album information for previews opened from the homepage feed", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({ album_value: "/travel", name: "Travel", license: "CC BY 4.0", show: 0 });
    await store.upsertAlbum({ album_value: "/private", name: "Private", show: 1 });
    for (const id of ["travel-photo", "private-album-photo"]) {
      await store.upsertImage({ id, url: `https://cdn.example.test/${id}.jpg`, show: 0, show_on_mainpage: 0 });
    }
    await store.setImageAlbum("travel-photo", "/travel");
    await store.setImageAlbum("private-album-photo", "/private");
    const app = createApp({ store });

    const response = await app.request("/api/public/images?album=%2F");
    expect(response.status).toBe(200);
    const { data } = await response.json() as import("../src/types").PublicImagePage;
    expect(data.find((item) => item.id === "travel-photo")).toMatchObject({
      album_value: "/travel", album_name: "Travel", album_license: "CC BY 4.0",
    });
    expect(data.find((item) => item.id === "private-album-photo")).not.toHaveProperty("album_value");
  });

  it("bounds the preview window and respects the originating public feed", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({ album_value: "/travel", name: "Travel", show: 0 });
    for (let index = 0; index < 25; index++) {
      await store.upsertImage({ id: `frame-${index}`, url: `https://cdn.example.test/${index}.jpg`,
        preview_url: `https://cdn.example.test/preview-${index}.jpg`, width: 1200, height: 800,
        show: index === 11 ? 1 : 0, show_on_mainpage: 0,
        createdAt: new Date(Date.UTC(2026, 0, 25 - index)).toISOString() });
    }
    await store.setImageAlbum("frame-12", "/travel");
    const app = createApp({ store });
    const detail = await app.request("/api/public/images/frame-12?album=%2F");
    expect(detail.status).toBe(200);
    const body = await detail.json() as import("../src/types").PublicImageDetail;
    expect(body.window).toMatchObject({ index: 11, total: 24 });
    expect(body.window.items).toHaveLength(9);
    expect(body.window.items[4]).toMatchObject({ id: "frame-12", preview_url: "https://cdn.example.test/preview-12.jpg" });
    expect(body.window.items.map((item) => item.id)).not.toContain("frame-11");
    expect(body.neighbors.previous).toEqual({ id: "frame-10" });
    const album = await app.request("/api/public/images/frame-12");
    expect(await album.json()).toMatchObject({ window: { items: [expect.objectContaining({ id: "frame-12" })], index: 0, total: 1 } });
    expect((await app.request("/api/public/images/frame-11?album=%2F")).status).toBe(404);
  });

  it("filters the admin image list, binds albums and batch deletes", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({ album_value: "travel", name: "Travel", show: 0, sort: 1 });
    await store.upsertImage({
      id: "photo-1",
      url: "https://cdn.example.test/1.jpg",
      width: 100,
      height: 100,
      show: 0,
      sort: 2,
      exif: { model: "Sony A7", lens_model: "FE 24-70" },
    });
    await store.upsertImage({
      id: "photo-2",
      url: "https://cdn.example.test/2.jpg",
      width: 100,
      height: 100,
      show: 1,
      sort: 1,
      exif: { model: "Fujifilm X-T5" },
    });
    await store.setImageAlbum("photo-1", "travel");
    const app = createApp({ store });

    const list = await app.request("http://localhost/api/photos");
    expect(list.status).toBe(200);
    expect(await list.json()).toMatchObject({
      data: expect.arrayContaining([
        expect.objectContaining({ id: "photo-1", album_name: "Travel" }),
      ]),
      total: 2,
      pages: 1,
    });

    const filtered = await app.request("http://localhost/api/photos?show=1");
    expect(await filtered.json()).toMatchObject({
      data: [expect.objectContaining({ id: "photo-2" })],
      total: 1,
    });

    const byCamera = await app.request(
      "http://localhost/api/photos?camera=" + encodeURIComponent("Sony A7"),
    );
    expect(await byCamera.json()).toMatchObject({
      data: [expect.objectContaining({ id: "photo-1" })],
      total: 1,
    });

    const cameraLens = await app.request("http://localhost/api/photos/camera-lens-list");
    expect(await cameraLens.json()).toEqual({
      data: { cameras: ["Fujifilm X-T5", "Sony A7"], lenses: ["FE 24-70"] },
    });

    const rebind = await app.request("http://localhost/api/photos/photo-2/album", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ album_value: "travel" }),
    });
    expect(rebind.status).toBe(200);
    const afterRebind = await app.request("http://localhost/api/photos?album=travel");
    expect(await afterRebind.json()).toMatchObject({ total: 2 });

    const batchDelete = await app.request("http://localhost/api/photos/batch-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["photo-1"] }),
    });
    expect(batchDelete.status).toBe(200);
    expect(await batchDelete.json()).toMatchObject({ data: { deleted: 1 } });

    const afterDelete = await app.request("http://localhost/api/photos");
    expect(await afterDelete.json()).toMatchObject({
      data: [expect.objectContaining({ id: "photo-2" })],
      total: 1,
    });
  });

  it("updates only the requested visibility field on selected active photos", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertImage({ id: "one", show: 0, show_on_mainpage: 1 });
    await store.upsertImage({ id: "two", show: 1, show_on_mainpage: 1 });
    await store.upsertImage({ id: "unselected", show: 1, show_on_mainpage: 1 });
    await store.upsertImage({ id: "deleted", show: 1, show_on_mainpage: 1, del: 1 });
    const app = createApp({ store });
    const update = (field: string, value: number) => app.request("/api/photos/batch-visibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: ["one", "two", "two", "missing", "deleted"], field, value }),
    });

    const homepage = await update("show_on_mainpage", 0);
    expect(homepage.status).toBe(200);
    expect(await homepage.json()).toEqual({ data: { updated: 2 } });
    expect(await (await app.request("/api/public/images?album=/")).json()).toMatchObject({
      total: 1,
      data: [{ id: "one" }],
    });

    const visibility = await update("show", 0);
    expect(visibility.status).toBe(200);
    expect(await visibility.json()).toEqual({ data: { updated: 2 } });
    expect(await (await app.request("/api/public/images?album=/")).json()).toMatchObject({ total: 2 });

    for (const field of ["show", "show_on_mainpage"]) {
      const response = await update(field, 1);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: { updated: 2 } });
    }
    expect(await (await app.request("/api/public/images?album=/")).json()).toMatchObject({ total: 0 });
    expect((await store.listImages()).map(({ id, show, show_on_mainpage, del }) => ({ id, show, show_on_mainpage, del })))
      .toEqual(expect.arrayContaining([
        { id: "one", show: 1, show_on_mainpage: 1, del: 0 },
        { id: "two", show: 1, show_on_mainpage: 1, del: 0 },
        { id: "unselected", show: 1, show_on_mainpage: 1, del: 0 },
        { id: "deleted", show: 1, show_on_mainpage: 1, del: 1 },
      ]));
  });

  it.each([
    { ids: [], field: "show", value: 0 },
    { ids: ["photo"], field: "del", value: 1 },
    { ids: ["photo"], field: "show_on_mainpage", value: 2 },
  ])("rejects an invalid batch visibility request: %j", async (body) => {
    const app = createApp({ store: new MemoryPicImpactStore() });
    const response = await app.request("/api/photos/batch-visibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(400);
  });

  it("locates the page containing the focused image for admin list", async () => {
    const store = new MemoryPicImpactStore();
    // 9 张图、默认每页 8 张：p01 最旧，位于第 2 页
    for (let index = 1; index <= 9; index += 1) {
      const id = `p${String(index).padStart(2, "0")}`;
      await store.upsertImage({
        id,
        url: `https://cdn.example.test/${id}.jpg`,
        width: 100,
        height: 100,
        createdAt: new Date(Date.UTC(2026, 0, index)).toISOString(),
      });
    }
    const app = createApp({ store });

    const focused = await app.request("http://localhost/api/photos?focus=p01");
    expect(await focused.json()).toMatchObject({
      page: 2,
      pages: 2,
      total: 9,
      data: [expect.objectContaining({ id: "p01" })],
    });

    // focus 未命中（已删除的图片）时回落到请求页
    const missing = await app.request("http://localhost/api/photos?page=2&focus=deleted");
    expect(await missing.json()).toMatchObject({ page: 2, total: 9 });
  });

  it.each([
    "/",
    "/map",
    "/p",
    "/tags",
    "/tags/favorites",
    "/admin/albums",
    "/api/public/albums",
    "/preview/photo-1",
    "/travel/preview/photo-1",
    "/travel/preview/",
    "/assets",
    "/lib",
    "/favicon.ico",
    "/favicon.svg",
    "/index.html",
    "//map/",
    "/%74ags",
    "/travel/../map?mode=photos",
  ])("rejects creating an album at the reserved route %s", async (path) => {
    const store = new MemoryPicImpactStore();
    const app = createApp({ store });

    const response = await app.request("/api/albums", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ album_value: path, name: "Travel" }),
    });

    expect(response.status).toBe(400);
    expect(await store.listAlbums()).toEqual([]);
  });

  it("rejects renaming an album to a reserved route without changing it", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({ album_value: "/travel", name: "Travel" });
    const app = createApp({ store });

    const response = await app.request("/api/albums/%2Ftravel", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ album_value: "/map", name: "Maps" }),
    });

    expect(response.status).toBe(400);
    expect(await store.listAlbums()).toMatchObject([{ album_value: "/travel", name: "Travel" }]);
  });

  it.each(["/maps", "/library", "/photos/2026", "/tagstories", "/travel/p"])(
    "allows album routes that do not conflict with reserved paths: %s",
    async (path) => {
      const app = createApp({ store: new MemoryPicImpactStore() });

      const response = await app.request("/api/albums", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ album_value: path, name: "Travel" }),
      });

      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ data: { album_value: path } });
    },
  );

  it("manages albums: create, toggle show, update with route rename, delete", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertImage({
      id: "photo-1",
      url: "https://cdn.example.test/1.jpg",
      width: 10,
      height: 10,
    });
    await store.setImageAlbum("photo-1", "/travel");
    const app = createApp({ store });

    const invalid = await app.request("http://localhost/api/albums", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ album_value: "travel", name: "Travel" }),
    });
    expect(invalid.status).toBe(400);

    const created = await app.request("http://localhost/api/albums", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ album_value: "/travel", name: "Travel", sort: 2 }),
    });
    expect(created.status).toBe(201);

    const list = await app.request("http://localhost/api/albums");
    expect(await list.json()).toMatchObject({
      data: [expect.objectContaining({ id: "/travel", name: "Travel", show: 1, sort: 2 })],
    });

    const toggle = await app.request("http://localhost/api/albums/%2Ftravel/show", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ show: 0 }),
    });
    expect(toggle.status).toBe(200);

    const renamed = await app.request("http://localhost/api/albums/%2Ftravel", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        album_value: "/trip",
        name: "Trip",
        sort: 1,
        show: 0,
        theme: "1",
        random_show: 0,
        daily_weight: 7,
        image_sorting: 2,
      }),
    });
    expect(renamed.status).toBe(200);

    const afterRename = await app.request("http://localhost/api/photos?album=/trip");
    expect(await afterRename.json()).toMatchObject({ total: 1 });

    const albumDetail = await app.request("http://localhost/api/albums");
    const { data } = await albumDetail.json() as { data: Record<string, unknown>[] };
    expect(data).toEqual([
      expect.objectContaining({ id: "/trip", name: "Trip", show: 0, image_sorting: 2 }),
    ]);
    for (const field of ["theme", "random_show", "daily_weight"]) {
      expect(data[0]).not.toHaveProperty(field);
    }

    const removed = await app.request("http://localhost/api/albums/%2Ftrip", {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);

    const finalList = await app.request("http://localhost/api/albums");
    expect(await finalList.json()).toMatchObject({ data: [] });
  });

  it("updates visibility and exposes dashboard aggregates for admins", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertAlbum({
      album_value: "travel",
      name: "Travel",
      show: 0,
      sort: 1,
    });
    await store.upsertImage({
      id: "photo-1",
      title: "Lake",
      url: "https://cdn.example.test/1.jpg",
      width: 100,
      height: 100,
      show: 1,
      show_on_mainpage: 1,
      sort: 3,
    });
    const app = createApp({ store });

    const update = await app.request("http://localhost/api/photos/photo-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        show: 0,
        show_on_mainpage: 0,
        title: "Lake at dusk",
        labels: ["lake", " lake ", "dusk"],
      }),
    });
    expect(update.status).toBe(200);
    expect(await update.json()).toMatchObject({
      data: { id: "photo-1", show: 0, show_on_mainpage: 0, title: "Lake at dusk" },
    });

    const dashboard = await app.request("http://localhost/api/admin/dashboard");
    expect(dashboard.status).toBe(200);
    expect(await dashboard.json()).toMatchObject({
      data: {
        summary: { totalImages: 1, publicImages: 1, totalTags: 2 },
        coverage: { taggedImages: 1 },
        tagBreakdown: [
          { label: "lake", count: 2 },
          { label: "dusk", count: 1 },
        ],
      },
    });
  });

  it("exposes health and module endpoints without a database", async () => {
    const app = createApp({ store: new MemoryPicImpactStore() });

    const health = await app.request("http://localhost/api/health");
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({
      ok: true,
      storage: { orm: "drizzle", database: "postgresql" },
    });

    const config = await app.request("http://localhost/api/config");
    expect(config.status).toBe(200);
    expect(await config.json()).toEqual({ data: [] });
  });

  it("writes storage configuration and returns it through the same store", async () => {
    const app = createApp({ store: new MemoryPicImpactStore() });

    const save = await app.request("http://localhost/api/storage-config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accesskey_id: "key",
        accesskey_secret: "secret",
        region: "ap-southeast-1",
        endpoint: "https://s3.example.com",
        bucket: "picimpact",
        force_path_style: "true",
        s3_cdn: "false",
        s3_direct_download: "true",
        "storage.r2.bucket": "r2-photos",
        "storage.driver": "s3",
        "storage.max_upload_bytes": "",
      }),
    });
    expect(save.status).toBe(200);

    const storageConfig = await app.request("http://localhost/api/storage-config");
    const configBody = await storageConfig.json() as { data: Record<string, string> };
    expect(configBody).toMatchObject({
      data: {
        bucket: "picimpact",
        force_path_style: "true",
        s3_direct_download: "true",
        "storage.r2.bucket": "r2-photos",
      },
    });
    expect(configBody.data).not.toHaveProperty(["storage.driver"]);
    expect(configBody.data).not.toHaveProperty(["storage.max_upload_bytes"]);
    expect(configBody.data).not.toHaveProperty(["storage.endpoint"]);

    const list = await app.request("http://localhost/api/config");
    expect(await list.json()).toEqual({
      data: expect.arrayContaining([
        expect.objectContaining({
          config_key: "bucket",
          config_value: "picimpact",
        }),
      ]),
    });

    const genericWrite = await app.request("http://localhost/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        config_key: "site_title",
        config_value: "PicImpact",
      }),
    });
    expect(genericWrite.status).toBe(404);
  });

  it("reads legacy v4 S3 keys as fallbacks for the v3 key names", async () => {
    const store = new MemoryPicImpactStore();
    for (const [key, value] of Object.entries({
      "storage.access_key_id": "legacy-key",
      "storage.secret_access_key": "legacy-secret",
      "storage.bucket": "legacy-bucket",
      "storage.public_url": "https://legacy-cdn.example.com",
      "storage.direct_download": "true",
    })) {
      await store.upsertConfig({ config_key: key, config_value: value });
    }
    const app = createApp({ store });

    const configBody = await (await app.request("http://localhost/api/storage-config")).json() as {
      data: Record<string, string>;
    };
    expect(configBody.data).toMatchObject({
      accesskey_id: "legacy-key",
      accesskey_secret: "legacy-secret",
      bucket: "legacy-bucket",
      s3_cdn: "true",
      s3_cdn_url: "https://legacy-cdn.example.com",
      s3_direct_download: "true",
    });
  });

  it("restores S3 storage settings from a current backup", async () => {
    const store = new MemoryPicImpactStore();
    let captured: {
      bucket: string;
      region: string;
      forcePathStyle?: boolean;
      publicUrl?: string;
    } | null = null;
    const uploadStorage = Object.assign(memoryUploadStorage(), { presignedPutUrl: async (key: string) => `https://s3.test/${key}` });
    const storageResolver = createStorageResolver(store, {
      createS3: (options) => {
        captured = options;
        return uploadStorage;
      },
    });
    const { processing, sources } = createUploadProcessing(store, storageResolver);
    const app = createApp({
      store,
      storageResolver,
      processing,
    });
    const configRecord = (key: string, value: string) => ({
      config_key: key,
      config_value: value,
      detail: null,
      createdAt: "2026-11-24T00:00:00.000Z",
      updatedAt: null,
    });

    const response = await app.request("http://localhost/api/backup/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        format: "picimpact-backup",
        version: 2,
        exportedAt: "2026-11-24T00:00:00.000Z",
        source: { orm: "drizzle", database: "postgresql" },
        payload: {
          configs: [
            configRecord("accesskey_id", "v3-key"),
            configRecord("accesskey_secret", "v3-secret"),
            configRecord("region", "oss-cn-hongkong"),
            configRecord("endpoint", "oss-cn-hongkong.aliyuncs.com"),
            configRecord("bucket", "v3-bucket"),
            configRecord("storage_folder", "picimpact/images"),
            configRecord("force_path_style", "false"),
            configRecord("s3_cdn", "true"),
            configRecord("s3_cdn_url", "https://cdn.example.com"),
          ],
          albums: [],
          images: [],
          imageAlbumRelations: [],
          photoSources: [],
          photoResources: [],
        },
      }),
    });
    expect(response.status).toBe(200);

    const imageId = await testPhotoUpload(app, store, "s3", new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" }));

    // 对齐 v3：region 原样使用、寻址开关严格生效，CDN 开启时对象地址走 CDN 域名
    expect(captured).toMatchObject({
      bucket: "v3-bucket",
      region: "oss-cn-hongkong",
      forcePathStyle: false,
      publicUrl: "https://cdn.example.com",
    });
    const key = sources.get(imageId)!.key;
    expect(key).toContain("picimpact/images/picimpact-media-v1/");
    expect(await uploadStorage.get(key)).not.toBeNull();
  });

  it("migrates only v3 albums, photos, and their relations", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertConfig({ config_key: "custom_title", config_value: "Keep me" });
    const app = createApp({ store });
    const timestamp = "2026-11-24T00:00:00.000Z";
    await store.upsertImage({ id: "legacy-photo", url: "https://example.test/original.jpg" });
    const request = (path: string, body: unknown) => app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const image = (await store.listImages())[0]!;
    const relation = { imageId: image.id, album_value: "travel" };
    const v3 = {
      format: "picimpact-backup", version: 1, exportedAt: timestamp,
      source: { orm: "prisma", database: "postgresql" },
      payload: {
        configs: [{ config_key: "custom_title", config_value: "Do not restore" }],
        albums: [{
          album_value: "travel", name: "Travel", detail: null, show: 0,
          sort: 0, license: null, image_sorting: 1, del: 0, createdAt: timestamp,
          updatedAt: null, theme: "3", random_show: 0, daily_weight: 7,
        }],
        images: [image],
        imageAlbumRelations: [relation],
      },
    };

    expect((await request("/api/backup/import", v3)).status).toBe(400);
    const preview = await request("/api/backup/import/v3/preview", v3);
    expect(preview.status).toBe(200);
    expect(await preview.json()).toMatchObject({
      data: { counts: { configs: 0, albums: 1, images: 1, imageAlbumRelations: 1 } },
    });
    expect(await store.listAlbums()).toEqual([]);
    const invalid = { ...v3, payload: { ...v3.payload, images: [] } };
    expect((await request("/api/backup/import/v3", invalid)).status).toBe(400);
    expect(await store.listAlbums()).toEqual([]);
    const response = await request("/api/backup/import/v3", v3);
    expect(response.status).toBe(200);
    expect(await store.listConfigs()).toMatchObject([{ config_key: "custom_title", config_value: "Keep me" }]);
    expect(await store.listAlbums()).toMatchObject([{ album_value: "travel", name: "Travel", show: 0 }]);
    expect(await store.listImageRelations()).toEqual([relation]);
    expect(await store.listImages()).toEqual([image]);
  });

  it("round-trips a current backup through the export and import routes", async () => {
    const source = new MemoryPicImpactStore();
    await source.upsertConfig({ config_key: "custom_title", config_value: "Current site" });
    await source.upsertAlbum({ album_value: "travel", name: "Travel" });
    await source.upsertImage({ id: "current-photo", storage_id: "s3", image_key: "original.jpg" });
    await source.setImageAlbum("current-photo", "travel");
    const exported = await createApp({ store: source }).request("/api/backup/export");
    const body = await exported.text();
    expect(exported.headers.get("content-disposition")).toContain("picimpact-backup-v2-");
    expect(JSON.parse(body)).toMatchObject({ version: 2, payload: { photoSources: [], photoResources: [] } });

    const destination = new MemoryPicImpactStore();
    const app = createApp({ store: destination });
    const request = (path: string) => app.request(path, {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    });
    expect((await request("/api/backup/import/v3")).status).toBe(400);
    expect((await request("/api/backup/import")).status).toBe(200);
    expect(await destination.listConfigs()).toMatchObject([{ config_key: "custom_title", config_value: "Current site" }]);
    expect(await destination.listImages()).toMatchObject([{ id: "current-photo", storage_id: "s3", image_key: "original.jpg" }]);
    expect(await destination.listImageRelations()).toEqual([{ imageId: "current-photo", album_value: "travel" }]);
  });

  it("uploads an image to the configured object storage and serves it back", async () => {
    const store = new MemoryPicImpactStore();
    const storage = memoryUploadStorage();
    const { processing } = createUploadProcessing(store, async () => ({ storage, maxUploadBytes: 100, storageFolder: "",
      managed: { storage, location: "photos", storageFolder: "" } }));
    const app = createApp({ store, processing });
    const id = await testPhotoUpload(app, store, "s3", new File([new Uint8Array([1, 2, 3])], "sample.jpg", { type: "image/jpeg" }));
    const stored = await app.request(`/api/media/${id}/original`);
    expect(stored.status).toBe(200);
    expect(stored.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await stored.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("uploads to the chosen provider and reads new and legacy links independently", async () => {
    const store = new MemoryPicImpactStore();
    for (const [key, value] of Object.entries({
      "storage.driver": "r2",
      "storage.bucket": "s3-bucket",
      "storage.access_key_id": "access",
      "storage.secret_access_key": "secret",
      "storage.storage_folder": "s3-folder",
      "storage.r2.account_id": "account",
      "storage.r2.access_key_id": "access",
      "storage.r2.secret_access_key": "secret",
      "storage.r2.bucket": "r2-bucket",
      "storage.r2.storage_folder": "r2-folder",
    })) {
      await store.upsertConfig({ config_key: key, config_value: value });
    }
    const s3 = Object.assign(memoryUploadStorage(), { presignedPutUrl: async (key: string) => `https://s3.test/${key}` });
    const r2 = Object.assign(memoryUploadStorage(), { presignedPutUrl: async (key: string) => `https://r2.test/${key}` });
    await r2.put({ key: "legacy/photo.jpg", body: new Uint8Array([42]), contentLength: 1, contentType: "image/jpeg" });
    const storageResolver = createStorageResolver(store, { createS3: ({ bucket }) => bucket === "s3-bucket" ? s3 : r2 });
    const { processing, sources } = createUploadProcessing(store, storageResolver);
    const app = createApp({ store, storageResolver, processing });

    for (const [provider, target, other] of [["s3", s3, r2], ["r2", r2, s3]] as const) {
      const file = new File([provider], "photo.jpg", { type: "image/jpeg" });
      const preview = await avifPreview("photo.avif");
      const response = provider === "r2" ? await authorizePhoto(app, provider, file, preview) : null;
      if (response) expect(response.status).toBe(201);
      const upload = response ? await response.json() as TestUpload : null;
      const id = upload?.id ?? await testPhotoUpload(app, store, provider, file, preview);
      if (upload) {
        for (const [part, blob] of [[upload.original, file], [upload.previews.thumbnail, preview], [upload.previews.gallery, preview]] as const) {
          const url = new URL(part.url);
          expect(url.hostname).toBe("r2.test");
          await target.put({ key: url.pathname.slice(1), body: await blob.arrayBuffer(), contentType: blob.type, contentLength: blob.size });
        }
        expect((await app.request(`/api/photos/uploads/${id}/confirm`, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ album: "/uploads", metadata: { width: 4, height: 4 } }) })).status).toBe(201);
      }
      const key = sources.get(id)!.key;
      expect(key).toMatch(new RegExp(`^${provider}-folder/picimpact-media-v1/`));
      expect(await target.get(key)).not.toBeNull();
      expect(await other.get(key)).toBeNull();
      const [photo] = await processing.presentation([id], false);
      const original = await app.request(photo.url!);
      expect(original.headers.get("content-length")).toBe(String(provider.length));
      expect(await original.text()).toBe(provider);
      expect((await app.request(photo.preview_url!)).headers.get("content-type")).toBe("image/avif");
    }

    const legacy = await app.request("/api/storage/legacy/photo.jpg");
    expect(new Uint8Array(await legacy.arrayBuffer())).toEqual(new Uint8Array([42]));

    expect((await authorizePhoto(app, "unknown", new File(["invalid"], "photo.jpg", { type: "image/jpeg" }))).status).toBe(400);
  });

  it("requires a Better Auth session when auth is configured", async () => {
    const app = createApp({
      store: new MemoryPicImpactStore(),
      auth: {
        handler: () => new Response(null, { status: 204 }),
        isRegistrationOpen: async () => false,
        api: {
          getSession: async () => null,
        },
      },
    });

    const response = await app.request("http://localhost/api/config");
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      code: 401,
      message: "Authentication required",
    });
  });

  it("serves site display config publicly and updates it through the admin API", async () => {
    const store = new MemoryPicImpactStore();
    const app = createApp({ store });

    // 默认值：标题回落 PicImpact，其余为空
    const initial = await app.request("http://localhost/api/public/site");
    expect(initial.status).toBe(200);
    expect(initial.headers.get("cache-control")).toContain("public");
    expect(await initial.json()).toEqual({
      data: {
        title: "PicImpact",
        faviconUrl: "",
        author: "",
        umamiHost: "",
        umamiAnalytics: "",
      },
    });

    const saved = await app.request("http://localhost/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "我的影集",
        faviconUrl: "https://cdn.example.test/favicon.ico",
        umamiHost: "https://analytics.example.test/script.js",
        umamiAnalytics: "umami-site-id",
      }),
    });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      data: {
        title: "我的影集",
        faviconUrl: "https://cdn.example.test/favicon.ico",
        umamiHost: "https://analytics.example.test/script.js",
        umamiAnalytics: "umami-site-id",
      },
    });

    const updated = await app.request("http://localhost/api/public/site");
    expect(await updated.json()).toMatchObject({
      data: { title: "我的影集", umamiHost: "https://analytics.example.test/script.js" },
    });

    // 清空：空字符串存为 null，读取时回落默认标题
    const cleared = await app.request("http://localhost/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "", author: "" }),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({
      data: { title: "PicImpact", author: "" },
    });
  });

  it("uses Umami Cloud for a v3 Website ID with no custom script URL", async () => {
    const store = new MemoryPicImpactStore();
    await store.upsertConfig({ config_key: "umami_analytics", config_value: "umami-site-id" });
    await store.upsertConfig({ config_key: "umami_host", config_value: "" });
    const app = createApp({ store });

    const settings = await app.request("/api/site");
    expect(await settings.json()).toMatchObject({ data: { umamiHost: "", umamiAnalytics: "umami-site-id" } });

    const site = await app.request("/api/public/site");
    expect(await site.json()).toMatchObject({
      data: { umamiHost: "https://cloud.umami.is/script.js", umamiAnalytics: "umami-site-id" },
    });
  });

  it("validates and guards site config updates", async () => {
    const store = new MemoryPicImpactStore();
    const app = createApp({
      store,
      auth: {
        handler: () => new Response(null, { status: 204 }),
        isRegistrationOpen: async () => false,
        api: { getSession: async () => null },
      },
    });

    // 配置了鉴权时未登录不可读写
    const read = await app.request("http://localhost/api/site");
    expect(read.status).toBe(401);
    const write = await app.request("http://localhost/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "x" }),
    });
    expect(write.status).toBe(401);

    // 公开端点不受鉴权影响
    const publicRead = await app.request("http://localhost/api/public/site");
    expect(publicRead.status).toBe(200);

    // 空对象与非法 favicon URL 拒绝
    const openApp = createApp({ store });
    const empty = await openApp.request("http://localhost/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(empty.status).toBe(400);
    const invalid = await openApp.request("http://localhost/api/site", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ faviconUrl: "not-a-url" }),
    });
    expect(invalid.status).toBe(400);
  });

  it.each([true, false])(
    "reports registration availability without caching it: %s",
    async (registrationOpen) => {
      const app = createApp({
        store: new MemoryPicImpactStore(),
        auth: {
          handler: () => new Response(null, { status: 204 }),
          isRegistrationOpen: async () => registrationOpen,
          api: { getSession: async () => null },
        },
      });

      const response = await app.request("http://localhost/api/session");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.json()).toEqual({
        configured: true,
        authenticated: false,
        registrationOpen,
        session: null,
      });
    },
  );

  it("includes the Better Auth two-factor and passkey plugin tables in the schema", () => {
    expect(Object.keys(schema)).toEqual(
      expect.arrayContaining([
        "user",
        "session",
        "account",
        "verification",
        "twoFactor",
        "passkey",
      ]),
    );
    // twoFactor 插件 1.7.x 的 user 标记字段与表字段
    expect(Object.keys(schema.user)).toEqual(
      expect.arrayContaining([
        "id",
        "name",
        "email",
        "username",
        "emailVerified",
        "image",
        "twoFactorEnabled",
        "createdAt",
        "updatedAt",
      ]),
    );
    expect(Object.keys(schema.twoFactor)).toEqual(
      expect.arrayContaining([
        "id",
        "secret",
        "backupCodes",
        "userId",
        "verified",
        "failedVerificationCount",
        "lockedUntil",
      ]),
    );
    expect(Object.keys(schema.passkey)).toEqual(
      expect.arrayContaining([
        "id",
        "name",
        "publicKey",
        "userId",
        "credentialID",
        "counter",
        "deviceType",
        "backedUp",
        "transports",
        "createdAt",
        "aaguid",
      ]),
    );
  });

  it("resolves storage settings from the config store at request time", async () => {
    const store = new MemoryPicImpactStore();
    const resolveStorage = createStorageResolver(store);
    expect((await resolveStorage()).maxUploadBytes).toBe(200 * 1024 * 1024);
    // 未配置驱动时不提供任何对象存储
    expect((await resolveStorage()).storage).toBeNull();

    await store.upsertConfig({
      config_key: "storage.max_upload_bytes",
      config_value: "3",
    });
    const limited = await resolveStorage();
    expect(limited.maxUploadBytes).toBe(3);
    expect(limited.storage).toBeNull();

    const s3Resolver = createStorageResolver(store, {
      createS3: (options) => new S3FetchObjectStorage(options),
    });
    await store.upsertConfig({ config_key: "storage.driver", config_value: "s3" });
    await store.upsertConfig({ config_key: "storage.bucket", config_value: "picimpact" });
    await store.upsertConfig({ config_key: "storage.access_key_id", config_value: "access" });
    await store.upsertConfig({ config_key: "storage.secret_access_key", config_value: "secret" });
    const resolved = await s3Resolver();
    expect(resolved.maxUploadBytes).toBe(3);
    expect(resolved.storage).toBeInstanceOf(S3FetchObjectStorage);
  });

  it("signs S3 requests with the Worker-compatible Web Crypto adapter", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const storage = new S3FetchObjectStorage({
      endpoint: "https://s3.example.test",
      region: "auto",
      bucket: "picimpact",
      accessKeyId: "access",
      secretAccessKey: "secret",
    });

    await storage.put({
      key: "photos/sample.jpg",
      body: new Uint8Array([1, 2, 3]),
      contentType: "image/jpeg",
      contentLength: 3,
    });

    const [, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
    expect(init.method).toBe("PUT");
    expect(new Headers(init.headers).get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=access\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/,
    );
    expect(new Headers(init.headers).get("x-amz-content-sha256")).toBeTruthy();
    expect(init.redirect).toBe("manual");
  });

  it("uses an S3 endpoint hostname and honors virtual-hosted addressing", async () => {
    const store = new MemoryPicImpactStore();
    const storageResolver = createStorageResolver(store, { createS3: (options) => new S3FetchObjectStorage(options) });
    const { processing } = createUploadProcessing(store, storageResolver);
    const app = createApp({ store, processing });
    const fetchMock = vi.fn().mockImplementation(() => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const [key, value] of Object.entries({
      "storage.driver": "s3",
      "storage.endpoint": "s3.example.test",
      "storage.region": "us-east-1",
      "storage.bucket": "picimpact",
      "storage.access_key_id": "access",
      "storage.secret_access_key": "secret",
      "storage.force_path_style": "false",
      "storage.storage_folder": "/gallery/uploads/",
    })) {
      await store.upsertConfig({ config_key: key, config_value: value });
    }
    const original = new File(["original"], "sample.jpg", { type: "image/jpeg" });
    const preview = await avifPreview("sample.avif");
    const upload = await authorizePhoto(app, "s3", original, preview);
    expect(upload.status).toBe(201);
    const targets = await upload.json() as TestUpload;
    expect((await putUploadPart(app, targets.original, original)).status).toBe(204);
    expect((await putUploadPart(app, targets.previews.thumbnail, preview)).status).toBe(204);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      expect.stringMatching(/^https:\/\/picimpact\.s3\.example\.test\/gallery\/uploads\/picimpact-media-v1\/[^/]+\/original\.jpg$/),
      expect.stringMatching(/^https:\/\/picimpact\.s3\.example\.test\/gallery\/uploads\/picimpact-media-v1\/[^/]+\/thumbnail\.avif$/),
    ]);
  });

  it("signs all upload targets against the configured R2 account rather than its public domain", async () => {
    const store = new MemoryPicImpactStore();
    const storageResolver = createStorageResolver(store, { createS3: (options) => new S3FetchObjectStorage(options) });
    const { processing } = createUploadProcessing(store, storageResolver);
    const app = createApp({ store, processing });
    const fetchMock = vi.fn().mockImplementation(() => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const [key, value] of Object.entries({
      "storage.driver": "r2",
      "storage.r2.account_id": "example-account",
      "storage.r2.bucket": "picimpact",
      "storage.r2.access_key_id": "access",
      "storage.r2.secret_access_key": "secret",
      "storage.r2.storage_folder": "/gallery/",
      "storage.r2.public_url": "images.example.test/",
    })) {
      await store.upsertConfig({ config_key: key, config_value: value });
    }
    const upload = await authorizePhoto(app, "r2", new File(["original"], "sample.jpg", { type: "image/jpeg" }), await avifPreview("sample.avif"));
    expect(upload.status).toBe(201);
    const { id, original, previews } = await upload.json() as TestUpload;
    for (const [part, key] of [[original, "original.jpg"], [previews.thumbnail, "thumbnail.avif"], [previews.gallery, "gallery.avif"]] as const) {
      expect(new URL(part.url).origin).toBe("https://example-account.r2.cloudflarestorage.com");
      expect(new URL(part.url).pathname).toBe(`/picimpact/gallery/picimpact-media-v1/${id}/${key}`);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

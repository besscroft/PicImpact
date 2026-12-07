import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { Pool } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { createPostgresDb } from "../src/server/db";
import { images, photoJobs, photoResources, photoSources } from "../src/server/db/schema";
import { ProcessingRepository } from "../src/server/processing/repository";
import { ProcessingService } from "../src/server/processing/service";
import { createNodeProcessingWorker } from "../src/server/processing/worker-node";
import { R2ObjectStorage } from "../src/server/storage";
import { DrizzlePicImpactStore } from "../src/server/store";
import { MemoryObjectStorage, MemoryPicImpactStore } from "./helpers";

function setup(authenticated = true) {
  const queued = new Map<string, string[]>();
  const repo = {
    enqueue: async (ids: string[], resources: string[]) => {
      const scheduled = ids.filter((id) => !queued.has(id));
      for (const id of scheduled) queued.set(id, resources);
      return scheduled;
    },
    tasks: async () => [{ imageId: "photo", title: "Sample", status: "pending", requestedResources: ["metadata"] }],
  };
  const service = new ProcessingService(repo as never, async () => ({ storage: null, storageFolder: "", maxUploadBytes: 100 }));
  const app = createApp({
    store: new MemoryPicImpactStore(),
    processing: service,
    auth: { api: { getSession: async () => authenticated ? { user: { id: "admin" } } : null } } as never,
  });
  const submit = (kind: string, ids = ["photo"]) => app.request("/api/admin/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, ids }),
  });
  return { app, submit, queued };
}

it("queues an EXIF refresh by itself and reports duplicate submissions", async () => {
  const { submit, queued } = setup();
  const first = await submit("exif", ["photo", "photo"]);
  expect(first.status).toBe(202);
  expect(await first.json()).toEqual({ data: { scheduled: ["photo"], skipped: [] } });
  expect(queued.get("photo")).toEqual(["metadata"]);

  const duplicate = await submit("exif");
  expect(await duplicate.json()).toEqual({ data: { scheduled: [], skipped: ["photo"] } });
});

it("queues both AVIF sizes without requesting an EXIF refresh", async () => {
  const { submit, queued } = setup();
  expect((await submit("compression")).status).toBe(202);
  expect(queued.get("photo")).toEqual(["thumbnail", "gallery"]);
  expect((await submit("anything-else", ["other"])).status).toBe(400);
  expect(queued.has("other")).toBe(false);
});

it("lists queue status only for authenticated admins", async () => {
  const { app, submit } = setup(false);
  expect((await app.request("/api/admin/tasks")).status).toBe(401);
  expect((await submit("exif")).status).toBe(401);
  expect((await app.request("/api/admin/tasks/photo")).status).toBe(401);
  expect((await app.request("/api/admin/tasks/batches")).status).toBe(401);
  expect((await app.request("/api/admin/tasks/photo/cancel", { method: "POST" })).status).toBe(401);
  expect((await app.request(`/api/admin/tasks/batches/${randomUUID()}/cancel`, { method: "POST" })).status).toBe(401);
  const response = await setup().app.request("/api/admin/tasks");
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ data: [{ imageId: "photo", status: "pending", requestedResources: ["metadata"] }] });
});

it("returns an entire R2 object as 200 and an actual range as 206", async () => {
  const storage = new R2ObjectStorage({
    get: async () => ({ size: 8, range: { offset: 0, length: 8 }, body: new Response("original").body }),
  } as never);
  const full = await storage.stream("original.jpg");
  expect(full?.status).toBe(200);
  expect(full?.headers.get("Content-Range")).toBeNull();
  const partial = await storage.stream("original.jpg", { range: "bytes=0-7" });
  expect(partial?.status).toBe(206);
  expect(partial?.headers.get("Content-Range")).toBe("bytes 0-7/8");
});

const databaseUrl = process.env.TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)("task processing with PostgreSQL", () => {
  const schema = `tasks_${randomUUID().replaceAll("-", "")}`;
  let admin: Pool;
  let pool: Pool;
  beforeAll(async () => {
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(`CREATE SCHEMA "${schema}"`);
    pool = new Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
    for (const migration of readMigrationFiles({ migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)) })) {
      for (const statement of migration.sql) await pool.query(statement.replaceAll('"public".', `"${schema}".`));
    }
  });
  afterAll(async () => {
    await pool?.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  it("publishes both local previews with the original without a queued job", async () => {
    const db = createPostgresDb(pool);
    const repository = new ProcessingRepository(db);
    const store = new DrizzlePicImpactStore(db);
    const memory = new MemoryObjectStorage();
    const storage = Object.assign(memory, {
      head: async (key: string) => {
        const object = await memory.get(key);
        return object && { size: object.body.length, mime: object.contentType, etag: "original-etag", modified: "date" };
      },
      stream: async (key: string) => {
        const object = await memory.get(key);
        return object && new Response(Uint8Array.from(object.body));
      },
    });
    const resolve = async () => ({ provider: "s3" as const, storage, maxUploadBytes: 1000, storageFolder: "",
      managed: { storage, location: "client-upload-bucket", storageFolder: "" } });
    const processing = new ProcessingService(repository, resolve, false, store);
    const app = createApp({ store, storageResolver: resolve, processing });
    await store.upsertAlbum({ name: "Client uploads", album_value: "client-uploads" });
    const image = Uint8Array.of(255, 216, 255, 217);
    const body = { provider: "s3", file: { name: "original.jpg", mime: "image/jpeg", size: image.length }, previews: {
      thumbnail: { mime: "image/jpeg", size: image.length, width: 640, height: 480 },
      gallery: { mime: "image/jpeg", size: image.length, width: 1200, height: 900 },
    } };
    const post = (path: string, value: unknown) => app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
    const authorized = await post("/api/photos/uploads/authorize", body);
    expect(authorized.status).toBe(201);
    type Target = { url: string; headers: HeadersInit };
    const { id, original, previews } = await authorized.json() as { id: string; original: Target; previews: Record<string, Target> };
    const put = (target: Target, bytes = image) => app.request(target.url, { method: "PUT", headers: target.headers, body: bytes });
    expect((await put(previews.thumbnail, Uint8Array.of(0, 0, 0, 0))).status).toBe(400);
    for (const target of [original, previews.thumbnail, previews.gallery]) expect((await put(target)).status).toBe(204);
    const confirmation = { album: "client-uploads", metadata: { width: 1200, height: 900, exif: { make: "PicImpact" } } };
    const confirmPath = `/api/photos/uploads/${id}/confirm`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await post(confirmPath, confirmation);
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({ data: { id, processing_status: null } });
    }
    const [photo] = await processing.presentation([id], false);
    expect(photo).toMatchObject({ preview_width: 640, gallery_width: 1200, width: 1200, exif: { make: "PicImpact" }, processing_status: null });
    expect((await repository.seen(id))?.job).toBeNull();
    expect(await repository.getUpload(id)).toBeUndefined();
    for (const url of [photo.url, photo.preview_url, photo.gallery_url]) {
      const response = await app.request(url!);
      expect(response.headers.get("content-type")).toBe("image/jpeg");
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(image);
    }
  });

  it("refreshes legacy photo EXIF and publishes two freshly versioned AVIF sizes", async () => {
    const db = createPostgresDb(pool);
    const repository = new ProcessingRepository(db);
    const store = new DrizzlePicImpactStore(db);
    const original = await sharp({ create: { width: 1800, height: 900, channels: 3, background: "blue" } })
      .jpeg().withExif({ IFD0: { Make: "PicImpact" } }).toBuffer();
    const originalKey = "photos/sunset.jpg";
    const info = { size: original.length, etag: '"original"', modified: "Tue, 01 Dec 2026 00:00:00 GMT", mime: "image/jpeg" };
    const objects = new MemoryObjectStorage();
    const storage = Object.assign(objects, {
      head: async (key: string) => key === originalKey ? info : null,
      stream: async (key: string) => {
        if (key === originalKey) return new Response(Uint8Array.from(original));
        const derivative = await objects.get(key);
        return derivative ? new Response(Uint8Array.from(derivative.body)) : null;
      },
    });
    const storageResolver = async () => ({ storage, maxUploadBytes: 10_000_000, storageFolder: "photos", managed: { storage, location: "test-bucket", storageFolder: "photos" } });
    const processing = new ProcessingService(repository, storageResolver);
    const worker = createNodeProcessingWorker(processing);
    const app = createApp({ store, storageResolver, processing });
    await db.insert(images).values({
      id: "sunset", title: "Sunset", url: "/api/storage/photos/sunset.jpg?storage=s3", image_key: originalKey,
      storage_id: "s3", image_name: "sunset.jpg", show: 0, exif: { make: "old" },
    });
    const submit = async (kind: string) => {
      const response = await app.request("/api/admin/tasks", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ids: ["sunset"] }),
      });
      expect(response.status).toBe(202);
      return response.json();
    };
    expect(await submit("exif")).toEqual({ data: { scheduled: ["sunset"], skipped: [] } });
    expect(await submit("compression")).toEqual({ data: { scheduled: [], skipped: ["sunset"] } });
    expect(await worker.tick()).toBe(1);
    expect((await repository.seen("sunset")).image.exif).toMatchObject({ make: "PicImpact" });
    expect((await repository.resources("sunset")).map(({ kind }) => kind)).toEqual(["metadata"]);

    expect(await submit("compression")).toMatchObject({ data: { scheduled: ["sunset"] } });
    expect(await worker.tick()).toBe(1);
    expect(await repository.tasks(1, "completed")).toMatchObject([{ imageId: "sunset", requestedResources: ["thumbnail", "gallery"] }]);
    const [first] = await processing.presentation(["sunset"], true);
    for (const [url, width, height] of [[first.preview_url!, 640, 320], [first.gallery_url!, 1536, 768]] as const) {
      const response = await app.request(url);
      expect(response.headers.get("Content-Type")).toBe("image/avif");
      expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({ compression: "av1", width, height });
    }
    expect(await submit("compression")).toMatchObject({ data: { scheduled: ["sunset"] } });
    expect(await worker.tick()).toBe(1);
    const [rebuilt] = await processing.presentation(["sunset"], true);
    expect(rebuilt.preview_url).not.toBe(first.preview_url);
    expect(rebuilt.gallery_url).not.toBe(first.gallery_url);
    expect((await db.select().from(photoJobs))[0].resources).toEqual([]);
    expect(Buffer.from(await (await app.request("/api/public/download/sunset")).arrayBuffer())).toEqual(original);
  });

  it("retries only the failed resources without replacing the task type", async () => {
    const db = createPostgresDb(pool);
    const repository = new ProcessingRepository(db);
    const store = new DrizzlePicImpactStore(db);
    const processing = new ProcessingService(repository, async () => ({ storage: null, maxUploadBytes: 1, storageFolder: "" }));
    const app = createApp({ store, processing });
    await db.insert(images).values({ id: "failed" });
    await db.insert(photoSources).values({ imageId: "failed", provider: "r2", location: "bucket", key: "failure.jpg",
      size: 1, etag: "etag", modified: "date", mime: "image/jpeg", filename: "failure.jpg", revision: "revision" });
    await db.insert(photoJobs).values({ imageId: "failed", revision: "revision", status: "failed", attempts: 4,
      requestedResources: ["thumbnail", "gallery"], resources: ["gallery"], runId: "first-run" });
    const retry = () => app.request("/api/admin/tasks/failed/retry", { method: "POST" });
    expect((await retry()).status).toBe(202);
    expect((await retry()).status).toBe(409);
    expect(await repository.claim(60_000)).toMatchObject({ imageId: "failed", attempts: 1, resources: ["gallery"],
      requestedResources: ["thumbnail", "gallery"], runId: "first-run" });
  });

  it("snapshots the whole library, survives a new worker, and reports actual batch progress", async () => {
    await pool.query('TRUNCATE "images" CASCADE');
    const db = createPostgresDb(pool);
    const store = new DrizzlePicImpactStore(db);
    const original = await sharp({ create: { width: 32, height: 24, channels: 3, background: "red" } })
      .jpeg().withExif({ IFD0: { Make: "Batch Camera" } }).toBuffer();
    const info = { size: original.length, etag: '"original"', modified: new Date(0).toISOString(), mime: "image/jpeg" };
    const storage = Object.assign(new MemoryObjectStorage(), {
      head: async (key: string) => key === "legacy.jpg" ? info : null,
      stream: async (key: string) => key === "legacy.jpg" ? new Response(Uint8Array.from(original)) : null,
    });
    const resolve = async () => ({ storage, maxUploadBytes: 1000, storageFolder: "", managed: { storage, location: "bucket", storageFolder: "" } });
    const service = () => new ProcessingService(new ProcessingRepository(db), resolve, true, store);
    const app = createApp({ store, storageResolver: resolve, processing: service() });
    await db.insert(images).values([
      { id: "01-legacy", title: "Private photo", show: 1, storage_id: "s3", image_name: "legacy.jpg", image_key: "legacy.jpg" },
      { id: "02-video", url: "/video.mov", video_url: "/video.mov" },
      { id: "03-deleted", del: 1 },
      ...Array.from({ length: 26 }, (_, index) => ({ id: `skip-${index}`, image_name: "unavailable.jpg" })),
    ]);
    const endpoint = "/api/admin/tasks/batches";
    const start = () => app.request(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"kind":"exif"}' });
    const submitted = await start();
    expect(submitted.status).toBe(202);
    expect(await submitted.json()).toMatchObject({ data: { total: 28 } });
    expect((await start()).status).toBe(409);
    await db.insert(images).values({ id: "new-upload" });
    const batches = async () => (await (await app.request(endpoint)).json()) as { data: unknown[] };
    expect((await batches()).data[0]).toMatchObject({ total: 28, waiting: 28, completed: 0, skipped: 0 });

    const worker = createNodeProcessingWorker(service());
    await worker.tick();
    const detail = await app.request("/api/admin/tasks/01-legacy");
    expect(detail.status).toBe(200);
    expect(await detail.json()).toMatchObject({ data: { title: "Private photo", status: "completed", requestedResources: ["metadata"], remainingResources: [], attempts: 1 } });
    expect((await batches()).data[0]).toMatchObject({ waiting: 27, completed: 1 });
    for (let index = 0; index < 27; index += 1) await worker.tick();
    expect((await batches()).data[0]).toMatchObject({ waiting: 0, completed: 1, skipped: 27 });
    expect((await app.request("/api/admin/tasks/new-upload")).status).toBe(404);
    expect(await db.select({ content: images.exif }).from(images)).toContainEqual({ content: expect.objectContaining({ make: "Batch Camera" }) });
  });

  async function cancellationFixture(ids: string[]) {
    await pool.query('TRUNCATE "photo_task_batches", "photo_task_items", "images" CASCADE');
    const db = createPostgresDb(pool);
    const repository = new ProcessingRepository(db);
    const store = new DrizzlePicImpactStore(db);
    const service = new ProcessingService(repository, async () => ({ storage: null, maxUploadBytes: 1, storageFolder: "" }), true, store);
    const app = createApp({ store, processing: service });
    await db.insert(images).values(ids.map((id) => ({ id, exif: { make: "kept" } })));
    await db.insert(photoSources).values(ids.map((id) => ({ imageId: id, provider: "r2", location: "bucket", key: `${id}.jpg`,
      size: 1, etag: "etag", modified: "date", mime: "image/jpeg", filename: `${id}.jpg`, revision: "revision" })));
    const submit = (path: string, body?: object) => app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
    return { db, repository, service, app, submit };
  }

  it("cancels a claimed photo job without discarding published resources or cancelling a newer job", async () => {
    const { db, repository, app, submit } = await cancellationFixture(["photo"]);
    await db.insert(photoJobs).values({ imageId: "photo", revision: "revision", status: "partial",
      resources: ["gallery"], requestedResources: ["thumbnail", "gallery"], runId: "first-run" });
    await db.insert(photoResources).values({ imageId: "photo", kind: "thumbnail", revision: "revision", version: "first-thumbnail" });
    const job = (await repository.claim(60_000))!;
    const endpoint = "/api/admin/tasks/photo/cancel";
    expect((await submit(endpoint, { runId: "stale-run" })).status).toBe(409);
    expect((await submit(endpoint, { runId: job.runId })).status).toBe(200);
    expect(await repository.finish(job, { rows: [], patch: { exif: { make: "stale result" } }, remaining: [] })).toBe(false);
    expect((await repository.seen("photo")).image.exif).toEqual({ make: "kept" });
    expect(await repository.resources("photo")).toMatchObject([{ kind: "thumbnail", version: "first-thumbnail" }]);
    expect(await repository.claim(60_000)).toBeUndefined();
    expect(await (await app.request("/api/admin/tasks?status=cancelled")).json()).toMatchObject({ data: [{ status: "cancelled", remainingResources: ["gallery"] }] });
    expect((await submit(endpoint, { runId: job.runId })).status).toBe(409);
    expect(await (await submit("/api/admin/tasks", { kind: "exif", ids: ["photo"] })).json()).toMatchObject({ data: { scheduled: ["photo"] } });
    expect((await submit(endpoint, { runId: job.runId })).status).toBe(409);
    expect(await repository.claim(60_000)).toMatchObject({ imageId: "photo", resources: ["metadata"] });
  });

  it("cancels an entire batch without touching completed or unrelated work", async () => {
    const { repository, service, app, submit } = await cancellationFixture(["01-done", "02-running", "03-queued", "04-claimed", "05-waiting", "06-independent"]);
    const endpoint = "/api/admin/tasks/batches";
    const started = await submit(endpoint, { kind: "exif" });
    const { data: { id } } = await started.json() as { data: { id: string } };
    const enqueue = async () => service.enqueueBatchItem((await repository.claimBatch(60_000, true))!);
    await enqueue();
    const done = (await repository.claim(60_000))!;
    expect(await repository.finish(done, { rows: [], patch: {}, remaining: [] })).toBe(true);
    await enqueue();
    const running = (await repository.claim(60_000))!;
    await enqueue();
    const waiting = (await repository.claimBatch(60_000, true))!;
    await submit("/api/admin/tasks", { kind: "exif", ids: ["06-independent"] });
    expect((await submit(`${endpoint}/${id}/cancel`)).status).toBe(200);
    expect((await submit(`${endpoint}/${id}/cancel`)).status).toBe(409);
    await service.enqueueBatchItem(waiting);
    expect(await repository.finish(running, { rows: [], patch: {}, remaining: [] })).toBe(false);
    expect(await repository.claimBatch(60_000, true)).toBeUndefined();
    expect(await repository.claim(60_000)).toMatchObject({ imageId: "06-independent" });
    expect(await repository.claim(60_000)).toBeUndefined();
    expect(await (await app.request(endpoint)).json()).toMatchObject({ data: [{ id, cancelledAt: expect.any(String),
      total: 6, waiting: 0, processing: 0, queued: 0, completed: 1, cancelled: 5 }] });
    expect(await repository.task("01-done")).toMatchObject({ status: "completed" });
    expect(await repository.task("02-running")).toMatchObject({ status: "cancelled" });
    expect(await repository.task("03-queued")).toMatchObject({ status: "cancelled" });
    expect(await repository.task("04-claimed")).toBeUndefined();
    expect((await submit(endpoint, { kind: "compression" })).status).toBe(202);
  });

  it("updates batch progress when an individual photo task is cancelled", async () => {
    const { repository, service, app, submit } = await cancellationFixture(["photo"]);
    const endpoint = "/api/admin/tasks/batches";
    expect((await submit(endpoint, { kind: "compression" })).status).toBe(202);
    await service.enqueueBatchItem((await repository.claimBatch(60_000, true))!);
    const task = (await repository.task("photo"))!;
    expect((await submit("/api/admin/tasks/photo/cancel", { runId: task.runId })).status).toBe(200);
    expect(await (await app.request(endpoint)).json()).toMatchObject({ data: [{ total: 1, queued: 0, cancelled: 1, cancelledAt: null }] });
    expect(await repository.claim(60_000)).toBeUndefined();
    expect((await submit(endpoint, { kind: "exif" })).status).toBe(202);
  });

  it("keeps one selectable submission for more than 25 photos and preserves their details after a later run", async () => {
    const ids = Array.from({ length: 26 }, (_, index) => `photo-${String(index).padStart(2, "0")}`);
    const { repository, service, app, submit } = await cancellationFixture([...ids, "unselected"]);
    const endpoint = "/api/admin/tasks/batches";
    const start = await submit(endpoint, { kind: "compression", ids: [...ids, ids[0], "missing"] });
    expect(start.status).toBe(202);
    const { data: { id } } = await start.json() as { data: { id: string } };
    const list = async () => (await app.request(endpoint)).json();
    expect(await list()).toMatchObject({ data: [{ id, scope: "selection", total: 27, waiting: 27 }], hasNext: false, activeFull: false });
    const detail = async (page = 1) => (await app.request(`${endpoint}/${id}?page=${page}`)).json();
    expect(await detail()).toMatchObject({ data: { batch: { id, total: 27 }, items: [{ imageId: "missing", status: "waiting" }, ...ids.slice(0, 24).map((imageId) => ({ imageId, status: "waiting" }))], hasNext: true } });
    expect(await detail(2)).toMatchObject({ data: { items: ids.slice(24).map((imageId) => ({ imageId })), hasNext: false } });
    await service.enqueueBatchItem((await repository.claimBatch(60_000, true))!);
    await service.enqueueBatchItem((await repository.claimBatch(60_000, true))!);
    const job = (await repository.claim(60_000))!;
    expect(job.imageId).toBe(ids[0]);
    expect(await repository.finish(job, { rows: [], patch: {}, remaining: [] })).toBe(true);
    await submit("/api/admin/tasks", { kind: "exif", ids: [ids[0]] });
    expect(await detail()).toMatchObject({ data: { batch: { completed: 1, skipped: 1 }, items: [
      { imageId: "missing", status: "skipped", error: expect.any(String) },
      { imageId: ids[0], status: "completed", attempts: 1, requestedResources: ["thumbnail", "gallery"], remainingResources: [] },
      ...ids.slice(1, 24).map((imageId) => ({ imageId })),
    ] } });
    const full = await submit(endpoint, { kind: "exif" });
    expect(full.status).toBe(202);
    expect(await list()).toMatchObject({ data: [{ scope: "all", total: 27 }, { id, scope: "selection" }], activeFull: true });
    expect((await app.request(`${endpoint}/${randomUUID()}`)).status).toBe(404);
  });
});

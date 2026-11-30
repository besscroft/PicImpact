import { expect, it } from "vite-plus/test";

import { createApp } from "../src/server/app";
import { MemoryObjectStorage, MemoryPicImpactStore } from "./helpers";

it("keeps managed originals out of the legacy object route", async () => {
  const storage = new MemoryObjectStorage();
  const key = "photos/picimpact-media-v1/private-photo/original.jpg";
  await storage.put({ key, body: new Uint8Array([1]), contentLength: 1, contentType: "image/jpeg" });
  const app = createApp({ store: new MemoryPicImpactStore(), storage });
  expect((await app.request(`/api/storage/${key}`)).status).toBe(404);
});

it("does not expose a hidden legacy photo through a guessed storage key", async () => {
  const storage = new MemoryObjectStorage();
  const key = "photos/hidden.jpg";
  await storage.put({ key, body: new Uint8Array([1]), contentLength: 1, contentType: "image/jpeg" });
  const store = new MemoryPicImpactStore();
  await store.upsertImage({
    id: "hidden-photo",
    image_key: key,
    url: "/api/storage/photos/hidden.jpg",
    show: 1,
    show_on_mainpage: 1,
  });
  const app = createApp({
    store,
    storage,
    auth: {
      handler: () => new Response(null, { status: 404 }),
      isRegistrationOpen: async () => false,
      api: { getSession: async () => null },
    },
  });
  expect((await app.request(`/api/storage/${key}`)).status).toBe(404);
});

it("does not treat a standalone video as a photograph to process", async () => {
  const { classifyUpload } = await import("../src/server/processing/model");
  expect(classifyUpload("clip.mov", "video/quicktime")).toBe("video");
  expect(classifyUpload("camera.CR3", "application/octet-stream")).toBe("image");
  expect(classifyUpload("script.html", "text/html")).toBeNull();
});

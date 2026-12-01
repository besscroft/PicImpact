import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { init } from "@jsquash/avif/encode.js";
import sharp from "sharp";
import { expect, it } from "vite-plus/test";

import { encodeAvifPreview } from "../src/avif-encoder";
import { createApp } from "../src/server/app";
import { MemoryObjectStorage, MemoryPicImpactStore } from "./helpers";

it("stores and serves the AVIF produced by the upload fallback encoder", async () => {
  const require = createRequire(import.meta.url);
  const wasmBinary = await readFile(require.resolve("@jsquash/avif/codec/enc/avif_enc.wasm"));
  await init({ wasmBinary });

  const original = await sharp({ create: { width: 800, height: 1600, channels: 3, background: "red" } }).jpeg().toBuffer();
  const { data, info } = await sharp(original).resize(320, 640).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const preview = await encodeAvifPreview({ data: new Uint8ClampedArray(data), width: info.width, height: info.height, colorSpace: "srgb" });
  const body = new FormData();
  body.set("file", new File([new Uint8Array(original)], "portrait.jpg", { type: "image/jpeg" }));
  body.set("persist", "0");
  body.set("preview", preview, "preview.avif");

  const app = createApp({ store: new MemoryPicImpactStore(), storage: new MemoryObjectStorage() });
  const upload = await app.request("/api/photos/upload", { method: "POST", body });
  expect(upload.status).toBe(201);
  const { object } = await upload.json() as { object: { url: string; previewUrl: string } };
  expect(object.previewUrl).not.toBe(object.url);
  expect(new URL(object.previewUrl).pathname).toMatch(/\.avif$/);
  const stored = await app.request(object.previewUrl);
  expect(stored.headers.get("content-type")).toBe("image/avif");
  expect(await sharp(Buffer.from(await stored.arrayBuffer())).metadata()).toMatchObject({
    mediaType: "image/avif", width: 320, height: 640,
  });
});

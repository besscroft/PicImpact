import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { init } from "@jsquash/avif/encode.js";
import sharp from "sharp";
import { expect, it } from "vite-plus/test";

import { encodeAvifPreview } from "../src/avif-encoder";
import { createApp } from "../src/server/app";
import { createUploadProcessing, memoryUploadStorage, MemoryPicImpactStore, testPhotoUpload } from "./helpers";

it("stores and serves the AVIF produced by the upload fallback encoder", async () => {
  const require = createRequire(import.meta.url);
  const wasmBinary = await readFile(require.resolve("@jsquash/avif/codec/enc/avif_enc.wasm"));
  await init({ wasmBinary });

  const original = await sharp({ create: { width: 800, height: 1600, channels: 3, background: "red" } }).jpeg().toBuffer();
  const { data, info } = await sharp(original).resize(320, 640).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const preview = await encodeAvifPreview({ data: new Uint8ClampedArray(data), width: info.width, height: info.height, colorSpace: "srgb" });
  const store = new MemoryPicImpactStore();
  const storage = memoryUploadStorage();
  const { processing } = createUploadProcessing(store, async () => ({ storage, maxUploadBytes: 100_000, storageFolder: "",
    managed: { storage, location: "avif", storageFolder: "" } }));
  const app = createApp({ store, processing });
  const id = await testPhotoUpload(app, store, "s3", new File([new Uint8Array(original)], "portrait.jpg", { type: "image/jpeg" }), preview);
  const [photo] = await processing.presentation([id], false);
  expect(photo.preview_url).not.toBe(photo.url);
  const stored = await app.request(photo.preview_url!);
  expect(stored.headers.get("content-type")).toBe("image/avif");
  expect(await sharp(Buffer.from(await stored.arrayBuffer())).metadata()).toMatchObject({
    mediaType: "image/avif", width: 320, height: 640,
  });
});

import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { compressPreviewImage, createUploadThumbnail } from "../src/photo-client";

describe("compressPreviewImage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([true, false])("only returns a persisted preview when Canvas can encode AVIF (%s)", async (supportsAvif) => {
    const bitmap = { width: 1600, height: 800, close: vi.fn() };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: vi.fn() }),
      toBlob: (callback: BlobCallback, type: string) => callback(new Blob(["preview"], {
        type: supportsAvif && type === "image/avif" ? "image/avif" : "image/png",
      })),
    };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", { createElement: () => canvas });

    const preview = await compressPreviewImage(new Blob(["original"]));

    expect(preview?.type ?? null).toBe(supportsAvif ? "image/avif" : null);
    expect([canvas.width, canvas.height]).toEqual([640, 320]);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});

describe("createUploadThumbnail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates a bounded WebP thumbnail from a landscape source", async () => {
    let drawnDimensions: number[] = [];
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: (_bitmap: unknown, _x: number, _y: number, width: number, height: number) => {
          drawnDimensions = [width, height];
        },
      }),
      toBlob: (callback: BlobCallback) => callback(new Blob(["thumbnail"], { type: "image/webp" })),
    };
    const bitmap = { width: 4000, height: 3000, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", { createElement: () => canvas });

    const thumbnail = await createUploadThumbnail(new Blob(["original"]));

    expect(thumbnail.type).toBe("image/webp");
    expect([canvas.width, canvas.height]).toEqual([128, 96]);
    expect(drawnDimensions).toEqual([128, 96]);
    expect(bitmap.close).toHaveBeenCalledOnce();
  });

  it("closes the decoded bitmap if canvas encoding fails", async () => {
    const bitmap = { width: 640, height: 480, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => null,
      }),
    });

    await expect(createUploadThumbnail(new Blob(["original"]))).rejects.toThrow("Canvas 不可用");
    expect(bitmap.close).toHaveBeenCalledOnce();
  });
});

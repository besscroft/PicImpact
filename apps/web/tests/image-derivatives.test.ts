import { describe, expect, it } from "vite-plus/test";
import { thumbHashToApproximateAspectRatio } from "thumbhash";
import sharp from "sharp";

describe("image derivatives", () => {
  it("orients the original before sizing the thumbnail and ThumbHash", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 1600, height: 800, channels: 3, background: "red" } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const original = Buffer.from(input);
    const result = await generateDerivatives(input, "sample.jpg", ["thumbnail", "thumbhash", "metadata"]);
    expect(await sharp(result.thumbnail!.data).metadata()).toMatchObject({ format: "heif", compression: "av1", width: 320, height: 640 });
    expect(result.metadata).toMatchObject({ width: 800, height: 1600 });
    expect(thumbHashToApproximateAspectRatio(Buffer.from(result.thumbhash!, "base64"))).toBeLessThan(1);
    expect(input).toEqual(original);
  });

  it("does not enlarge small images or calculate a resource that was not requested", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 20, height: 15, channels: 4, background: "#ff000080" } }).png().toBuffer();
    const result = await generateDerivatives(input, "sample.png", ["thumbnail"]);
    expect(result.thumbnail).toMatchObject({ width: 20, height: 15 });
    expect(await sharp(result.thumbnail!.data).metadata()).toMatchObject({ hasAlpha: true });
    expect(result.thumbhash).toBeUndefined();
    expect(result.metadata).toBeUndefined();
  });

  it("caps the longest thumbnail edge instead of only limiting width", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 500, height: 4000, channels: 3, background: "red" } }).jpeg().toBuffer();
    const result = await generateDerivatives(input, "tall.jpg", ["thumbnail"]);

    expect(result.thumbnail).toMatchObject({ width: 80, height: 640 });
    expect(await sharp(result.thumbnail!.data).metadata()).toMatchObject({ width: 80, height: 640 });
  });

  it("limits the oriented gallery image by width, preserving its proportions", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: "red" } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const result = await generateDerivatives(input, "portrait.jpg", ["gallery", "thumbnail"]);

    expect(result.failures).toEqual([]);
    expect(result.gallery).toMatchObject({ width: 1536, height: 2048 });
    expect(await sharp(result.gallery!.data).metadata()).toMatchObject({ format: "heif", compression: "av1", width: 1536, height: 2048 });
    expect(result.thumbnail).toMatchObject({ width: 480, height: 640 });
  });

  it("does not upscale a small gallery image or generate an unrequested thumbnail", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 100, height: 200, channels: 3, background: "red" } }).jpeg().toBuffer();
    const result = await generateDerivatives(input, "small.jpg", ["gallery"]);

    expect(result.gallery).toMatchObject({ width: 100, height: 200 });
    expect(result.thumbnail).toBeUndefined();
  });
});

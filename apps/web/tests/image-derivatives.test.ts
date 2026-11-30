import { describe, expect, it } from "vite-plus/test";
import { thumbHashToApproximateAspectRatio } from "thumbhash";
import sharp from "sharp";

describe("image derivatives", () => {
  it("orients the original before sizing the thumbnail and ThumbHash", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 600, height: 300, channels: 3, background: "red" } })
      .jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const original = Buffer.from(input);
    const result = await generateDerivatives(input, "sample.jpg", ["thumbnail", "thumbhash", "metadata"]);
    expect(await sharp(result.thumbnail!.data).metadata()).toMatchObject({ format: "webp", width: 160, height: 320 });
    expect(result.metadata).toMatchObject({ width: 300, height: 600 });
    expect(thumbHashToApproximateAspectRatio(Buffer.from(result.thumbhash!, "base64"))).toBeLessThan(1);
    expect(input).toEqual(original);
  });

  it("does not enlarge small images or calculate a resource that was not requested", async () => {
    const { generateDerivatives } = await import("../src/server/processing/derive");
    const input = await sharp({ create: { width: 20, height: 15, channels: 4, background: "#ff000080" } }).png().toBuffer();
    const result = await generateDerivatives(input, "sample.png", ["thumbnail"]);
    expect(result.thumbnail).toMatchObject({ width: 20, height: 15 });
    expect(result.thumbhash).toBeUndefined();
    expect(result.metadata).toBeUndefined();
  });
});

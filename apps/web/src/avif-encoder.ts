import encode from "@jsquash/avif/encode.js";

import { AVIF_PREVIEW } from "./avif-preview";

export async function encodeAvifPreview(pixels: ImageData) {
  const data = await encode(pixels, { quality: AVIF_PREVIEW.quality, speed: 8 });
  return new Blob([data], { type: AVIF_PREVIEW.mime });
}

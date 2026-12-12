import sharp from "sharp";
import { rgbaToThumbHash } from "thumbhash";

import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW } from "../../avif-preview";
import { readImageExif } from "../../photo-client";
import { imageInput, type Metadata } from "./metadata";
import type { ImageDerivativeKind, ResourceKind } from "./model";

export type Derivatives = Partial<Record<ImageDerivativeKind, { data: Buffer; width: number; height: number }>> & {
  metadata?: Metadata;
  thumbhash?: string;
  failures: ResourceKind[];
};

export async function generateDerivatives(
  input: Buffer,
  filename: string,
  resources: ResourceKind[],
  { maxPixels = 150_000_000 } = {},
): Promise<Derivatives> {
  const result: Derivatives = { failures: [] };
  const source = imageInput(input, filename);
  const image = source ? sharp(source, { limitInputPixels: maxPixels }).autoOrient() : null;

  for (const kind of resources) {
    try {
      if (kind === "metadata") {
        const info = await image?.metadata().catch(() => null);
        const tags = await readImageExif(input).catch(() => null);
        if (!info && !tags) throw new Error("Cannot read image metadata");
        result.metadata = {
          exif: tags?.exif ?? null,
          gpsLat: tags?.gpsLat ?? "",
          gpsLon: tags?.gpsLon ?? "",
          width: info?.autoOrient.width ?? null,
          height: info?.autoOrient.height ?? null,
        };
        continue;
      }
      if (!image) throw new Error("No supported embedded JPEG preview");
      if (kind === "thumbhash") {
        const { data, info } = await image.clone().resize({ width: 100, height: 100, fit: "inside", withoutEnlargement: true })
          .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        result.thumbhash = Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString("base64");
      } else {
        const { maxEdge, quality, effort, chromaSubsampling } = AVIF_PREVIEW;
        const { data, info } = await image.clone().resize({
          width: kind === "gallery" ? AVIF_GALLERY_MAX_WIDTH : maxEdge,
          height: kind === "gallery" ? undefined : maxEdge,
          fit: "inside",
          withoutEnlargement: true,
        })
          .avif({ quality, effort, chromaSubsampling }).toBuffer({ resolveWithObject: true });
        result[kind] = { data, width: info.width, height: info.height };
      }
    } catch {
      result.failures.push(kind);
    }
  }
  return result;
}

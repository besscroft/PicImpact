import ExifReader from "exifreader";
import sharp from "sharp";
import { rgbaToThumbHash } from "thumbhash";

import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW } from "../../avif-preview";
import { readImageExif } from "../../photo-client";
import type { ImageDerivativeKind, ResourceKind } from "./model";

type Metadata = Omit<Awaited<ReturnType<typeof readImageExif>>, "exif"> & {
  exif: Awaited<ReturnType<typeof readImageExif>>["exif"] | null;
  width: number;
  height: number;
};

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
  const raw = /\.(?:raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(filename);
  const source = raw ? embeddedPreview(input) : input;
  const image = source ? sharp(source, { limitInputPixels: maxPixels }).autoOrient() : null;

  for (const kind of resources) {
    try {
      if (!image) throw new Error("No supported embedded JPEG preview");
      if (kind === "metadata") {
        const info = await image.metadata();
        const tags = await readImageExif(input).catch(() => null);
        result.metadata = {
          exif: tags?.exif ?? null,
          gpsLat: tags?.gpsLat ?? "",
          gpsLon: tags?.gpsLon ?? "",
          width: info.autoOrient.width,
          height: info.autoOrient.height,
        };
      } else if (kind === "thumbhash") {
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

function embeddedPreview(input: Buffer): Buffer | null {
  if (input.subarray(0, 16).toString() === "FUJIFILMCCD-RAW " && input.length >= 92) {
    const offset = input.readUInt32BE(84);
    const length = input.readUInt32BE(88);
    if (length > 2 && offset + length <= input.length && input.readUInt16BE(offset) === 0xffd8) {
      return input.subarray(offset, offset + length);
    }
  }
  try {
    const tags = ExifReader.load(input, { expanded: true });
    const thumbnail = tags.Thumbnail?.base64;
    return thumbnail ? Buffer.from(thumbnail, "base64") : null;
  } catch {
    return null;
  }
}

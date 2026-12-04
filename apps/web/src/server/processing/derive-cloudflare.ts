import ExifReader from "exifreader";
import { PNG } from "pngjs";
import { rgbaToThumbHash } from "thumbhash";

import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW, hasAvifBrand } from "../../avif-preview";
import { readImageExif } from "../../photo-client";
import type { Derivatives } from "./derive";
import { imageInput } from "./metadata";
import type { ResourceKind } from "./model";

function byteStream(bytes: Uint8Array) {
  return new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
}

function dimensions(input: Buffer) {
  const tags = ExifReader.load(input, { expanded: true });
  const width = tags.file?.["Image Width"]?.value ?? tags.pngFile?.["Image Width"]?.value ??
    tags.riff?.ImageWidth?.value ?? tags.gif?.["Image Width"]?.value ?? tags.exif?.PixelXDimension?.value ?? tags.exif?.ImageWidth?.value;
  const height = tags.file?.["Image Height"]?.value ?? tags.pngFile?.["Image Height"]?.value ??
    tags.riff?.ImageHeight?.value ?? tags.gif?.["Image Height"]?.value ?? tags.exif?.PixelYDimension?.value ?? tags.exif?.ImageLength?.value;
  if (typeof width !== "number" || width <= 0 || typeof height !== "number" || height <= 0) return null;
  const orientation = tags.exif?.Orientation?.value ?? 1;
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

export async function deriveInCloudflare(
  images: Pick<ImagesBinding, "input" | "info"> | undefined,
  input: Buffer,
  filename: string,
  resources: ResourceKind[],
): Promise<Derivatives> {
  const result: Derivatives = { failures: [] };
  const source = resources.some((kind) => kind !== "metadata") ? imageInput(input, filename) : null;

  for (const kind of resources) {
    try {
      if (kind === "metadata") {
        const tags = await readImageExif(input);
        const size = dimensions(input);
        result.metadata = { ...tags, width: size?.width ?? null, height: size?.height ?? null };
        continue;
      }
      if (!images || !source || source.byteLength > 20_000_000) throw new Error("Cloudflare Images input is unavailable or too large");
      const transformer = images.input(byteStream(source));
      if (kind === "thumbhash") {
        const output = await transformer.transform({ width: 100, height: 100, fit: "scale-down" }).output({ format: "image/png", anim: false });
        const { width, height, data } = PNG.sync.read(Buffer.from(await output.response().arrayBuffer()));
        result.thumbhash = Buffer.from(rgbaToThumbHash(width, height, data)).toString("base64");
        continue;
      }
      const size = kind === "thumbnail" ? { width: AVIF_PREVIEW.maxEdge, height: AVIF_PREVIEW.maxEdge } : { width: AVIF_GALLERY_MAX_WIDTH };
      const output = await transformer.transform({ ...size, fit: "scale-down" }).output({ format: "image/avif", quality: AVIF_PREVIEW.quality, anim: false });
      const data = await output.response().arrayBuffer();
      if (!hasAvifBrand(data)) throw new Error("Cloudflare Images did not return AVIF");
      const buffer = Buffer.from(data);
      const info = await images.info(byteStream(buffer));
      if (!("width" in info) || info.width <= 0 || info.height <= 0) throw new Error("Cloudflare Images returned no dimensions");
      result[kind] = { data: buffer, width: info.width, height: info.height };
    } catch {
      result.failures.push(kind);
    }
  }
  return result;
}

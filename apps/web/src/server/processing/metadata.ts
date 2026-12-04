import ExifReader from "exifreader";
import type { readImageExif } from "../../photo-client";

export type Metadata = Omit<Awaited<ReturnType<typeof readImageExif>>, "exif"> & {
  exif: Awaited<ReturnType<typeof readImageExif>>["exif"] | null;
  width: number | null;
  height: number | null;
};

export function imageInput(input: Buffer, filename: string) {
  if (!/\.(?:raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(filename)) return input;
  if (input.subarray(0, 16).toString() === "FUJIFILMCCD-RAW " && input.length >= 92) {
    const offset = input.readUInt32BE(84);
    const length = input.readUInt32BE(88);
    if (length > 2 && offset + length <= input.length && input.readUInt16BE(offset) === 0xffd8) {
      return input.subarray(offset, offset + length);
    }
  }
  try {
    const thumbnail = ExifReader.load(input, { expanded: true }).Thumbnail?.base64;
    return thumbnail ? Buffer.from(thumbnail, "base64") : null;
  } catch {
    return null;
  }
}

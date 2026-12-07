import ExifReader from "exifreader";
import { rgbaToThumbHash } from "thumbhash";
import { AVIF_GALLERY_MAX_WIDTH, AVIF_PREVIEW } from "./avif-preview";

export type ExifInfo = {
  make: string;
  model: string;
  bits: string;
  dateTime: string;
  exposure_time: string;
  f_number: string;
  exposure_program: string;
  iso_speed_rating: string;
  focal_length: string;
  lens_specification: string;
  lens_model: string;
  exposure_mode: string;
  cfa_pattern: string;
  color_space: string;
  white_balance: string;
};

function emptyExif(): ExifInfo {  return {
    make: "",
    model: "",
    bits: "",
    dateTime: "",
    exposure_time: "",
    f_number: "",
    exposure_program: "",
    iso_speed_rating: "",
    focal_length: "",
    lens_specification: "",
    lens_model: "",
    exposure_mode: "",
    cfa_pattern: "",
    color_space: "",
    white_balance: "",
  };
}

/**
 * exifreader 的 description 不保证是 string（如 ISOSpeedRatings 会返回 number），
 * 统一归一化，避免非 string 字段流入下游（ExifInfo 声明全为 string）。
 */
function exifDesc(tag: unknown): string {
  const value = (tag as { description?: unknown } | undefined)?.description;
  return value === undefined || value === null ? "" : String(value);
}

/**
 * 解析图片 EXIF 信息（与 v3 的 exif 字段结构保持一致，便于备份互通）。
 */
export async function readImageExif(file: ArrayBuffer | Buffer) {
  const tags = await ExifReader.load(file);
  const exif = emptyExif();
  exif.make = exifDesc(tags?.Make);
  exif.model = exifDesc(tags?.Model);
  exif.bits = exifDesc(tags?.["Bits Per Sample"]);
  exif.dateTime = exifDesc(tags?.DateTimeOriginal) || exifDesc(tags?.DateTime);
  exif.exposure_time = exifDesc(tags?.ExposureTime);
  exif.f_number = exifDesc(tags?.FNumber);
  exif.exposure_program = exifDesc(tags?.ExposureProgram);
  exif.iso_speed_rating = exifDesc(tags?.ISOSpeedRatings);
  exif.focal_length = exifDesc(tags?.FocalLength);
  exif.lens_specification = exifDesc(tags?.LensSpecification);
  exif.lens_model = exifDesc(tags?.LensModel);
  exif.exposure_mode = exifDesc(tags?.ExposureMode);
  exif.cfa_pattern = exifDesc(tags?.CFAPattern);
  exif.color_space = exifDesc(tags?.ColorSpace);
  exif.white_balance = exifDesc(tags?.WhiteBalance);

  // 非 expanded 模式下 exifreader 的 GPS 经纬度不带半球符号（S/W 为负），
  // 符号只存在于 GPSLatitudeRef / GPSLongitudeRef 原始值里，需自行应用
  const gpsLat = signedGps(exifDesc(tags?.GPSLatitude), tags?.GPSLatitudeRef);
  const gpsLon = signedGps(exifDesc(tags?.GPSLongitude), tags?.GPSLongitudeRef);
  return { exif, gpsLat, gpsLon };
}

/**
 * 按 GPS 半球标记（N/S/E/W）应用符号；无标记时默认为正（北纬/东经）。
 */
function signedGps(value: string, ref: unknown): string {
  if (!value || value === "NaN" || value === "Infinity") return "";
  const raw = (ref as { value?: unknown } | undefined)?.value;
  const hemisphere =
    typeof raw === "string"
      ? raw.trim().charAt(0)
      : Array.isArray(raw)
        ? String(raw[0]).trim().charAt(0)
        : "";
  return hemisphere === "S" || hemisphere === "W" ? `-${value}` : value;
}

function drawPreview(bitmap: ImageBitmap, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1, maxWidth / bitmap.width, maxHeight / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 不可用");
  context.drawImage(bitmap, 0, 0, width, height);
  return { canvas, context, width, height };
}

function encodeThumbHash(bitmap: ImageBitmap) {
  const { canvas, context, width, height } = drawPreview(bitmap, 100, 100);
  const { data } = context.getImageData(0, 0, width, height);
  canvas.width = 0;
  const hash = rgbaToThumbHash(width, height, new Uint8ClampedArray(data));
  let binary = "";
  for (const byte of hash) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

async function compressPreviewImage(bitmap: ImageBitmap, maxWidth: number, maxHeight: number) {
  const { canvas, context, width, height } = drawPreview(bitmap, maxWidth, maxHeight);
  try {
    let blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, AVIF_PREVIEW.mime, AVIF_PREVIEW.quality / 100),
    );
    if (blob?.type !== AVIF_PREVIEW.mime || !blob.size) {
      const { encodeAvifPreview } = await import("./avif-encoder");
      blob = await encodeAvifPreview(context.getImageData(0, 0, width, height));
    }
    if (!blob.size) throw new Error("无法生成预览图");
    return { blob, mime: AVIF_PREVIEW.mime, size: blob.size, width, height };
  } finally {
    canvas.width = 0;
  }
}

export async function prepareImageUpload(file: File) {
  const bytes = await file.arrayBuffer();
  const source = isHeicFile(file) ? await convertHeicToJpeg(file) : embeddedRawPreview(bytes, file.name) ?? file;
  const bitmap = await createImageBitmap(source).catch(() => { throw new Error("此设备无法解码图片或生成预览"); });
  try {
    const metadata = await readImageExif(bytes).catch(() => null);
    const thumbnail = await compressPreviewImage(bitmap, AVIF_PREVIEW.maxEdge, AVIF_PREVIEW.maxEdge);
    const gallery = await compressPreviewImage(bitmap, AVIF_GALLERY_MAX_WIDTH, 8192);
    return { thumbnail, gallery, width: bitmap.width, height: bitmap.height, exif: metadata?.exif ?? null,
      gpsLat: metadata?.gpsLat ?? "", gpsLon: metadata?.gpsLon ?? "", blurhash: encodeThumbHash(bitmap) };
  } finally {
    bitmap.close();
  }
}

function embeddedRawPreview(bytes: ArrayBuffer, name: string) {
  if (!/\.(?:raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(name)) return null;
  if (bytes.byteLength >= 92 && new TextDecoder().decode(new Uint8Array(bytes, 0, 16)) === "FUJIFILMCCD-RAW ") {
    const view = new DataView(bytes);
    const offset = view.getUint32(84);
    const length = view.getUint32(88);
    if (length > 2 && offset + length <= bytes.byteLength && view.getUint16(offset) === 0xffd8) {
      return new Blob([new Uint8Array(bytes, offset, length)], { type: "image/jpeg" });
    }
  }
  try {
    const thumbnail = ExifReader.load(bytes, { expanded: true }).Thumbnail?.base64;
    return thumbnail ? new Blob([Uint8Array.from(atob(thumbnail), (character) => character.charCodeAt(0))], { type: "image/jpeg" }) : null;
  } catch {
    return null;
  }
}

export async function createUploadThumbnail(file: Blob) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 128 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 不可用");
    context.drawImage(bitmap, 0, 0, width, height);
    const thumbnail = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.8),
    );
    if (!thumbnail) throw new Error("缩略图生成失败");
    return thumbnail;
  } finally {
    bitmap.close();
  }
}

/**
 * 同步判断是否 HEIC/HEIF 文件。部分浏览器对 HEIC 的 MIME 为空，扩展名兜底。
 */
export function isHeicFile(file: File) {
  const type = file.type.toLowerCase();
  if (type === "image/heic" || type === "image/heif") return true;
  const name = file.name.toLowerCase();
  return name.endsWith(".heic") || name.endsWith(".heif");
}

/**
 * HEIC 转 JPG（iPhone 直出等浏览器无法解码的格式）。转换后的文件作为上传对象，
 * 使前台 <img> 可正常显示；转换本身失败时抛错，由调用方降级原样上传。
 */
export async function convertHeicToJpeg(file: File): Promise<File> {
  const { heicTo } = await import("heic-to");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.9 });
  const stem = file.name.replace(/\.[^.]+$/, "");
  return new File([blob], `${stem}.jpg`, { type: "image/jpeg" });
}

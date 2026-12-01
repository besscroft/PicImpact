import ExifReader from "exifreader";
import { rgbaToThumbHash } from "thumbhash";
import { AVIF_PREVIEW } from "./avif-preview";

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

/**
 * 通过 Image 加载获取宽高。
 */
export function readImageSize(file: Blob) {
  return new Promise<{ width: number; height: number }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => reject(new Error("无法解析图片尺寸"));
      img.src = event.target?.result as string;
    };
    reader.onerror = () => reject(new Error("无法读取文件"));
    reader.readAsDataURL(file);
  });
}

async function loadToCanvas(file: Blob, maxSize: number) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Canvas 不可用");
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { canvas, context, width, height };
}

/**
 * 生成缩略图 hash（thumbhash，与 v3 的 encodeBrowserThumbHash 行为一致）。
 */
export async function encodeThumbHash(file: Blob) {
  const { context, width, height } = await loadToCanvas(file, 100);
  const { data } = context.getImageData(0, 0, width, height);
  const hash = rgbaToThumbHash(width, height, new Uint8ClampedArray(data));
  let binary = "";
  for (const byte of hash) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

export async function compressPreviewImage(file: Blob) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, AVIF_PREVIEW.maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("Canvas 不可用");
  }
  try {
    context.drawImage(bitmap, 0, 0, width, height);
  } finally {
    bitmap.close();
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, AVIF_PREVIEW.mime, AVIF_PREVIEW.quality / 100),
  );
  if (blob?.type === AVIF_PREVIEW.mime && blob.size > 0) return blob;
  const { encodeAvifPreview } = await import("./avif-encoder");
  return encodeAvifPreview(context.getImageData(0, 0, width, height));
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

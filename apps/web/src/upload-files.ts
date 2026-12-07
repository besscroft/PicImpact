import { readMotionPhoto, readPairedImageType, readPairedVideoType } from "./motion-photo";

export type UploadSource = { kind: "image" | "video"; file: File } | { kind: "livephoto"; file: File; videoFile: File };
type UploadIssue = { file: File; kind: "zip" | "motion" | "unsupported" };
type Pair = Extract<UploadSource, { kind: "livephoto" }>;

const IMAGE = /\.(jpe?g|png|webp|avif|heic|heif|tiff?|gif|raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i;
const VIDEO = /\.(mp4|mov|webm|m4v)$/i;
const ZIP = /^application\/(x-zip-compressed|zip)$/i;
const MAX_PART_BYTES = 200 * 1024 * 1024;

const fileStem = (file: File) => file.name.replace(/\.[^.]+$/, "").toLowerCase();
const mediaKind = (file: File) => file.type.startsWith("image/") || IMAGE.test(file.name) ? "image"
  : file.type.startsWith("video/") || VIDEO.test(file.name) ? "video" : undefined;

function withMime(file: File, type: string) {
  const extension = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase();
  const compatible = type === "image/jpeg" ? ["jpg", "jpeg"] : type === "image/tiff" ? ["tif", "tiff"]
    : type === "image/heic" || type === "image/heif" ? ["heic", "heif"] : type === "video/quicktime" ? ["mov"]
    : type === "video/mp4" ? ["mp4", "m4v"] : [type.split("/")[1]];
  if (!extension || !compatible.includes(extension)) return;
  return file.type === type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
}

async function readZipPair(file: File, maxBytes: number): Promise<Pair> {
  if (file.size > maxBytes * 2 + 1024 * 1024) throw new Error("Archive too large");
  const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
  const reader = new ZipReader(new BlobReader(file), { strictness: "strict", checkCrc32: true, checkOverlappingEntry: true, useWebWorkers: false });
  try {
    const resources: File[] = [];
    let entryCount = 0;
    let totalSize = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++entryCount > 64) throw new Error("Too many archive entries");
      const path = entry.filename.split(/[\\/]/);
      const name = path.at(-1) ?? "";
      if (entry.directory || path.includes("__MACOSX") || name.startsWith("._") || name === ".DS_Store" || name === "Thumbs.db") continue;
      if (resources.length === 2 || !name || !IMAGE.test(name) && !VIDEO.test(name) || entry.encrypted) throw new Error("Unexpected archive entry");
      const maxEntryBytes = IMAGE.test(name) && !resources.length ? maxBytes * 2 : maxBytes;
      const size = entry.uncompressedSize;
      totalSize += size;
      if (!Number.isSafeInteger(size) || size <= 0 || size > maxEntryBytes || totalSize > maxBytes * 2) throw new Error("Archive entry too large");
      let written = 0;
      const chunks: BlobPart[] = [];
      await entry.getData(new WritableStream<Uint8Array>({
        write(chunk) {
          written += chunk.byteLength;
          if (written > size) throw new Error("Archive entry exceeds declared size");
          chunks.push(new Blob([Uint8Array.from(chunk)]));
        },
      }));
      if (written !== size) throw new Error("Archive entry size mismatch");
      resources.push(new File(chunks, name, { lastModified: entry.lastModDate.getTime() }));
    }
    const photo = resources.find((resource) => IMAGE.test(resource.name));
    const video = resources.find((resource) => VIDEO.test(resource.name));
    if (photo && video && photo.size <= maxBytes) {
      const [photoType, videoType] = await Promise.all([readPairedImageType(photo), readPairedVideoType(video)]);
      const still = photoType && withMime(photo, photoType);
      const clip = videoType && withMime(video, videoType);
      if (still && clip) return { kind: "livephoto", file: still, videoFile: clip };
    } else if (photo && resources.length === 1) {
      const result = await readMotionPhoto(photo);
      if (result.kind === "paired" && result.photo.size <= maxBytes && result.video.size <= maxBytes) {
        return { kind: "livephoto", file: result.photo, videoFile: result.video };
      }
    }
    throw new Error("ZIP must contain one complete motion photo");
  } finally {
    await reader.close();
  }
}

export async function prepareUploadFiles(files: readonly File[], maxBytes = MAX_PART_BYTES) {
  const sources = [...new Set(files)];
  const groups = new Map<string, File[]>();
  for (const file of sources) {
    const stem = fileStem(file);
    const group = groups.get(stem);
    if (group) group.push(file);
    else groups.set(stem, [file]);
  }
  const used = new Set<File>();
  const items: UploadSource[] = [];
  const issues: UploadIssue[] = [];
  for (const file of sources) {
    if (used.has(file)) continue;
    if (/\.zip$/i.test(file.name) || ZIP.test(file.type)) {
      try { items.push(await readZipPair(file, maxBytes)); }
      catch { issues.push({ file, kind: "zip" }); }
      continue;
    }
    const kind = mediaKind(file);
    if (!kind) {
      issues.push({ file, kind: "unsupported" });
      continue;
    }
    const group = groups.get(fileStem(file));
    const mate = group?.length === 2 ? group.find((other) => other !== file && mediaKind(other) === (kind === "image" ? "video" : "image") && !used.has(other)) : undefined;
    if (mate) {
      const still = kind === "image" ? file : mate;
      const clip = kind === "video" ? file : mate;
      const [photoType, videoType] = await Promise.all([readPairedImageType(still), readPairedVideoType(clip)]);
      const photo = photoType && withMime(still, photoType);
      const video = videoType && withMime(clip, videoType);
      if (photo && video) {
        const embedded = await readMotionPhoto(still);
        if (embedded.kind !== "paired") {
          items.push({ kind: "livephoto", file: photo, videoFile: video });
          used.add(mate);
          continue;
        }
      }
    }
    if (kind === "image") {
      const embedded = await readMotionPhoto(file);
      if (embedded.kind === "paired") {
        items.push({ kind: "livephoto", file: embedded.photo, videoFile: embedded.video });
        used.add(file);
        continue;
      }
      if (embedded.kind === "invalid") {
        issues.push({ file, kind: "motion" });
        continue;
      }
    }
    items.push({ kind, file });
    used.add(file);
  }
  return { items, issues };
}

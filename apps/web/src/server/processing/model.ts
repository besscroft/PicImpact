export const IMAGE_DERIVATIVE_KINDS = ["thumbnail", "gallery"] as const;
export type ImageDerivativeKind = (typeof IMAGE_DERIVATIVE_KINDS)[number];
export const RESOURCE_KINDS = [...IMAGE_DERIVATIVE_KINDS, "thumbhash", "metadata"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export type ProcessingStatus = "pending" | "processing" | "completed" | "partial" | "failed" | "paused";
export const MANAGED_FOLDER = "picimpact-media-v1";
export const PROCESSING_VERSIONS = { pipeline: 1, thumbnail: 4, gallery: 1, thumbhash: 1, metadata: 1 } as const;

export function classifyUpload(filename: string, mime: string) {
  if (/^video\/(mp4|quicktime|webm|x-m4v)$/.test(mime) ||
      (mime === "application/octet-stream" && /\.(mov|mp4|webm|m4v)$/i.test(filename))) return "video";
  if (/^image\/(jpeg|png|webp|avif|heic|heif|tiff|gif|x-[a-z0-9-]+)$/.test(mime) ||
      (mime === "application/octet-stream" && /\.(jpe?g|png|webp|avif|heic|heif|tiff?|gif|raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(filename))) return "image";
  return null;
}

export function isManagedKey(key: string) {
  return key.split("/").includes(MANAGED_FOLDER);
}

export function mediaUrl(id: string, kind: "original" | "video" | ImageDerivativeKind, version?: string) {
  return `/api/media/${encodeURIComponent(id)}/${kind}${version ? `/${encodeURIComponent(version)}` : ""}`;
}

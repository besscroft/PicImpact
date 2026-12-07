export const IMAGE_DERIVATIVE_KINDS = ["thumbnail", "gallery"] as const;
export type ImageDerivativeKind = (typeof IMAGE_DERIVATIVE_KINDS)[number];
export type UploadPreview = { mime: "image/avif" | "image/jpeg"; size: number; width: number; height: number };
export type UploadPreviews = Record<ImageDerivativeKind, UploadPreview>;
export type UploadPart = "original" | "video" | ImageDerivativeKind;

export function uploadPreviewType(key: string) {
  return key.endsWith(".jpg") ? "image/jpeg" : "image/avif";
}

export function uploadPreviewKey(originalKey: string, kind: ImageDerivativeKind, mime: UploadPreview["mime"]) {
  return `${originalKey.slice(0, originalKey.lastIndexOf("/") + 1)}${kind}.${mime === "image/jpeg" ? "jpg" : "avif"}`;
}
export const RESOURCE_KINDS = [...IMAGE_DERIVATIVE_KINDS, "thumbhash", "metadata"] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];
export const PROCESSING_STATUSES = ["pending", "processing", "completed", "partial", "failed", "paused", "cancelled"] as const;
export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];
export const CANCELLABLE_STATUSES: readonly ProcessingStatus[] = ["pending", "processing", "partial", "paused"];
export const TASK_KINDS = ["exif", "compression"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export type TaskScope = "all" | "selection";
export type TaskItemSnapshot = { remainingResources: ResourceKind[] | null; attempts: number | null; error: string | null };
export const TASK_RESOURCES = {
  exif: ["metadata"],
  compression: IMAGE_DERIVATIVE_KINDS,
} as const satisfies Record<TaskKind, readonly ResourceKind[]>;

export type PhotoTask = {
  imageId: string;
  title: string | null;
  filename: string;
  status: ProcessingStatus;
  requestedResources: ResourceKind[];
  remainingResources: ResourceKind[];
  runId: string | null;
  batchId: string | null;
  attempts: number;
  updatedAt: string;
  error: string | null;
};
export type PhotoTaskBatch = {
  id: string;
  kind: TaskKind;
  scope: TaskScope;
  createdAt: string;
  cancelledAt: string | null;
  total: number;
  waiting: number;
  queued: number;
  processing: number;
  completed: number;
  failed: number;
  skipped: number;
  cancelled: number;
};
export type PhotoTaskItem = {
  imageId: string;
  title: string | null;
  filename: string | null;
  status: ProcessingStatus | "waiting" | "skipped";
  requestedResources: readonly ResourceKind[];
  remainingResources: ResourceKind[] | null;
  attempts: number | null;
  error: string | null;
  runId: string | null;
  retryable: boolean;
};
export type PhotoTaskBatchDetail = { batch: PhotoTaskBatch; items: PhotoTaskItem[]; hasNext: boolean };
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

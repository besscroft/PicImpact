import { createEffect } from "solid-js";
import type { Photo } from "./types";

export function photoPreviewSource(photo: Pick<Photo, "media_managed" | "preview_url" | "url">) {
  return photo.preview_url ?? (photo.media_managed ? null : photo.url);
}

export function photoDetailSource(photo: Pick<Photo, "media_managed" | "preview_url" | "url">) {
  return photo.url ?? photoPreviewSource(photo);
}

export function originalImageFallback(src: string | null | undefined, original: string | null | undefined) {
  return src && original && src !== original ? original : null;
}

export function photoProcessingLabel(status: Photo["processing_status"]) {
  if (status === "pending") return "等待缩略图";
  if (status === "processing") return "生成缩略图";
  if (status === "partial") return "部分资源就绪";
  if (status === "failed") return "处理失败";
  if (status === "paused") return "处理已暂停";
  if (status === "cancelled") return "处理已取消";
  return "";
}

export type ProcessingPatch = Pick<Photo, "id" | "preview_url" | "preview_width" | "gallery_url" | "gallery_width" | "url" | "video_url" | "media_managed" | "blurhash" | "processing_status" | "width" | "height" | "exif" | "lat" | "lon">;

export function isProcessingActive(status: Photo["processing_status"]) {
  return status === "pending" || status === "processing" || status === "partial";
}

export function mergeProcessing<T extends Photo>(photo: T, patches: Map<string, ProcessingPatch>): T {
  const patch = patches.get(photo.id);
  return patch ? { ...photo, ...patch } : photo;
}

export async function fetchProcessing(ids: string[], publicOnly = false, signal?: AbortSignal) {
  if (!ids.length) return [] as ProcessingPatch[];
  const query = ids.slice(0, 100).map((id) => `id=${encodeURIComponent(id)}`).join("&");
  const response = await fetch(`${publicOnly ? "/api/public/processing" : "/api/photos/processing"}?${query}`, { signal });
  if (!response.ok) throw new Error(`processing status ${response.status}`);
  const payload = (await response.json()) as { data?: ProcessingPatch[] };
  return payload.data ?? [];
}

export function startProcessingPolling(
  ids: string[],
  publicOnly: boolean,
  apply: (patches: ProcessingPatch[]) => void,
  intervalMs = 4000,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  let pending = ids;
  let stopped = false;
  const schedule = () => {
    if (!stopped && pending.length && document.visibilityState !== "hidden") timer = setTimeout(run, intervalMs);
  };
  const run = async () => {
    if (stopped || request || !pending.length || document.visibilityState === "hidden") return;
    const current = new AbortController();
    request = current;
    try {
      const patches: ProcessingPatch[] = [];
      for (let offset = 0; offset < pending.length; offset += 100) {
        patches.push(...await fetchProcessing(pending.slice(offset, offset + 100), publicOnly, current.signal));
      }
      if (stopped || current.signal.aborted) return;
      pending = patches.filter((patch) => isProcessingActive(patch.processing_status)).map((patch) => patch.id);
      apply(patches);
    } catch {
    } finally {
      request = undefined;
      schedule();
    }
  };
  const onVisibilityChange = () => {
    if (timer) clearTimeout(timer);
    if (document.visibilityState === "hidden") request?.abort();
    else void run();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  schedule();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    request?.abort();
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

export function useProcessingPolling(
  photos: () => readonly Photo[],
  publicOnly: boolean,
  apply: (patches: Map<string, ProcessingPatch>) => void,
) {
  createEffect(
    () => JSON.stringify(photos().filter((photo) => photo.media_managed && isProcessingActive(photo.processing_status)).map((photo) => photo.id)),
    (key) => {
      const ids = JSON.parse(key) as string[];
      if (!ids.length) return;
      return startProcessingPolling(ids, publicOnly, (patches) => apply(new Map(patches.map((patch) => [patch.id, patch]))));
    },
  );
}

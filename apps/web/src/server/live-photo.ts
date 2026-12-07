import { Zip, ZipPassThrough } from "fflate";
import type { BackupImageRecord } from "./backup/types";
import { deriveKeyFromUrl, downloadObjectKey } from "./processing/service";
import type { ObjectStorage } from "./storage";

export function hasLegacyLivePhoto(image: Pick<BackupImageRecord, "url" | "video_url" | "type">) {
  return image.type === 2 && !!image.url && !!image.video_url && image.url !== image.video_url;
}

export function compatibleLiveVideoKey(image: BackupImageRecord, storage: ObjectStorage, origin: string, storageFolder: string) {
  if (!image.video_url) return null;
  const marker = "picimpact-key-prefix";
  const storageUrl = new URL(storage.url(marker, origin), origin);
  const videoUrl = new URL(image.video_url, origin);
  const path = storageUrl.pathname.slice(0, -marker.length);
  if (storageUrl.pathname.endsWith(marker) && path !== "/" && videoUrl.pathname.startsWith(path)) {
    return deriveKeyFromUrl(videoUrl.pathname.slice(path.length));
  }
  return downloadObjectKey({ url: image.video_url }, storageFolder);
}

export function streamLivePhotoZip(entries: readonly { name: string; body: ReadableStream<Uint8Array> }[]) {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const readers = entries.map((entry) => entry.body.getReader());
  const pending: Uint8Array[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    pending.push(chunk);
  });
  const flush = async () => {
    for (const chunk of pending) await writer.write(chunk);
    pending.length = 0;
  };
  const cancel = () => Promise.allSettled(readers.map((reader) => reader.cancel()));
  void writer.closed.catch(cancel);
  void (async () => {
    try {
      for (const [index, entry] of entries.entries()) {
        const file = new ZipPassThrough(entry.name);
        zip.add(file);
        await flush();
        const reader = readers[index]!;
        for (;;) {
          const chunk = await reader.read();
          file.push(chunk.value ?? new Uint8Array(), chunk.done);
          await flush();
          if (chunk.done) break;
        }
      }
      zip.end();
      await flush();
      await writer.close();
    } catch (error) {
      zip.terminate();
      await writer.abort(error).catch(() => {});
      await cancel();
    } finally {
      for (const reader of readers) reader.releaseLock();
    }
  })();
  return readable;
}


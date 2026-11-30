import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { toast } from "@ui-sdk/solid/toast";

import {
  compressPreviewImage,
  convertHeicToJpeg,
  createUploadThumbnail,
  encodeThumbHash,
  isHeicFile,
  readImageExif,
  readImageSize,
  type ExifInfo,
} from "../photo-client";
import {
  badgeCls,
  badgeDestructive,
  badgeSecondary,
  formatExifDateTime,
  inputCls,
  rowAction,
  selectCls,
  TagInput,
} from "../admin/shared";
import { isStorageProvider, STORAGE_PROVIDERS, type StorageProvider } from "../storage-provider";
import type { Album } from "../types";

type UploadStatus = "pending" | "processing" | "ready" | "uploading" | "done" | "saving" | "error";

const MAX_CONCURRENT_UPLOADS = 3;

type UploadItemKind = "image" | "video" | "livephoto";

type UploadItem = {
  id: string;
  kind: UploadItemKind;
  /** image/livephoto 为图片文件（livephoto 的 file 始终是图），video 为视频文件 */
  file: File;
  /** livephoto 的视频部分 */
  videoFile?: File;
  status: UploadStatus;
  error?: string;
  thumbnailUrl?: string;
  degraded?: boolean;
  progress: number;
  width?: number;
  height?: number;
  exif?: ExifInfo;
  gpsLat?: string;
  gpsLon?: string;
  blurhash?: string;
  uploaded?: { photoId: string; key: string; url: string; previewUrl: string };
  managedUpload?: { id: string };
  /** livephoto 视频部分的上传结果 */
  videoUploaded?: { key: string; url: string };
};

/** 文件主名（去扩展名，小写），LivePhoto 图/视频按同名配对 */
function fileStem(name: string) {
  return name.replace(/\.[^.]+$/, "").toLowerCase();
}

const EXIF_FIELDS: Array<[keyof ExifInfo, string]> = [
  ["dateTime", "拍摄时间"],
  ["lens_model", "镜头"],
  ["focal_length", "焦距"],
  ["f_number", "光圈"],
  ["exposure_time", "快门"],
  ["iso_speed_rating", "ISO"],
  ["exposure_program", "曝光程序"],
  ["exposure_mode", "曝光模式"],
  ["white_balance", "白平衡"],
  ["color_space", "色彩空间"],
  ["bits", "位深"],
];

function exifEntries(exif?: ExifInfo) {
  if (!exif) return [];
  const entries: { label: string; value: string }[] = [];
  const camera = [exif.make, exif.model].filter(Boolean).join(" ");
  if (camera) entries.push({ label: "相机", value: camera });
  for (const [key, label] of EXIF_FIELDS) {
    // String 防御：解析库可能产出非 string 字段，避免在响应式上下文里抛错（Solid 2 会 HALT 整个系统）
    const raw = String(exif[key] ?? "").trim();
    // 拍摄时间从 EXIF 的 2025:03:29 转为阅读习惯的 2025-03-29
    const value = key === "dateTime" ? formatExifDateTime(raw) : raw;
    if (value) entries.push({ label, value });
  }
  return entries;
}

const STATUS_LABEL: Record<UploadStatus, string> = {
  pending: "待处理",
  processing: "解析中",
  ready: "待上传",
  uploading: "上传中",
  done: "已上传",
  saving: "已上传",
  error: "失败",
};

function isBusy(status: UploadStatus) {
  return status === "processing" || status === "ready" || status === "uploading" || status === "saving";
}

function uploadStatusCls(status: UploadStatus) {
  if (status === "error") return badgeDestructive;
  if (status === "done" || status === "saving") return badgeSecondary;
  return `${badgeCls} border border-border text-muted-foreground`;
}

function UploadThumbnailPlaceholder(props: { kind: UploadItemKind }) {
  return (
    <Show when={props.kind === "video"} fallback={<div class="size-full bg-foreground/5" aria-hidden="true" />}>
      <span class="text-xs text-muted-foreground">视频</span>
    </Show>
  );
}

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

// XMLHttpRequest 才能拿到上传进度事件，fetch 不支持
function uploadWithProgress(
  formData: FormData,
  onProgress: (percent: number) => void,
): Promise<{
  ok: boolean;
  status: number;
  body: { message?: string; object?: { key: string; url: string; previewUrl: string } } | null;
}> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/photos/upload");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      } else {
        onProgress(0);
      }
    };
    xhr.onload = () => {
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        body: (xhr.response as { message?: string } | null) ?? null,
      });
    };
    xhr.onerror = () => reject(new Error("网络错误，上传失败"));
    xhr.send(formData);
  });
}

export function UploadView(props: {
  albums: Album[];
  onChanged: () => Promise<void>;
  registerSave?: (api: {
    save: () => Promise<void>;
    ready: () => boolean;
    hint: () => string;
    visible: () => boolean;
  } | null) => void;
}) {
  const [album, setAlbum] = createSignal("");
  const [storage, setStorage] = createSignal<StorageProvider>("r2");
  const [title, setTitle] = createSignal("");
  const [detail, setDetail] = createSignal("");
  const [labels, setLabels] = createSignal<string[]>([]);
  const [items, setItems] = createSignal<UploadItem[]>([]);
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [dragOver, setDragOver] = createSignal(false);
  const [running, setRunning] = createSignal(false);
  const [saving, setSaving] = createSignal(false);
  const [batch, setBatch] = createSignal(false);
  const [thumbnailRoot, setThumbnailRoot] = createSignal<HTMLDivElement>();
  let thumbnailObserver: IntersectionObserver | undefined;
  let thumbnailQueue: UploadItem[] = [];
  const requestedThumbnails = new Map<string, File>();
  let activeThumbnailJobs = 0;
  let thumbnailsDisposed = false;

  const selectedItem = () => {
    const list = items();
    return list.find((entry) => entry.id === selectedId()) ?? list[0];
  };

  const counts = createMemo(() => {
    const result: Record<UploadStatus, number> = { pending: 0, processing: 0, ready: 0, uploading: 0, done: 0, saving: 0, error: 0 };
    for (const item of items()) result[item.status] += 1;
    return result;
  });
  const doneCount = () => counts().done;

  function patchItem(id: string, patch: Partial<UploadItem>) {
    setItems((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function releaseThumbnail(id: string) {
    thumbnailQueue = thumbnailQueue.filter((queued) => queued.id !== id);
    requestedThumbnails.delete(id);
    const url = items().find((item) => item.id === id)?.thumbnailUrl;
    if (url) URL.revokeObjectURL(url);
  }

  function enqueueThumbnail(item: UploadItem) {
    if (item.kind !== "video" && !item.thumbnailUrl && requestedThumbnails.get(item.id) !== item.file) {
      requestedThumbnails.set(item.id, item.file);
      thumbnailQueue.push(item);
      void runThumbnailQueue();
    }
  }

  async function runThumbnailQueue() {
    if (activeThumbnailJobs >= 2) return;
    const item = thumbnailQueue.shift();
    if (!item) return;
    if (!items().some((entry) => entry.id === item.id && entry.file === item.file)) {
      void runThumbnailQueue();
      return;
    }
    activeThumbnailJobs += 1;
    try {
      const thumbnail = await createUploadThumbnail(item.file);
      if (!thumbnailsDisposed && items().some((entry) => entry.id === item.id && entry.file === item.file)) {
        patchItem(item.id, { thumbnailUrl: URL.createObjectURL(thumbnail) });
      }
    } catch {
    } finally {
      activeThumbnailJobs -= 1;
      void runThumbnailQueue();
    }
  }

  const thumbnailListKey = createMemo(() => JSON.stringify(items().map(({ id, kind }) => [id, kind])));

  createEffect(
    () => [thumbnailRoot(), thumbnailListKey()] as const,
    ([root]) => {
      thumbnailObserver?.disconnect();
      if (!root || typeof IntersectionObserver === "undefined") return;
      thumbnailObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.uploadThumbnail;
            if (entry.isIntersecting) {
              const item = items().find((candidate) => candidate.id === id);
              if (item) enqueueThumbnail(item);
            } else if (id && thumbnailQueue.some((queued) => queued.id === id)) {
              thumbnailQueue = thumbnailQueue.filter((queued) => queued.id !== id);
              requestedThumbnails.delete(id);
            }
          }
        },
        { root, rootMargin: "240px 0px" },
      );
      root.querySelectorAll<HTMLElement>("[data-upload-thumbnail]").forEach((element) =>
        thumbnailObserver?.observe(element),
      );
    },
  );

  function addFiles(fileList: FileList | File[]) {
    if (!album()) {
      toast.error("请先选择相册", { description: "选择相册后才能上传文件" });
      return;
    }
    const previous = items();
    const next = [...previous];
    for (const file of Array.from(fileList)) {
      const image = file.type.startsWith("image/") || /\.(jpe?g|png|webp|avif|heic|heif|tiff?|gif|raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(file.name);
      const video = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
      if (!image && !video) continue;
      const stem = fileStem(file.name);
      // LivePhoto 自动配对：同名（主文件名相同）的图 + 视频合并为一个条目，支持分多次拖入
      if (video) {
        const target = next.find(
          (item) => !isBusy(item.status) && item.kind === "image" && !item.videoFile && fileStem(item.file.name) === stem,
        );
        if (target) {
          const index = next.indexOf(target);
          next[index] = {
            ...target,
            kind: "livephoto",
            videoFile: file,
            managedUpload: undefined,
            uploaded: undefined,
            status: "pending",
            error: undefined,
            progress: 0,
          };
          continue;
        }
      } else {
        const target = next.find((item) => !isBusy(item.status) && item.kind === "video" && fileStem(item.file.name) === stem);
        if (target) {
          const index = next.indexOf(target);
          // 视频部分若已上传，结果转移到 videoUploaded；图片重新提供
          next[index] = {
            ...target,
            kind: "livephoto",
            file,
            thumbnailUrl: undefined,
            videoUploaded: target.uploaded
              ? { key: target.uploaded.key, url: target.uploaded.url }
              : target.videoUploaded,
            uploaded: undefined,
            managedUpload: undefined,
            width: undefined,
            height: undefined,
            exif: undefined,
            gpsLat: undefined,
            gpsLon: undefined,
            blurhash: undefined,
            status: "pending",
            error: undefined,
            progress: 0,
          };
          releaseThumbnail(target.id);
          continue;
        }
      }
      const item: UploadItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind: image ? "image" : "video",
        file,
        status: "pending",
        progress: 0,
      };
      next.push(item);
    }
    if (previous.length === 0 || next.length > 1) setBatch(next.length > 1);
    setItems(next);
    scheduleQueue();
  }

  // 延迟到微任务再启动，避免事件批处理内同步读到旧的 items 快照
  function scheduleQueue() {
    queueMicrotask(runQueue);
  }

  function loadUploadCapabilities() {
    return fetch("/api/photos/uploads/capabilities")
      .then(async (response) => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error("无法检查上传配置，请重试");
        return (await response.json()) as { data?: Partial<Record<StorageProvider, boolean>> };
      })
      .catch(() => ({ error: "无法检查上传配置，请重试" }) as const);
  }

  let uploadRun: {
    provider: StorageProvider;
    albumValue: string;
    active: Set<string>;
    capabilities?: ReturnType<typeof loadUploadCapabilities>;
    saving: boolean;
    savedCount: number;
  } | undefined;

  function runQueue() {
    const pending = items().filter((item) => item.status === "pending");
    const needsSave = batch() && !!album() && doneCount() > 0;
    if (!uploadRun) {
      if (pending.length === 0 && !needsSave) return;
      uploadRun = { provider: storage(), albumValue: album(), active: new Set(), saving: false, savedCount: 0 };
      setRunning(true);
    }
    const run = uploadRun;
    const available = MAX_CONCURRENT_UPLOADS - run.active.size;
    for (const item of pending.filter((entry) => !run.active.has(entry.id)).slice(0, available)) {
      run.active.add(item.id);
      patchItem(item.id, { status: "ready" });
      void runUpload(item.id, run.provider, (run.capabilities ??= loadUploadCapabilities())).finally(() => {
        run.active.delete(item.id);
        scheduleQueue();
      });
    }
    if (needsSave && !run.saving) {
      run.saving = true;
      void saveUploaded(true).then((count) => {
        run.savedCount += count;
      }).finally(() => {
        run.saving = false;
        scheduleQueue();
      });
    }
    if (run.active.size > 0 || run.saving) return;
    uploadRun = undefined;
    setRunning(false);
    if (run.savedCount > 0) void reportSaved(run.savedCount, run.albumValue);
  }

  async function runUpload(id: string, provider: StorageProvider, capabilities: ReturnType<typeof loadUploadCapabilities>) {
    try {
      const result = await capabilities;
      if (result && "error" in result) throw new Error(result.error);
      await uploadItem(id, provider, result?.data?.[provider] === true);
    } catch (error) {
      console.error("上传处理异常", error);
      patchItem(id, {
        status: "error",
        error: error instanceof Error ? error.message : "上传失败",
        progress: 0,
      });
    }
  }

  // 上传仅写入对象存储（persist=0），不入库；入库由批量自动保存或手动「保存」进行
  async function uploadItem(id: string, provider: StorageProvider, managed: boolean) {
    const item = items().find((entry) => entry.id === id);
    if (!item) return;
    if (managed) {
      await uploadManagedItem(item, provider);
      return;
    }

    const isLivePhoto = item.kind === "livephoto";
    if (isLivePhoto && !item.videoFile) throw new Error("LivePhoto 缺少视频部分");
    const baseProgress = isLivePhoto ? 50 : 0;
    const progressScale = isLivePhoto ? 0.5 : 1;
    const initialProgress = item.videoUploaded ? baseProgress : 0;
    const formData = new FormData();
    formData.set("file", item.file);
    formData.set("storage", provider);
    formData.set("persist", "0");
    if (item.kind !== "video") {
      patchItem(id, { status: "processing", error: undefined, progress: initialProgress });
      try {
        const previewSource = isHeicFile(item.file) ? await convertHeicToJpeg(item.file) : item.file;
        const size = await readImageSize(previewSource);
        const previewBlob = await compressPreviewImage(previewSource).catch(() => null);
        if (previewBlob) {
          formData.set("preview", new File([previewBlob], "preview.avif", { type: previewBlob.type }));
        }
        // EXIF 从原始文件读取（转换后的 JPG 可能丢元数据）
        const { exif, gpsLat, gpsLon } = await readImageExif(await item.file.arrayBuffer());
        formData.set("exif", JSON.stringify(exif));
        if (gpsLat) formData.set("lat", gpsLat);
        if (gpsLon) formData.set("lon", gpsLon);
        formData.set("width", String(size.width));
        formData.set("height", String(size.height));
        patchItem(id, { width: size.width, height: size.height });
        const blurhash = await encodeThumbHash(previewSource);
        patchItem(id, { blurhash, exif, gpsLat, gpsLon });
        formData.set("blurhash", blurhash);
      } catch {
        // 浏览器无法解码时降级：原样上传，由后端回退 preview_url 为原图
        patchItem(id, { degraded: true });
      }
    }
    patchItem(id, { status: "ready", error: undefined, progress: initialProgress });
    if (isLivePhoto && item.videoFile && !item.videoUploaded) {
      const videoForm = new FormData();
      videoForm.set("file", item.videoFile);
      videoForm.set("storage", provider);
      videoForm.set("persist", "0");
      const videoResult = await uploadWithProgress(videoForm, (percent) =>
        patchItem(id, { status: "uploading", progress: Math.round(percent / 2) }),
      );
      if (!videoResult.ok) throw new Error(videoResult.body?.message ?? "LivePhoto 视频上传失败");
      const videoObject = videoResult.body?.object;
      if (!videoObject) throw new Error("上传响应缺少对象信息");
      patchItem(id, { videoUploaded: { key: videoObject.key, url: videoObject.url }, progress: baseProgress });
    }
    try {
      const result = await uploadWithProgress(formData, (percent) =>
        patchItem(id, { status: "uploading", progress: baseProgress + Math.round(percent * progressScale) }),
      );
      if (!result.ok) {
        throw new Error(result.body?.message ?? "上传失败");
      }
      const object = result.body?.object;
      if (!object) {
        throw new Error("上传响应缺少对象信息");
      }
      patchItem(id, {
        status: "done",
        error: undefined,
        progress: 100,
        uploaded: { photoId: crypto.randomUUID(), key: object.key, url: object.url, previewUrl: object.previewUrl },
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "上传失败";
      patchItem(id, {
        status: "error",
        error: message,
        progress: 0,
      });
      toast.error(`${item.file.name} 上传失败`, { description: message });
    }
  }

  async function uploadManagedItem(item: UploadItem, provider: StorageProvider) {
    const file = item.file;
    const video = item.kind === "livephoto" ? item.videoFile : undefined;
    if (item.kind === "livephoto" && !video) throw new Error("LivePhoto 缺少视频部分");
    patchItem(item.id, { status: "ready", error: undefined, progress: 0 });
    const payload = {
      provider,
      file: {
        name: file.name,
        mime: file.type || "application/octet-stream",
        size: file.size,
      },
      ...(video ? { video: { name: video.name, mime: video.type || "application/octet-stream", size: video.size } } : {}),
    };
    const authorization = await fetch("/api/photos/uploads/authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const authBody = (await authorization.json().catch(() => null)) as
      | { message?: string; id?: string; original?: { url: string; headers?: Record<string, string> }; video?: { url: string; headers?: Record<string, string> } }
      | null;
    if (!authorization.ok || !authBody?.id || !authBody.original || (video && !authBody.video)) {
      throw new Error(authBody?.message ?? "无法创建受管上传任务");
    }
    await putManagedObject(authBody.original, file, (value) => patchItem(item.id, { status: "uploading", progress: video ? Math.round(value / 2) : value }));
    if (video && authBody.video) {
      await putManagedObject(authBody.video, video, (value) => patchItem(item.id, { status: "uploading", progress: 50 + Math.round(value / 2) }));
    }
    patchItem(item.id, {
      status: "done",
      progress: 100,
      managedUpload: { id: authBody.id },
      uploaded: undefined,
    });
  }

  function putManagedObject(
    target: { url: string; headers?: Record<string, string> },
    file: File,
    onProgress: (value: number) => void,
  ) {
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", target.url);
      for (const [name, value] of Object.entries(target.headers ?? {})) xhr.setRequestHeader(name, value);
      xhr.upload.onprogress = (event) => {
        onProgress(event.lengthComputable && event.total > 0 ? Math.round((event.loaded / event.total) * 100) : 0);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve();
        else reject(new Error(`原图上传失败（${xhr.status}）`));
      };
      xhr.onerror = () => reject(new Error("网络错误，上传失败"));
      xhr.send(file);
    });
  }

  let saveChain: Promise<void> = Promise.resolve();

  function saveUploaded(automatic: boolean) {
    const run = saveChain.then(() => saveUploadedNow(automatic));
    saveChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async function saveSingle() {
    const albumValue = album();
    const savedCount = await saveUploaded(false);
    if (savedCount > 0) await reportSaved(savedCount, albumValue);
  }

  async function reportSaved(count: number, albumValue: string) {
    toast.success(`已保存 ${count} 个文件`, {
      description: `相册：${props.albums.find((entry) => entry.album_value === albumValue)?.name ?? albumValue}`,
    });
    await props.onChanged();
  }

  async function saveUploadedNow(automatic: boolean) {
    const done = items().filter(
      (item) => item.status === "done" && (item.uploaded || item.managedUpload),
    );
    const albumValue = album();
    if (!albumValue || done.length === 0 || automatic !== batch()) return 0;
    const meta = automatic
      ? { title: null, detail: null, labels: null }
      : {
          title: title().trim() || null,
          detail: detail().trim() || null,
          labels: labels().length > 0 ? [...labels()] : null,
        };
    setSaving(true);
    let savedCount = 0;
    try {
      for (const item of done) {
        if (!items().some((entry) => entry.id === item.id && entry.status === "done")) continue;
        patchItem(item.id, { status: "saving" });
        try {
          if (item.managedUpload) {
            const response = await fetch(`/api/photos/uploads/${encodeURIComponent(item.managedUpload.id)}/confirm`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                album: albumValue,
                ...(automatic ? {} : {
                  title: meta.title ?? undefined,
                  detail: meta.detail ?? undefined,
                  labels: meta.labels ?? undefined,
                }),
              }),
            });
            const payload = (await response.json().catch(() => null)) as { message?: string } | null;
            if (!response.ok) throw new Error(payload?.message ?? `保存失败（${response.status}）`);
            releaseThumbnail(item.id);
            setItems((current) => current.filter((entry) => entry.id !== item.id));
            savedCount++;
            continue;
          }
          const uploaded = item.uploaded!;
          const photoId = uploaded.photoId;
          const response = await fetch("/api/photos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: photoId,
              image_name: item.file.name,
              url: uploaded.url,
              preview_url: uploaded.previewUrl,
              video_url:
                item.kind === "video"
                  ? uploaded.url
                  : item.kind === "livephoto"
                    ? (item.videoUploaded?.url ?? null)
                    : null,
              image_key: uploaded.key,
              type: item.kind === "image" ? 1 : 2,
              title: meta.title,
              detail: meta.detail,
              width: item.width ?? 0,
              height: item.height ?? 0,
              lat: item.gpsLat || null,
              lon: item.gpsLon || null,
              blurhash: item.blurhash || null,
              exif: item.exif ?? null,
              labels: meta.labels,
            }),
          });
          if (!response.ok) {
            const payload = (await response.json().catch(() => null)) as
              | { message?: string }
              | null;
            throw new Error(payload?.message ?? `保存失败（${response.status}）`);
          }
          // POST /api/photos 不含相册字段，绑定走独立端点
          const bindResponse = await fetch(`/api/photos/${photoId}/album`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ album_value: albumValue }),
          });
          if (!bindResponse.ok) {
            throw new Error("相册绑定失败");
          }
          releaseThumbnail(item.id);
          setItems((current) => current.filter((entry) => entry.id !== item.id));
          savedCount++;
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "请稍后重试";
          patchItem(item.id, { status: "error", error: `入库失败：${message}` });
          if (!automatic) toast.error("保存失败", { description: message });
        }
      }
    } finally {
      setSaving(false);
    }
    return savedCount;
  }

  function retry(id: string) {
    const item = items().find((entry) => entry.id === id);
    if (!item || item.status !== "error") return;
    if (item.uploaded || item.managedUpload) {
      patchItem(id, { status: "done", error: undefined, progress: 100 });
      if (batch()) scheduleQueue();
      else void saveSingle();
      return;
    }
    patchItem(id, { status: "pending", error: undefined, degraded: false, progress: 0 });
    scheduleQueue();
  }

  function removeItem(id: string) {
    const item = items().find((entry) => entry.id === id);
    if (!item) return;
    if (isBusy(item.status)) return;
    releaseThumbnail(id);
    setItems((current) => current.filter((entry) => entry.id !== id));
  }

  function clearDone() {
    for (const item of items()) {
      if (item.status === "done") releaseThumbnail(item.id);
    }
    setItems((current) => current.filter((item) => item.status !== "done"));
  }

  // 注册保存 API 到页面右上角工具栏（由 App 渲染「保存」按钮；批量上传自动入库，按钮不显示）
  createEffect(
    () => true,
    () => {
      props.registerSave?.({
        save: saveSingle,
        ready: () => album() !== "" && doneCount() > 0 && !saving(),
        hint: () => (doneCount() > 0 && !album() ? "请选择相册后保存" : ""),
        // 仅单张（含 LivePhoto 对与单个视频）需要手动保存；批量上传走自动入库
        visible: () => !batch() && items().length === 1,
      });
    },
  );

  onCleanup(() => {
    props.registerSave?.(null);
    thumbnailsDisposed = true;
    thumbnailQueue = [];
    thumbnailObserver?.disconnect();
    for (const item of items()) {
      if (item.thumbnailUrl) URL.revokeObjectURL(item.thumbnailUrl);
    }
  });

  return (
    <section class="grid md:min-h-0 md:flex-1 md:grid-rows-[minmax(0,1fr)]">
      <div class="grid gap-3.5 md:grid-cols-2">
        <div class="grid min-w-0 content-start gap-3.5 md:flex md:min-h-0 md:flex-col">
            <div
          class={`grid min-h-[180px] shrink-0 place-items-center gap-2 rounded-xl border border-dashed p-6 text-center text-sm transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
            album() ? "cursor-pointer border-input text-muted-foreground hover:bg-muted/50" : "cursor-not-allowed border-input text-muted-foreground opacity-60"
          } ${dragOver() ? "border-ring bg-muted/50" : ""}`}
          role="button"
          tabindex="0"
          aria-disabled={album() ? undefined : "true"}
          title={album() ? undefined : "请先选择相册"}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("input")) return;
            if (!album()) {
              toast.error("请先选择相册", { description: "选择相册后才能上传文件" });
              return;
            }
            event.currentTarget.querySelector("input")?.click();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              if (!album()) {
                toast.error("请先选择相册", { description: "选择相册后才能上传文件" });
                return;
              }
              event.currentTarget.querySelector("input")?.click();
            }
          }}
          onDragOver={(event) => {
            if (!album()) return;
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            if (!album()) {
              toast.error("请先选择相册", { description: "选择相册后才能上传文件" });
              return;
            }
            if (!event.dataTransfer) return;
            addFiles(event.dataTransfer.files);
          }}
        >
          <input
            type="file"
            multiple
            accept="image/*,video/*,.heic,.heif,.tif,.tiff,.raf,.cr2,.cr3,.nef,.arw,.dng,.rw2,.orf,.pef,.srw"
            disabled={running() || !album()}
            style={{ display: "none" }}
            onChange={(event) => {
              const files = event.currentTarget.files;
              if (files && files.length > 0) addFiles(files);
              event.currentTarget.value = "";
            }}
          />
          <svg
            class="size-[34px] text-muted-foreground"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M12 13V3" />
            <path d="m7 8 5-5 5 5" />
            <path d="M4.5 15a4.5 4.5 0 0 0 4 4.5h7a4.5 4.5 0 0 0 4-4.5" />
          </svg>
          <p class="m-0 text-[0.88rem] text-foreground">
            {album() ? "拖拽文件到这里，或点击选择文件（可多选）" : "请先选择相册，再上传文件"}
          </p>
          <small class="text-xs">支持图片与视频；批量上传时每个文件传完即自动入库，单张需点击「保存」入库。</small>
        </div>

        <Show when={items().length > 0}>
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2.5 text-[0.8rem] text-muted-foreground">
            <span>
              共 {items().length} 个 · 待处理 {counts().pending}
              <Show when={counts().processing > 0}> · 解析中 {counts().processing}</Show>
              {" "}· 待上传 {counts().ready}
              <Show when={counts().uploading > 0}> · 上传中 {counts().uploading}</Show>
              {" "}· 已上传 {counts().done + counts().saving} · 失败 {counts().error}
            </span>
            <div class="flex items-center gap-2">
              <Show when={!batch() && doneCount() > 0}>
                <button class={rowAction} type="button" onClick={clearDone}>
                  清空已上传
                </button>
              </Show>
            </div>
          </div>

          <div
            ref={setThumbnailRoot}
            class="no-scrollbar grid content-start gap-2.5 overflow-y-auto max-md:max-h-[50dvh] md:min-h-20 md:overscroll-y-contain"
          >
            <For each={items()} keyed={(item) => item.id}>
              {(item) => (
                <div
                  data-upload-thumbnail={item().id}
                  class={`flex cursor-pointer items-center gap-3 rounded-lg border bg-card px-3 py-2.5 transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset ${
                    selectedItem()?.id === item().id ? "border-ring" : "border-border"
                  }`}
                  role="button"
                  tabindex="0"
                  onClick={() => setSelectedId(item().id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setSelectedId(item().id);
                    }
                  }}
                >
                  <div class="grid size-14 flex-none place-items-center overflow-hidden rounded-lg border border-border bg-secondary">
                    <Show
                      when={item().thumbnailUrl}
                      fallback={<UploadThumbnailPlaceholder kind={item().kind} />}
                    >
                      {(url) => <img class="size-full object-cover" src={url()} alt="" />}
                    </Show>
                  </div>
                  <div class="grid min-w-0 flex-1 gap-0.5">
                    <div class="flex min-w-0 items-center gap-1.5">
                      <strong class="min-w-0 truncate text-sm font-medium text-foreground" title={item().file.name}>
                        {item().file.name}
                      </strong>
                      <Show when={item().kind === "livephoto"}>
                        <span class={`${badgeSecondary} flex-none`}>LivePhoto</span>
                      </Show>
                      <Show when={item().kind === "video"}>
                        <span class={`${badgeSecondary} flex-none`}>视频</span>
                      </Show>
                    </div>
                    <span class="text-xs text-muted-foreground">
                      {formatSize(item().file.size)}
                      <Show when={item().kind === "livephoto" && item().videoFile}>
                        {" "}
                        + {item().videoFile!.name}（{formatSize(item().videoFile!.size)}）
                      </Show>
                      <Show when={item().status === "done" && item().degraded}> · 未生成预览图</Show>
                      <Show when={item().error}> · {item().error}</Show>
                    </span>
                    <Show when={item().status === "uploading"}>
                      <div
                        class="h-1 w-full overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={item().progress}
                      >
                        <div
                          class="h-full rounded-full bg-primary transition-[width] duration-150"
                          style={{ width: `${item().progress}%` }}
                        />
                      </div>
                    </Show>
                  </div>
                  <span class={uploadStatusCls(item().status)}>
                    {item().status === "uploading"
                      ? `${STATUS_LABEL.uploading} ${item().progress}%`
                      : STATUS_LABEL[item().status]}
                  </span>
                  <div class="flex flex-none items-center gap-1.5">
                    <Show when={item().status === "error"}>
                      <button class={rowAction} type="button" onClick={() => retry(item().id)}>
                        重试
                      </button>
                    </Show>
                    <button
                      class={rowAction}
                      type="button"
                      aria-label="移除"
                      disabled={isBusy(item().status)}
                      onClick={() => removeItem(item().id)}
                    >
                      移除
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
        </div>

        <div class="grid min-w-0 content-start gap-3.5">
          <div class="grid gap-3.5 rounded-xl bg-secondary p-3.5">
          <div class="grid grid-cols-2 gap-3 max-[767px]:grid-cols-1">
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              存储位置
              <select
                class={selectCls}
                value={storage()}
                disabled={running()}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  if (isStorageProvider(value)) setStorage(value);
                }}
              >
                <For each={STORAGE_PROVIDERS}>
                  {(provider) => <option value={provider.value}>{provider.label}</option>}
                </For>
              </select>
            </label>
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              相册
              <select
                class={selectCls}
                value={album()}
                disabled={saving() || (running() && batch())}
                onChange={(event) => setAlbum(event.currentTarget.value)}
              >
                <option value="">请选择相册</option>
                <For each={props.albums}>
                  {(item) => <option value={item.album_value}>{item.name}</option>}
                </For>
              </select>
            </label>
          </div>
          <Show
            when={!batch() || items().length === 0}
            fallback={
              <p class="m-0 text-xs text-muted-foreground">
                批量上传不填写标题、描述与标签，每个文件上传成功后自动入库，可在图片管理中逐张编辑。
              </p>
            }
          >
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              标题
              <input
                class={inputCls}
                type="text"
                value={title()}
                onInput={(event) => setTitle(event.currentTarget.value)}
              />
            </label>
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              描述
              <textarea
                class={`${inputCls} h-auto resize-none overflow-hidden py-2 leading-4`}
                rows={1}
                value={detail()}
                onInput={(event) => {
                  setDetail(event.currentTarget.value);
                  // 输入时自动增高，默认保持一行高度
                  const el = event.currentTarget;
                  el.style.height = "auto";
                  el.style.height = `${el.scrollHeight}px`;
                }}
              />
            </label>
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              标签
              <TagInput
                tags={labels()}
                placeholder="输入后回车添加"
                onChange={setLabels}
              />
            </label>
          </Show>
          </div>

          <Show when={selectedItem()}>
            <div class="grid gap-3 rounded-xl bg-secondary p-3.5">
              <div class="flex min-w-0 items-center gap-2.5">
                <div class="grid size-14 flex-none place-items-center overflow-hidden rounded-lg border border-border bg-card">
                  <Show
                    when={selectedItem()!.thumbnailUrl}
                    fallback={<UploadThumbnailPlaceholder kind={selectedItem()!.kind} />}
                  >
                    <img class="size-full object-cover" src={selectedItem()!.thumbnailUrl ?? ""} alt="" />
                  </Show>
                </div>
                <strong
                  class="min-w-0 truncate text-sm font-medium text-foreground"
                  title={selectedItem()!.file.name}
                >
                  {selectedItem()!.file.name}
                </strong>
              </div>
              <dl class="m-0 grid gap-1.5 text-[0.78rem]">
                <div class="flex justify-between gap-3">
                  <dt class="flex-none text-muted-foreground">尺寸</dt>
                  <dd class="m-0 text-right text-foreground [overflow-wrap:anywhere]">
                    {selectedItem()!.width
                      ? `${selectedItem()!.width} × ${selectedItem()!.height}`
                      : selectedItem()!.kind !== "image"
                        ? "—"
                        : "解析中…"}
                  </dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="flex-none text-muted-foreground">大小</dt>
                  <dd class="m-0 text-right text-foreground [overflow-wrap:anywhere]">
                    {formatSize(selectedItem()!.file.size)}
                  </dd>
                </div>
                <div class="flex justify-between gap-3">
                  <dt class="flex-none text-muted-foreground">类型</dt>
                  <dd class="m-0 text-right text-foreground [overflow-wrap:anywhere]">
                    {selectedItem()!.file.type || "未知"}
                  </dd>
                </div>
                <For each={exifEntries(selectedItem()!.exif)}>
                  {(entry) => (
                    <div class="flex justify-between gap-3">
                      <dt class="flex-none text-muted-foreground">{entry.label}</dt>
                      <dd class="m-0 text-right text-foreground [overflow-wrap:anywhere]">
                        {entry.value}
                      </dd>
                    </div>
                  )}
                </For>
                <Show when={selectedItem()!.gpsLat && selectedItem()!.gpsLon}>
                  <div class="flex justify-between gap-3">
                    <dt class="flex-none text-muted-foreground">位置</dt>
                    <dd class="m-0 text-right text-foreground [overflow-wrap:anywhere]">
                      {selectedItem()!.gpsLat}, {selectedItem()!.gpsLon}
                    </dd>
                  </div>
                </Show>
              </dl>
            </div>
          </Show>
        </div>
      </div>
    </section>
  );
}

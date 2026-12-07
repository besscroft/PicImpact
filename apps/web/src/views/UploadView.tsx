import { Upload } from "@lucide/solid";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { Button } from "@ui-sdk/solid/button";
import { FileInput, FileInputDropzone, FileInputTrigger } from "@ui-sdk/solid/file-input";
import { Input } from "@ui-sdk/solid/input";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/solid/progress";
import { Textarea } from "@ui-sdk/solid/textarea";
import { toast } from "../notifications";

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
  cardCls,
  formatExifDateTime,
  inputCls,
  rowAction,
  btnOutline,
  btnPrimary,
  ChoiceSelect,
  TagInput,
} from "../admin/shared";
import { getJson } from "../api";
import { uploadContentType } from "../live-photo-file";
import { readMotionPhoto } from "../motion-photo";
import type { UploadStorage } from "../storage-provider";
import type { Album } from "../types";

type UploadStatus = "pending" | "processing" | "ready" | "uploading" | "done" | "saving" | "error";
const UPLOAD_MODES = [["files", "上传文件"], ["motion", "动态照片"], ["pair", "手动配对"]] as const;
type UploadMode = typeof UPLOAD_MODES[number][0];

const MAX_CONCURRENT_UPLOADS = 3;

type UploadItemKind = "image" | "video" | "livephoto";
type ManagedTarget = { url: string; headers?: Record<string, string> };
type ManagedTransfer = {
  id: string;
  storage: string;
  expiresAt: number;
  original: ManagedTarget;
  video?: ManagedTarget;
  originalUploaded: boolean;
  videoUploaded: boolean;
};

type UploadItem = {
  id: string;
  kind: UploadItemKind;
  /** image/livephoto 为图片文件（livephoto 的 file 始终是图），video 为视频文件 */
  file: File;
  /** livephoto 的视频部分 */
  videoFile?: File;
  status: UploadStatus;
  thumbnailUrl?: string;
  progress: number;
  width?: number;
  height?: number;
  exif?: ExifInfo;
  gpsLat?: string;
  gpsLon?: string;
  blurhash?: string;
  uploaded?: { photoId: string; key: string; url: string; previewUrl: string; storageId: string };
  managedUpload?: { id: string };
  managedTransfer?: ManagedTransfer;
  /** livephoto 视频部分的上传结果 */
  videoUploaded?: { key: string; url: string; storageId: string };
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
  if (status === "done") return `${badgeCls} bg-success-soft text-success-ink`;
  if (status === "saving") return `${badgeCls} bg-warning-soft text-warning-ink`;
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
}) {
  const [album, setAlbum] = createSignal("");
  const [storage, setStorage] = createSignal("");
  const [storages, setStorages] = createSignal<UploadStorage[]>([]);
  const [loadingStorages, setLoadingStorages] = createSignal(true);
  const [storageLoadFailed, setStorageLoadFailed] = createSignal(false);
  const [title, setTitle] = createSignal("");
  const [detail, setDetail] = createSignal("");
  const [labels, setLabels] = createSignal<string[]>([]);
  const [items, setItems] = createSignal<UploadItem[]>([]);
  const [uploadMode, setUploadMode] = createSignal<UploadMode>("files");
  const [readingMotion, setReadingMotion] = createSignal(false);
  const [motionFailure, setMotionFailure] = createSignal<"still" | "invalid">();
  const [pairPhoto, setPairPhoto] = createSignal<File>();
  const [pairVideo, setPairVideo] = createSignal<File>();
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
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
  const canSelectPair = () => !!album() && !!storage() && !running();
  const appleMobile = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const iosUploadHref = () => {
    const url = new URL("picimpact://upload-live-photo");
    url.search = new URLSearchParams({ site: location.origin, album: album(), storage: storage() }).toString();
    return url.href;
  };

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
    const files = Array.from(fileList);
    const counts = new Map<string, number>();
    for (const file of files) {
      const stem = fileStem(file.name);
      counts.set(stem, (counts.get(stem) ?? 0) + 1);
    }
    for (const file of files) {
      const image = file.type.startsWith("image/") || /\.(jpe?g|png|webp|avif|heic|heif|tiff?|gif|raf|cr2|cr3|nef|arw|dng|rw2|orf|pef|srw)$/i.test(file.name);
      const video = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
      if (!image && !video) continue;
      const stem = fileStem(file.name);
      const kind = image ? "image" : "video";
      const target = counts.get(stem) === 2 ? next.find((item) => !previous.includes(item) && item.kind !== kind && item.kind !== "livephoto" && fileStem(item.file.name) === stem) : undefined;
      if (target) {
        next[next.indexOf(target)] = {
          ...target,
          kind: "livephoto",
          file: kind === "image" ? file : target.file,
          videoFile: kind === "video" ? file : target.file,
        };
        continue;
      }
      const item: UploadItem = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        kind,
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

  function enqueuePair(file: File, videoFile: File) {
    setBatch(items().length > 0);
    setItems((current) => [...current, { id: crypto.randomUUID(), kind: "livephoto", file, videoFile, status: "pending", progress: 0 }]);
    scheduleQueue();
  }

  function addPair() {
    const file = pairPhoto();
    const videoFile = pairVideo();
    if (!file || !videoFile || !canSelectPair()) return;
    enqueuePair(file, videoFile);
    setPairPhoto(undefined);
    setPairVideo(undefined);
  }

  async function addMotionPhoto(file: File) {
    if (!canSelectPair() || readingMotion()) return;
    setReadingMotion(true);
    setMotionFailure(undefined);
    const target = { album: album(), storage: storage() };
    try {
      const result = await readMotionPhoto(file);
      if (thumbnailsDisposed) return;
      if (result.kind !== "paired") {
        setMotionFailure(result.kind);
      } else if (!canSelectPair() || album() !== target.album || storage() !== target.storage) {
        toast.error("上传目标已变更，请重新选择动态照片");
      } else {
        enqueuePair(result.photo, result.video);
      }
    } finally {
      if (!thumbnailsDisposed) setReadingMotion(false);
    }
  }

  // 延迟到微任务再启动，避免事件批处理内同步读到旧的 items 快照
  function scheduleQueue() {
    queueMicrotask(runQueue);
  }

  async function loadStorages() {
    setLoadingStorages(true);
    setStorageLoadFailed(false);
    try {
      const response = await getJson<{ data: UploadStorage[]; defaultId: string }>("/api/photos/upload-storages");
      setStorages(response.data);
      setStorage(response.defaultId);
    } catch {
      setStorageLoadFailed(true);
      toast.error("无法加载可用存储");
    } finally {
      setLoadingStorages(false);
    }
  }

  createEffect(() => true, () => { void loadStorages(); });

  let uploadRun: {
    target?: UploadStorage;
    albumValue: string;
    active: Set<string>;
    saving: boolean;
    savedCount: number;
  } | undefined;

  function runQueue() {
    const pending = items().filter((item) => item.status === "pending");
    const needsSave = batch() && !!album() && doneCount() > 0;
    if (!uploadRun) {
      const target = storages().find(({ id }) => id === storage());
      if ((!target || pending.length === 0) && !needsSave) return;
      uploadRun = { target, albumValue: album(), active: new Set(), saving: false, savedCount: 0 };
      setRunning(true);
    }
    const run = uploadRun;
    const available = MAX_CONCURRENT_UPLOADS - run.active.size;
    for (const item of run.target ? pending.filter((entry) => !run.active.has(entry.id)).slice(0, available) : []) {
      run.active.add(item.id);
      patchItem(item.id, { status: "ready" });
      void runUpload(item.id, run.target!).finally(() => {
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

  async function runUpload(id: string, target: UploadStorage) {
    try {
      await uploadItem(id, target.id, target.managed);
    } catch (error) {
      console.error("上传处理异常", error);
      const fileName = items().find((entry) => entry.id === id)?.file.name;
      patchItem(id, {
        status: "error",
        progress: 0,
      });
      toast.error(fileName ? `${fileName} 上传失败` : "上传失败", {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  // 上传仅写入对象存储（persist=0），不入库；入库由批量自动保存或手动「保存」进行
  async function uploadItem(id: string, provider: string, managed: boolean) {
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
    const videoAlreadyUploaded = item.videoUploaded?.storageId === provider;
    const initialProgress = videoAlreadyUploaded ? baseProgress : 0;
    const formData = new FormData();
    formData.set("file", item.file);
    formData.set("storage", provider);
    formData.set("persist", "0");
    if (item.kind !== "video") {
      patchItem(id, { status: "processing", progress: initialProgress });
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
      }
    }
    patchItem(id, { status: "ready", progress: initialProgress });
    if (isLivePhoto && item.videoFile && !videoAlreadyUploaded) {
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
      patchItem(id, { videoUploaded: { key: videoObject.key, url: videoObject.url, storageId: provider }, progress: baseProgress });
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
        progress: 100,
        uploaded: { photoId: crypto.randomUUID(), key: object.key, url: object.url, previewUrl: object.previewUrl, storageId: provider },
      });
      if (item.kind !== "video" && object.previewUrl === object.url) {
        toast.warning(`${item.file.name} 未生成预览图`, { description: "原图已上传" });
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "上传失败";
      patchItem(id, {
        status: "error",
        progress: 0,
      });
      toast.error(`${item.file.name} 上传失败`, { description: message });
    }
  }

  async function uploadManagedItem(item: UploadItem, provider: string) {
    const file = item.file;
    const video = item.kind === "livephoto" ? item.videoFile : undefined;
    if (item.kind === "livephoto" && !video) throw new Error("LivePhoto 缺少视频部分");
    patchItem(item.id, { status: "ready", progress: 0 });
    let transfer = item.managedTransfer;
    if (!transfer || transfer.storage !== provider || transfer.expiresAt <= Date.now()) {
      const describe = async (part: File) => {
        const mime = video ? await uploadContentType(part) : part.type || "application/octet-stream";
        if (!mime) throw new Error(`${part.name} 的文件格式无法识别`);
        return { name: part.name, mime, size: part.size };
      };
      const payload = {
        provider,
        file: await describe(file),
        ...(video ? { video: await describe(video) } : {}),
      };
      const authorization = await fetch("/api/photos/uploads/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const authBody = (await authorization.json().catch(() => null)) as
        | { message?: string; id?: string; original?: ManagedTarget; video?: ManagedTarget }
        | null;
      if (!authorization.ok || !authBody?.id || !authBody.original || (video && !authBody.video)) {
        throw new Error(authBody?.message ?? "无法创建受管上传任务");
      }
      transfer = { id: authBody.id, storage: provider, expiresAt: Date.now() + 25 * 60_000, original: authBody.original,
        video: authBody.video, originalUploaded: false, videoUploaded: false };
      patchItem(item.id, { managedTransfer: transfer });
    }
    if (!transfer.originalUploaded) {
      await putManagedObject(transfer.original, file, (value) => patchItem(item.id, { status: "uploading", progress: video ? Math.round(value / 2) : value }));
      transfer.originalUploaded = true;
    }
    if (video && transfer.video && !transfer.videoUploaded) {
      await putManagedObject(transfer.video, video, (value) => patchItem(item.id, { status: "uploading", progress: 50 + Math.round(value / 2) }));
      transfer.videoUploaded = true;
    }
    patchItem(item.id, {
      status: "done",
      progress: 100,
      managedUpload: { id: transfer.id },
      uploaded: undefined,
    });
  }

  function putManagedObject(
    target: ManagedTarget,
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
        if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 412 && target.headers?.["If-None-Match"] === "*")) resolve();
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
    if (!albumValue) {
      toast.warning("请选择相册后保存");
      return;
    }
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
          const pair = item.kind === "livephoto";
          if (pair && !item.videoUploaded) throw new Error("LivePhoto 缺少视频部分");
          const response = await fetch(pair ? "/api/photos/live-photos" : "/api/photos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: photoId,
              image_name: item.file.name,
              ...(pair ? { album: albumValue, storage: uploaded.storageId, photoKey: uploaded.key, videoKey: item.videoUploaded!.key }
                : { url: uploaded.url, video_url: item.kind === "video" ? uploaded.url : null, image_key: uploaded.key, storage_id: uploaded.storageId, type: item.kind === "image" ? 1 : 2 }),
              preview_url: uploaded.previewUrl,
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
          const bindResponse = pair ? null : await fetch(`/api/photos/${photoId}/album`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ album_value: albumValue }),
          });
          if (bindResponse && !bindResponse.ok) {
            throw new Error("相册绑定失败");
          }
          releaseThumbnail(item.id);
          setItems((current) => current.filter((entry) => entry.id !== item.id));
          savedCount++;
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "请稍后重试";
          patchItem(item.id, { status: "error" });
          toast.error(`${item.file.name} 入库失败`, { description: message });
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
      patchItem(id, { status: "done", progress: 100 });
      if (batch()) scheduleQueue();
      else void saveSingle();
      return;
    }
    patchItem(id, { status: "pending", progress: 0 });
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

  onCleanup(() => {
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
          <div class="flex flex-wrap gap-2" role="group" aria-label="上传方式">
            <For each={UPLOAD_MODES}>
              {(mode) => <Button class={uploadMode() === mode[0] ? btnPrimary : btnOutline} aria-pressed={uploadMode() === mode[0] ? "true" : "false"}
                disabled={readingMotion()} onClick={() => { setUploadMode(mode[0]); }}>{mode[1]}</Button>}
            </For>
          </div>
          <Show when={uploadMode() === "files"}>
          <FileInput
            class="max-w-none"
            multiple
            accept="image/*,video/*,.jpg,.jpeg,.png,.webp,.avif,.heic,.heif,.tif,.tiff,.gif,.raf,.cr2,.cr3,.nef,.arw,.dng,.rw2,.orf,.pef,.srw,.mp4,.mov,.webm,.m4v"
            disabled={!album() || !storage()}
            value={[]}
            onValueChange={(_files, details) => {
              if (details.added.length) addFiles([...details.added]);
            }}
            onReject={(rejected) => toast.error(`${rejected.length} 个文件无法上传`, { description: "请选择受支持的图片或视频" })}
          >
          <FileInputDropzone class={`${cardCls} grid min-h-[180px] place-items-center gap-2 p-6 text-center text-sm data-dragging:ring-2 data-dragging:ring-ring data-disabled:opacity-60`}>
          <Upload class="size-[34px] text-muted-foreground" aria-hidden="true" />
          <p class="m-0 text-[0.88rem] text-foreground">
            {!storage() ? "请先选择可用的存储位置" : !album() ? "请先选择相册，再上传文件" : "拖拽文件到这里（可多选）"}
          </p>
          <FileInputTrigger class={btnOutline} disabled={running()}>选择文件</FileInputTrigger>
          <small class="text-xs text-muted-foreground">支持图片与视频；批量上传时每个文件传完即自动入库，单张需点击「保存」入库。</small>
          </FileInputDropzone>
          </FileInput>
          </Show>
          <Show when={uploadMode() === "motion"}>
            <div class={`${cardCls} grid gap-3 p-4`}>
              <div class="flex flex-wrap items-center gap-2">
                <FileInput accept="image/*,.jpg,.jpeg,.heic,.heif,.avif" disabled={!canSelectPair() || readingMotion()}
                  value={[]} onValueChange={(_files, details) => { if (details.added[0]) void addMotionPhoto(details.added[0]); }}
                  onReject={() => toast.error("请选择动态照片原件")}>
                  <FileInputTrigger class={btnPrimary}>{readingMotion() ? "正在检查原件…" : "选择动态照片"}</FileInputTrigger>
                </FileInput>
                <Show when={appleMobile && location.protocol === "https:" && canSelectPair() && !readingMotion()}>
                  <a class={btnOutline} href={iosUploadHref()}>在 iOS 客户端选取</a>
                </Show>
              </div>
              <Show when={!album() || !storage()}>
                <p class="m-0 text-sm text-muted-foreground">请先选择相册和存储位置。</p>
              </Show>
              <Show when={motionFailure()}>
                {(failure) => (
                  <div class="grid gap-2">
                    <p class="m-0 text-sm text-muted-foreground" role="status">
                      {failure() === "still" ? "没有收到配对视频，未上传。" : "无法读取动态照片的完整原件，未上传。"}{" "}
                      {appleMobile ? "可在 iOS 客户端从苹果相册选取，或手动补传配对视频。" : "请从「文件」选择未转换的原件，或手动补传配对视频。"}
                    </p>
                    <Button class={`${btnOutline} justify-self-start`} onClick={() => { setUploadMode("pair"); }}>手动配对</Button>
                  </div>
                )}
              </Show>
            </div>
          </Show>
          <Show when={uploadMode() === "pair"}>
            <div class={`${cardCls} grid gap-3 p-4`}>
              <FileInput accept="image/*,.jpg,.jpeg,.heic,.heif,.png,.avif,.webp,.tif,.tiff" disabled={!album() || !storage() || running()}
                value={pairPhoto() ? [pairPhoto()!] : []} onValueChange={(_files, details) => { if (details.added[0]) setPairPhoto(details.added[0]); }}>
                <FileInputTrigger class={`${btnOutline} max-w-full shrink-0`}><span class="truncate">{pairPhoto()?.name ?? "选择静态照片"}</span></FileInputTrigger>
              </FileInput>
              <FileInput accept="video/*,.mov,.mp4,.m4v,.webm" disabled={!album() || !storage() || running()}
                value={pairVideo() ? [pairVideo()!] : []} onValueChange={(_files, details) => { if (details.added[0]) setPairVideo(details.added[0]); }}>
                <FileInputTrigger class={`${btnOutline} max-w-full shrink-0`}><span class="truncate">{pairVideo()?.name ?? "选择配对视频"}</span></FileInputTrigger>
              </FileInput>
              <Button class={`${btnPrimary} justify-self-start`} disabled={!pairPhoto() || !pairVideo() || !album() || !storage() || running()} onClick={addPair}>上传配对文件</Button>
            </div>
          </Show>

        <Show when={items().length > 0}>
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-2.5 text-[0.8rem] text-muted-foreground">
            <span>
              共 {items().length} 个 · 待处理 {counts().pending}
              <Show when={counts().processing > 0}> · 解析中 {counts().processing}</Show>
              {" "}· 待上传 {counts().ready}
              <Show when={counts().uploading > 0}> · 上传中 {counts().uploading}</Show>
              {" "}· 已上传 {counts().done + counts().saving} · 失败 {counts().error}
            </span>
            <div class="ml-auto flex items-center gap-2">
              <Show when={!batch() && doneCount() > 0}>
                <Button class={rowAction} type="button" onClick={clearDone}>
                  清空已上传
                </Button>
              </Show>
              <Show when={!batch() && items().length === 1}>
                <Button
                  class={btnPrimary}
                  type="button"
                  disabled={doneCount() === 0 || saving()}
                  onClick={saveSingle}
                  pendingAnnouncement="保存中"
                >
                  <span data-show="idle">保存</span>
                  <span data-show="pending">保存中…</span>
                </Button>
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
                  class={`${cardCls} flex items-center gap-3 px-3 py-2.5 transition-shadow ${
                    selectedItem()?.id === item().id ? "ring-1 ring-inset ring-ring" : ""
                  }`}
                >
                  <div class="relative flex min-w-0 flex-1 items-center gap-3">
                    <Button
                      class="absolute inset-0 z-10 size-full cursor-pointer rounded-lg border-0 bg-transparent p-0 shadow-none hover:bg-transparent"
                      aria-label={`查看 ${item().file.name}`}
                      aria-pressed={selectedItem()?.id === item().id ? "true" : "false"}
                      onClick={() => { setSelectedId(item().id); }}
                    />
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
                      <span class="truncate text-xs text-muted-foreground">
                        {formatSize(item().file.size)}
                        <Show when={item().kind === "livephoto" && item().videoFile}>
                          {" "}
                          + {item().videoFile!.name}（{formatSize(item().videoFile!.size)}）
                        </Show>
                      </span>
                      <Show when={item().status === "uploading"}>
                        <Progress class="block min-w-0" aria-label="上传进度" value={item().progress}>
                          <ProgressTrack class="h-1 w-full rounded-full bg-secondary">
                            <ProgressIndicator class="h-full rounded-full bg-primary" />
                          </ProgressTrack>
                        </Progress>
                      </Show>
                    </div>
                  </div>
                  <span class={uploadStatusCls(item().status)}>
                    {item().status === "uploading"
                      ? `${STATUS_LABEL.uploading} ${item().progress}%`
                      : STATUS_LABEL[item().status]}
                  </span>
                  <div class="flex flex-none items-center gap-1.5">
                    <Show when={item().status === "error"}>
                      <Button class={rowAction} type="button" onClick={() => retry(item().id)}>
                        重试
                      </Button>
                    </Show>
                    <Button
                      class={rowAction}
                      type="button"
                      aria-label="移除"
                      disabled={isBusy(item().status)}
                      onClick={() => removeItem(item().id)}
                    >
                      移除
                    </Button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
        </div>

        <div class="grid min-w-0 content-start gap-3.5">
          <div class={`${cardCls} grid gap-3.5 p-3.5`}>
          <div class="grid grid-cols-2 gap-3 max-[767px]:grid-cols-1">
              <ChoiceSelect
                label="存储位置"
                placeholder={loadingStorages() ? "正在加载存储…" : "选择存储位置"}
                options={storages().map((item) => ({ value: item.id, label: item.name }))}
                value={storage()}
                disabled={running() || !storages().length}
                onChange={(value) => {
                  if (storages().some((item) => item.id === value)) setStorage(value);
                }}
              />
              <ChoiceSelect
                label="相册"
                placeholder="请选择相册"
                options={props.albums.map((item) => ({ value: item.album_value, label: item.name }))}
                value={album()}
                disabled={saving() || (running() && batch())}
                onChange={setAlbum}
              />
          </div>
          <Show when={!loadingStorages() && !storages().length}>
            <p class="m-0 text-xs text-muted-foreground">
              {storageLoadFailed() ? "无法加载存储列表。" : "暂无可用存储，"}
              <Show when={storageLoadFailed()} fallback={<a class="underline underline-offset-2" href="/admin/storage">前往存储管理添加或启用存储</a>}>
                <Button class={rowAction} onClick={loadStorages}>重试</Button>
              </Show>
            </p>
          </Show>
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
              <Input
                class={inputCls}
                type="text"
                value={title()}
                onValueChange={setTitle}
              />
            </label>
            <label class="grid gap-1.5 text-sm font-medium text-foreground">
              描述
              <Textarea
                class={`${inputCls} h-auto resize-y py-2 leading-5`}
                rows={3}
                value={detail()}
                onValueChange={setDetail}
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
            <div class={`${cardCls} grid gap-3 p-3.5`}>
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

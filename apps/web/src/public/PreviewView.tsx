import { ChevronLeft, ChevronRight, Image, Smartphone, Square, Target } from "@lucide/solid";
import { CopyIcon, DownloadIcon, LinkIcon, MaximizeIcon, XIcon } from "@picimpact/utils/icons";
import { Button } from "@ui-sdk/solid/button";
import { toast } from "../notifications";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { albumHref, exifField, formatExifDateTime, labelsOf } from "../admin/shared";
import { BlurhashImage } from "../components/BlurhashImage";
import { IconButton, IconTooltip } from "../components/IconTooltip";
import { mergeProcessing, photoProcessingLabel, useProcessingPolling } from "../media-client";
import { closePreview, navigate } from "../router";
import { readBlobWithProgress } from "../transfer-progress";
import type { PublicImage, PublicImageDetail, PublicImagePage } from "../types";
import { PreviewAnalysis } from "./PreviewAnalysis";
import { PreviewOriginal } from "./PreviewOriginal";
import { PreviewProgress } from "./PreviewProgress";
import { PreviewZoom } from "./PreviewZoom";
import "./preview.css";

const previewHref = (id: string) => `/preview/${encodeURIComponent(id)}`;
const photoTitle = (photo: PublicImage) => photo.title || photo.image_name || "未命名照片";
const photoAspect = (photo?: PublicImage) => photo && photo.width > 0 && photo.height > 0 ? `${photo.width / photo.height}` : undefined;
const photoVideo = (photo?: PublicImage) => photo?.video_url || (photo?.type === 2 && !photo.media_managed ? photo.url : null);
const photoStill = (photo?: PublicImage) => {
  if (!photo) return null;
  const video = photoVideo(photo);
  const source = photo.preview_url || (photo.type !== 2 || photo.url !== video ? photo.url : null);
  return source && source !== video ? source : null;
};
const photoOriginal = (photo?: PublicImage) => photo?.url === photoVideo(photo) ? null : photo?.url;
const isLivePhoto = (photo: PublicImage) => Boolean(photoOriginal(photo) && photoVideo(photo));

const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const applePhotosHref = (id: string) => `picimpact://live-photo?url=${encodeURIComponent(new URL(previewHref(id), location.origin).href)}`;

async function copy(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label}已复制`);
  } catch {
    toast.error(`无法复制${label}`);
  }
}

async function downloadPhoto(photo: PublicImage, onProgress: (progress: number | null) => void) {
  try {
    const endpoint = `/api/public/download/${encodeURIComponent(photo.id)}`;
    let query = "";
    let blob: Blob | undefined;
    let filename = photo.image_name || "download";
    if (!photo.media_managed) {
      const configResponse = await fetch("/api/public/download/config");
      const { data } = configResponse.ok ? await configResponse.json() as {
        data?: { s3DirectDownload?: boolean; r2DirectDownload?: boolean; driver?: string; directDownloadIds?: string[] };
      } : {};
      const photoUrl = new URL(photo.url ?? photo.video_url ?? "", location.origin);
      const storage = photo.storage_id || (photoUrl.pathname.startsWith("/api/storage/") && photoUrl.searchParams.get("storage")) || data?.driver || "r2";
      query = `?storage=${encodeURIComponent(storage)}`;
      if (storage === "s3" ? data?.s3DirectDownload : storage === "r2" ? data?.r2DirectDownload : data?.directDownloadIds?.includes(storage)) {
        try {
          const flags = await fetch(`${endpoint}/presigned${query}`);
          if (!flags.ok) throw new Error();
          const { data: signed } = await flags.json() as { data: { url: string; filename?: string } };
          blob = await readBlobWithProgress(await fetch(signed.url), onProgress);
          filename = signed.filename || filename;
        } catch {
          onProgress(null);
        }
      }
    }
    if (!blob) {
      const response = await fetch(`${endpoint}${query}`);
      const disposition = response.headers.get("content-disposition");
      const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
      filename = disposition?.match(/filename="([^"]+)"/)?.[1] || filename;
      if (encoded) {
        try { filename = decodeURIComponent(encoded); } catch {}
      }
      blob = await readBlobWithProgress(response, onProgress);
    }
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch {
    toast.error("下载失败，请重试");
  }
}

export function PublicPreview(props: {
  id: string;
  album?: string;
  closeHref?: string;
  feed?: PublicImagePage;
  loadingMore?: boolean;
  loadMore?: () => Promise<string | undefined>;
}) {
  const [remote, setRemote] = createSignal<PublicImageDetail>();
  const [error, setError] = createSignal(false);
  const [attempt, setAttempt] = createSignal(0);
  const [zoom, setZoom] = createSignal(false);
  const [playing, setPlaying] = createSignal(false);
  const [strip, setStrip] = createSignal<HTMLDivElement>();
  const [closeButton, setCloseButton] = createSignal<HTMLButtonElement>();
  const [mediaError, setMediaError] = createSignal(false);
  const [displayed, setDisplayed] = createSignal<{ id: string; source: string; original?: string }>();
  const [visiblePhoto, setVisiblePhoto] = createSignal<PublicImage>();
  const [outgoingPhoto, setOutgoingPhoto] = createSignal<PublicImage>();
  const [visibleAspect, setVisibleAspect] = createSignal<string>();
  const [downloadProgress, setDownloadProgress] = createSignal<number | null>();
  let start: { x: number; y: number } | undefined;
  let fade: Animation | undefined;
  let revealAfterFade: (() => void) | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; fade?.cancel(); });

  const startDownload = async (item: PublicImage) => {
    if (downloadProgress() !== undefined) return;
    setDownloadProgress(null);
    try {
      await downloadPhoto(item, setDownloadProgress);
    } finally {
      setDownloadProgress(undefined);
    }
  };

  const galleryThumbs = createMemo(() => (props.feed?.data ?? []).map((item) => ({
    id: item.id, title: photoTitle(item), blurhash: item.blurhash,
    preview_url: item.preview_url === item.url || item.preview_url === item.video_url ? null : item.preview_url,
  })));
  const galleryDetail = createMemo<PublicImageDetail | undefined>(() => {
    const feed = props.feed;
    if (!feed) return;
    const index = feed.data.findIndex((item) => item.id === props.id);
    if (index < 0) return;
    return {
      data: feed.data[index],
      neighbors: { previous: feed.data[index - 1] ?? null, next: feed.data[index + 1] ?? null },
      window: { index, total: feed.total, items: galleryThumbs().slice(Math.max(0, index - 4), index + 5) },
    };
  });
  const detail = () => galleryDetail() ?? remote();
  const photo = () => detail()?.data;
  const current = () => photo()?.id === props.id ? photo() : undefined;
  const frames = createMemo(() => {
    const photos = [current(), visiblePhoto(), outgoingPhoto()].filter((item): item is PublicImage => Boolean(item));
    return photos.filter((item, index) => photos.findIndex(({ id }) => id === item.id) === index);
  });
  function showFrame(item: PublicImage, frame: HTMLDivElement, aspect?: string) {
    if (item.id !== props.id) return;
    const previous = visiblePhoto();
    if (previous?.id === item.id) {
      setVisibleAspect(aspect);
      return;
    }
    if (fade) {
      revealAfterFade = () => { if (frame.isConnected) showFrame(item, frame, aspect); };
      return;
    }
    setVisibleAspect(aspect);
    setOutgoingPhoto(previous);
    setVisiblePhoto(item);
    if (!previous) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation = frame.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reduced ? 100 : 180,
      easing: "cubic-bezier(0.22, 1, 0.36, 1)",
      fill: "backwards",
    });
    fade = animation;
    animation.onfinish = () => {
      if (fade !== animation) return;
      fade = undefined;
      const reveal = revealAfterFade;
      revealAfterFade = undefined;
      setOutgoingPhoto(undefined);
      reveal?.();
    };
  }

  const activeThumb = () => detail()?.window.items.find((item) => item.id === props.id);
  const previous = () => detail()?.neighbors.previous?.id;
  const next = () => detail()?.neighbors.next?.id;
  const move = (id: string | undefined) => {
    if (!id || id === props.id) return;
    navigate(previewHref(id));
  };
  const canNext = () => next() || (galleryDetail() && props.loadMore);
  const moveNext = () => {
    if (!current()) return;
    if (next()) { move(next()); return; }
    if (props.loadingMore) return;
    const id = props.id;
    if (galleryDetail()) void props.loadMore?.().then((loaded) => {
      if (!disposed && props.id === id) move(loaded);
    });
  };
  const close = () => closePreview(props.closeHref ?? albumHref(photo()?.album_value ?? "/"));
  const video = () => photoVideo(current());
  const still = () => photoStill(current());
  const original = () => photoOriginal(current());
  const reusableOriginal = () => {
    const loaded = displayed();
    return loaded?.id === props.id && loaded.original === original() ? loaded.source : original();
  };
  const analysisSource = () => {
    const loaded = displayed();
    return loaded && loaded.id === props.id && current() ? loaded.source : null;
  };

  useProcessingPolling(() => !galleryDetail() && current() ? [current()!] : [], true, (patches) => {
    setRemote((value) => value ? { ...value, data: mergeProcessing(value.data, patches) } : value);
  });

  createEffect(() => [props.id, props.album, attempt(), Boolean(galleryDetail())] as const, ([id, album, , inFeed]) => {
    setError(false);
    setZoom(false);
    setPlaying(false);
    setMediaError(false);
    setDisplayed(undefined);
    if (inFeed) { setRemote(undefined); return; }
    const controller = new AbortController();
    const query = album === undefined ? "" : `?album=${encodeURIComponent(album)}`;
    void fetch(`/api/public/images/${encodeURIComponent(id)}${query}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const data = await response.json() as PublicImageDetail;
        if (!controller.signal.aborted) setRemote(data);
      }).catch(() => {
        if (controller.signal.aborted) return;
        fade?.cancel();
        fade = undefined;
        revealAfterFade = undefined;
        setOutgoingPhoto(undefined);
        setVisiblePhoto(undefined);
        setVisibleAspect(undefined);
        setError(true);
      });
    return () => controller.abort();
  });

  createEffect(() => [strip(), detail(), props.id] as const, ([element]) => {
    if (!element) return;
    const frame = requestAnimationFrame(() => {
      const selected = element.querySelector<HTMLElement>("[aria-current='true']");
      if (selected) element.scrollLeft = selected.offsetLeft - (element.clientWidth - selected.offsetWidth) / 2;
    });
    return () => cancelAnimationFrame(frame);
  });

  createEffect(closeButton, (button) => {
    if (!button) return;
    const opener = document.activeElement;
    button.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (zoom() || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape") { event.preventDefault(); close(); }
      else if (event.target instanceof Element && !event.target.closest("video, input, textarea, [contenteditable]")) {
        if (event.key === "ArrowLeft" && previous() && current()) { event.preventDefault(); move(previous()); }
        if (event.key === "ArrowRight" && canNext() && current()) { event.preventDefault(); moveNext(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  });

  return (
    <main class={`photo-preview${props.album === undefined ? "" : " preview-overlay"}`} aria-label="照片预览">
      <div class="preview-layout">
        <div class="preview-toolbar">
          <div class="preview-actions" role="group" aria-label="照片操作">
            <Show when={current()}>{(item) => (
              <>
                <Show when={item().url || item().video_url}>{(source) => (
                  <IconButton class="preview-icon" type="button" data-animated-icon-trigger="" aria-label="复制文件链接" onClick={() => copy(new URL(source(), location.origin).href, "文件链接")}><CopyIcon /></IconButton>
                )}</Show>
                <IconButton class="preview-icon" type="button" data-animated-icon-trigger="" aria-label="复制分享链接" onClick={() => copy(new URL(previewHref(item().id), location.origin).href, "分享链接")}><LinkIcon /></IconButton>
                <Show when={item().url || item().video_url}>
                  <Show when={isLivePhoto(item())} fallback={
                    <IconButton class="preview-icon" type="button" data-animated-icon-trigger="" aria-label="下载原文件"
                      disabled={downloadProgress() !== undefined} pendingAnnouncement="" onClick={() => startDownload(item())}>
                      <DownloadIcon />
                    </IconButton>
                  }>
                    <IconTooltip label="下载 Live Photo ZIP" render={(trigger) => (
                      <a {...trigger} class="preview-icon" data-animated-icon-trigger="" aria-label="下载 Live Photo ZIP" download
                        href={`/api/live-photos/${encodeURIComponent(item().id)}/zip`}><DownloadIcon /></a>
                    )} />
                    <Show when={isAppleMobile()}>
                      <IconTooltip label="存回苹果相册（需要 PicImpact iOS 客户端）" render={(trigger) => (
                        <a {...trigger} class="preview-icon" aria-label="存回苹果相册（需要 PicImpact iOS 客户端）"
                          href={applePhotosHref(item().id)}><Smartphone aria-hidden="true" /></a>
                      )} />
                    </Show>
                  </Show>
                </Show>
                <Show when={still() || original()}>
                  <IconButton class="preview-icon" type="button" data-animated-icon-trigger="" aria-label="全屏缩放" onClick={() => setZoom(true)}><MaximizeIcon /></IconButton>
                </Show>
              </>
            )}</Show>
            <IconButton class="preview-icon preview-close" type="button" data-animated-icon-trigger="" ref={setCloseButton} aria-label="关闭预览" onClick={close}><XIcon /></IconButton>
          </div>
          <Show when={downloadProgress() !== undefined}>
            <PreviewProgress class="preview-download-progress" value={downloadProgress() ?? null} label="正在下载原文件…" />
          </Show>
        </div>
        <section class="preview-viewer" aria-label="相册照片" aria-busy={!current() && !error() ? "true" : "false"}>
          <div class="preview-stage" style={{ "--preview-media-aspect": visibleAspect() ?? photoAspect(current()) }}
            onTouchStart={(event) => { const point = event.touches[0]; start = event.touches.length === 1 && !(event.target instanceof Element && event.target.closest("video,button")) ? { x: point.clientX, y: point.clientY } : undefined; }}
            onTouchCancel={() => { start = undefined; }}
            onTouchEnd={(event) => {
              if (!start) return;
              const point = event.changedTouches[0];
              const x = point.clientX - start.x;
              const y = point.clientY - start.y;
              start = undefined;
              if (current() && Math.abs(x) > 40 && Math.abs(x) > Math.abs(y) * 1.5) {
                if (x < 0) moveNext();
                else move(previous());
              }
            }}>
            <Show when={!error()} fallback={<div class="preview-message"><strong>无法加载照片</strong><button type="button" class="action-outline" onClick={() => setAttempt((value) => value + 1)}>重试</button></div>}>
              <Show when={!visiblePhoto() && !current()}>
                <div class="preview-image-placeholder" aria-hidden="true"><Image strokeWidth={1.7} /></div>
                <Show when={activeThumb()}>{(thumb) =>
                  <BlurhashImage class="preview-media" src={thumb().preview_url} blurhash={thumb().blurhash} fit="contain" loading="eager" />
                }</Show>
                <PreviewProgress class="preview-metadata-progress" value={null} label="正在加载照片信息…" />
              </Show>
              <For each={frames()} keyed={(item) => item.id}>{(item) => (
                <PreviewSlide photo={item()} requested={props.id === item().id}
                  phase={visiblePhoto()?.id === item().id ? "visible" : outgoingPhoto()?.id === item().id ? "outgoing" : visiblePhoto() ? "pending" : "initial"}
                  onReady={showFrame}
                  onPlaying={(value) => { if (props.id === item().id) setPlaying(value); }}
                  onMediaError={(value) => { if (props.id === item().id) setMediaError(value); }}
                  onDisplayed={(source, original) => {
                    if (props.id === item().id) setDisplayed(source ? { id: item().id, source, original } : undefined);
                  }} />
              )}</For>
            </Show>
            <Show when={current() && !error()}>
              <div class="preview-navigation">
                <Show when={previous()}><button class="preview-icon preview-arrow preview-previous" type="button" aria-label="上一张" onClick={() => move(previous())}><ChevronLeft strokeWidth={1.7} aria-hidden="true" /></button></Show>
                <Show when={canNext()}><button class="preview-icon preview-arrow preview-next" type="button" aria-label="下一张" aria-disabled={!next() && props.loadingMore ? "true" : undefined} onClick={moveNext}><ChevronRight strokeWidth={1.7} aria-hidden="true" /></button></Show>
              </div>
            </Show>
          </div>
          <Show when={(detail()?.window.total ?? 0) > 1 && !error()}>
            <nav class="preview-filmstrip" aria-label="相册缩略图">
              <div class="preview-thumbs" ref={setStrip}>
                <For each={detail()?.window.items}>{(item) => (
                  <a class="preview-thumb" href={previewHref(item.id)} aria-current={item.id === props.id ? "true" : undefined} aria-label={`查看${item.title || "照片"}`}
                    onClick={(event) => {
                      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                      event.preventDefault();
                      move(item.id);
                    }}>
                    <BlurhashImage class="size-full" src={item.preview_url} blurhash={item.blurhash} />
                  </a>
                )}</For>
              </div>
              <span class="preview-count">{current() ? `${detail()!.window.index + 1} / ${detail()!.window.total}` : "…"}</span>
            </nav>
          </Show>
        </section>
        <aside class="preview-inspector" aria-label="照片信息">
          <Show when={current()} fallback={<Show when={!error()}>
            <div class="preview-inspector-placeholder" aria-hidden="true"><span /><span /><span /><span /></div>
          </Show>}>{(item) => (
            <>
              <PreviewFacts photo={item()} source={analysisSource()}
                analysisVisible={Boolean(video() ? !playing() && still() : original() || still())}
                mediaError={mediaError()} />
              <Show when={zoom() && (original() || still())}>
                {(source) => <PreviewZoom title={photoTitle(item())} source={reusableOriginal() || source()} fallback={still()} onClose={() => setZoom(false)} />}
              </Show>
            </>
          )}</Show>
        </aside>
      </div>
    </main>
  );
}

function PreviewSlide(props: {
  photo: PublicImage;
  requested: boolean;
  phase: "visible" | "outgoing" | "pending" | "initial";
  onReady: (item: PublicImage, frame: HTMLDivElement, aspect?: string) => void;
  onDisplayed: (source?: string, original?: string) => void;
  onMediaError: (value: boolean) => void;
  onPlaying: (value: boolean) => void;
}) {
  const [ready, setReady] = createSignal(false);
  const [playLive, setPlayLive] = createSignal(false);
  const [playing, setPlaying] = createSignal(false);
  const [error, setError] = createSignal(false);
  const [liveError, setLiveError] = createSignal(false);
  const [videoElement, setVideoElement] = createSignal<HTMLVideoElement>();
  const [measuredAspect, setMeasuredAspect] = createSignal<string>();
  const [displayed, setDisplayed] = createSignal<{ source: string; original?: string }>();
  let frame!: HTMLDivElement;
  const video = () => photoVideo(props.photo);
  const still = () => photoStill(props.photo);
  const original = () => photoOriginal(props.photo);
  const aspect = () => measuredAspect() ?? photoAspect(props.photo);
  const missing = () => !still() && !video() && !original();

  function mediaReady(width: number, height: number) {
    if (width > 0 && height > 0) setMeasuredAspect(`${width / height}`);
    setReady(true);
  }

  function imageReady(image: HTMLImageElement) {
    mediaReady(image.naturalWidth, image.naturalHeight);
  }

  function fail() {
    setDisplayed(undefined);
    setError(true);
  }

  function stopLive() {
    videoElement()?.pause();
    setPlayLive(false);
    setPlaying(false);
  }

  function failLive() {
    stopLive();
    setLiveError(true);
  }

  createEffect(() => props.requested && playLive() && videoElement(), (element) => {
    if (!element) return;
    let active = true;
    void element.play().catch(() => { if (active) failLive(); });
    return () => { active = false; };
  });

  createEffect(() => [props.requested, ready() || error() || missing(), aspect(), playing(), error(), displayed()] as const,
    ([requested, canReveal, ratio, isPlaying, failed, loaded]) => {
      if (!requested) { stopLive(); return; }
      props.onPlaying(isPlaying);
      props.onMediaError(failed);
      props.onDisplayed(loaded?.source, loaded?.original);
      if (canReveal) props.onReady(props.photo, frame, ratio);
    });

  return (
    <div ref={frame} class="preview-slide" data-phase={props.phase}
      inert={props.phase === "pending" || props.phase === "outgoing"}
      style={{ "--preview-media-aspect": aspect() }}>
      <Show when={!video() || still()}>
        <Show when={original()} keyed fallback={
          <BlurhashImage class="preview-media" src={still()} blurhash={props.photo.blurhash} alt={photoTitle(props.photo)}
            fit="contain" loading="eager" fadeIn={false} onLoad={(source, image) => { setDisplayed({ source }); imageReady(image); }} onError={fail} />
        }>
          {(source) => <PreviewOriginal source={source} fallback={still()} blurhash={props.photo.blurhash} alt={photoTitle(props.photo)}
            onPreviewLoad={imageReady}
            onLoad={(loaded, isOriginal, image) => { setDisplayed({ source: loaded, original: isOriginal ? source : undefined }); imageReady(image); }}
            onError={fail} />}
        </Show>
      </Show>
      <Show when={(!still() || (props.requested && playLive())) && video()} keyed>
        {(src) => <video ref={setVideoElement} class="preview-media" src={src} preload="auto" controls={!still()}
          playsinline muted={Boolean(still())} aria-hidden={still() ? "true" : undefined}
          style={{ visibility: still() && !playing() ? "hidden" : undefined, "pointer-events": still() ? "none" : undefined }}
          onPlaying={() => { if (still()) setPlaying(true); }}
          onEnded={() => { if (still()) stopLive(); }}
          onLoadedData={({ currentTarget }) => { if (!still()) mediaReady(currentTarget.videoWidth, currentTarget.videoHeight); }}
          onError={() => still() ? failLive() : fail()} />}
      </Show>
      <Show when={error() || liveError() || missing()}>
        <span class="preview-status" role="status">{error() ? "无法预览此媒体，可尝试下载原文件" : liveError() ? "无法播放 Live Photo" : photoProcessingLabel(props.photo.processing_status) || "暂无可预览的媒体"}</span>
      </Show>
      <Show when={video() && still()}>
        <div class="preview-live-controls">
          <button class="preview-live" type="button" aria-label={playLive() ? "停止播放 Live Photo" : "播放 Live Photo"}
            onClick={() => {
              if (playLive()) stopLive();
              else { setLiveError(false); setPlayLive(true); }
            }}>
            <Show when={playLive()} fallback={<Target size={16} aria-hidden="true" />}>
              <Square size={16} aria-hidden="true" />
            </Show>
            Live
          </button>
        </div>
      </Show>
    </div>
  );
}

function PreviewFacts(props: { photo: PublicImage; source: string | null; analysisVisible: boolean; mediaError: boolean }) {
  const exif = (key: string) => exifField(props.photo, key);
  const groups = () => {
    const { width, height, album_name, album_license } = props.photo;
    const date = exif("dateTime");
    return {
      basic: [["名称", photoTitle(props.photo)], ["尺寸", width && height ? `${width} × ${height}` : null], ["像素", width && height ? `${(width * height / 1_000_000).toFixed(1)} MP` : null], ["拍摄时间", date && formatExifDateTime(date)], ["色彩空间", exif("color_space")], ["相册", album_name], ["许可协议", album_license]],
      capture: [["焦段", exif("focal_length")], ["光圈", exif("f_number")], ["快门", exif("exposure_time")], ["ISO", exif("iso_speed_rating")]],
      gear: [["相机", [exif("make"), exif("model")].filter(Boolean).join(" ")], ["镜头", exif("lens_model")]],
      mode: [["曝光程序", exif("exposure_program")], ["曝光模式", exif("exposure_mode")], ["白平衡", exif("white_balance")]],
      technical: [["位深", exif("bits")], ["CFA 阵列", exif("cfa_pattern")]],
    };
  };
  return (
    <div class="preview-facts">
      <FactGroup title="基本信息" rows={groups().basic} />
      <FactGroup title="拍摄参数" rows={groups().capture} compact />
      <Show when={props.analysisVisible}>
        <PreviewAnalysis source={props.source} mediaError={props.mediaError} />
      </Show>
      <FactGroup title="设备信息" rows={groups().gear} />
      <FactGroup title="拍摄模式" rows={groups().mode} />
      <FactGroup title="技术参数" rows={groups().technical} />
      <Show when={labelsOf(props.photo).length > 0}>
        <section><h2 class="preview-section-title">标签</h2><ul class="preview-tags"><For each={labelsOf(props.photo)}>{(label) => <li>{label}</li>}</For></ul></section>
      </Show>
      <Show when={props.photo.detail}><p class="preview-description">{props.photo.detail}</p></Show>
      <Show when={props.photo.exif && Object.keys(props.photo.exif).length > 0}>
        <Button class="preview-copy-exif" type="button" data-animated-icon-trigger="" onClick={() => copy(JSON.stringify(props.photo.exif, null, 2), "EXIF")}><CopyIcon />复制 EXIF</Button>
      </Show>
    </div>
  );
}

function FactGroup(props: { title: string; rows: Array<Array<string | null | undefined>>; compact?: boolean }) {
  const rows = () => props.rows.filter(([, value]) => value);
  return <Show when={rows().length}>
    <section>
      <h2 class="preview-section-title">{props.title}</h2>
      <dl class={props.compact ? "preview-params" : "preview-fact-rows"}>
        <For each={rows()}>{([label, value]) => <div><dt>{label}</dt><dd>{value}</dd></div>}</For>
      </dl>
    </section>
  </Show>;
}

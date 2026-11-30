import { animate } from "motion";
import { For, Show, createEffect, createSignal, onCleanup } from "solid-js";

import { albumHref, exifField, labelsOf } from "../admin/shared";
import { getJson } from "../api";
import { BlurhashImage } from "../components/BlurhashImage";
import { mergeProcessing, photoDetailSource, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import { closePreview, navigate } from "../router";
import type { PublicImageDetail } from "../types";

const accentCls = "text-gallery-primary";
const lineCls = "border-gallery-border";
const mutedCls = "text-gallery-muted";

/* 头部固定三栏：加载期间左/右栏不因中栏内容增减而跳位 */
const headerGridCls =
  "grid min-h-12 grid-cols-[1fr_auto_1fr] items-center gap-3 px-[4vw] max-[760px]:px-[5vw]";
/* 与正文 main 同构的栅格，加载骨架按最终布局占位，内容就绪后元素不再跳动 */
const mainGridCls =
  "grid min-h-[calc(100dvh-48px)] grid-cols-[minmax(0,2fr)_minmax(280px,1fr)] max-[1100px]:grid-cols-[minmax(0,1fr)_320px] max-[760px]:block";
const stageCls =
  "relative grid min-h-[90vh] place-items-center px-[6vw] py-[34px] max-[760px]:min-h-[56dvh] max-[760px]:px-[5vw] max-[760px]:py-[18px]";
const asideCls = `grid content-start gap-[22px] border-l px-[34px] pt-[58px] pb-12 ${lineCls} max-[760px]:border-l-0 max-[760px]:border-t max-[760px]:px-[5vw] max-[760px]:pt-[30px] max-[760px]:pb-[52px]`;

/* 图片高度与 48px 头部 + 34px 上下留白相加恰好占满一屏，页面不再溢出滚动 */
const mediaCls = "block h-[calc(100dvh-116px)] w-full bg-gallery-accent max-[760px]:h-[56dvh]";

export function PublicPreview(props: { id: string; overlay: boolean }) {
  const [detail, setDetail] = createSignal<PublicImageDetail | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);
  const [downloading, setDownloading] = createSignal(false);
  const [downloadError, setDownloadError] = createSignal<string | null>(null);
  const [failedSource, setFailedSource] = createSignal<string | null>(null);
  const [failedFallback, setFailedFallback] = createSignal<string | null>(null);
  const [playLivePhoto, setPlayLivePhoto] = createSignal(false);

  useProcessingPolling(() => {
    const photo = detail()?.data;
    return photo ? [photo] : [];
  }, true, (patches) => {
    if (patches.size) setDetail((current) => current ? { ...current, data: mergeProcessing(current.data, patches) } : current);
  });

  // 快速切换上一张/下一张时丢弃过期响应，避免旧数据覆盖新照片
  let requestSeq = 0;

  async function load() {
    const requestToken = ++requestSeq;
    setLoading(true);
    setError(null);
    try {
      const response = await getJson<PublicImageDetail>(
        `/api/public/images/${encodeURIComponent(props.id)}`,
      );
      // 快速切换上一张/下一张时丢弃过期响应，避免旧数据覆盖新照片
      if (requestToken !== requestSeq) return;
      setDetail(response);
    } catch (cause) {
      if (requestToken !== requestSeq) return;
      setError(cause instanceof Error ? cause.message : "图片不存在");
    } finally {
      if (requestToken === requestSeq) setLoading(false);
    }
  }

  createEffect(
    () => props.id,
    () => {
      setFailedSource(null);
      setFailedFallback(null);
      setPlayLivePhoto(false);
      void load();
    },
  );

  createEffect(
    () => true,
    () => {
      if (props.overlay) {
        animate(".preview-overlay", { opacity: [0, 1] }, { duration: 0.25 });
      }
    },
  );

  createEffect(
    () => detail(),
    () => {
      const handleKeyDown = (event: KeyboardEvent) => {
        const current = detail();
        if (!current) return;
        if (event.key === "Escape") {
          if (props.overlay) {
            closePreview();
          } else {
            navigate(albumHref(current.data.album_value ?? "/"));
          }
        } else if (event.key === "ArrowLeft" && current.neighbors.previous) {
          navigate(`/preview/${encodeURIComponent(current.neighbors.previous.id)}`);
        } else if (event.key === "ArrowRight" && current.neighbors.next) {
          navigate(`/preview/${encodeURIComponent(current.neighbors.next.id)}`);
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      onCleanup(() => window.removeEventListener("keydown", handleKeyDown));
    },
  );

  // 对齐 v3 direct-download 业务：按存储开关决定走预签名直链还是服务端代理。
  const handleDownload = async () => {
    const current = detail();
    if (!current?.data.url || downloading()) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const configResponse = await fetch("/api/public/download/config");
      const config = (
        configResponse.ok ? await configResponse.json().catch(() => null) : null
      ) as DownloadConfig | null;
      const storageType =
        storageProviderFromUrl(current.data.url) ||
        (typeof config?.data?.driver === "string" && config.data.driver
          ? config.data.driver
          : "r2");
      const directDownload =
        storageType === "s3"
          ? Boolean(config?.data?.s3DirectDownload)
          : Boolean(config?.data?.r2DirectDownload);

      let blob: Blob | null = null;
      let filename = "download.jpg";

      if (directDownload) {
        // 直链模式：服务端发预签名 URL，浏览器直接拉对象存储；失败回落代理下载。
        try {
          const presignedResponse = await fetch(
            `/api/public/download/${encodeURIComponent(current.data.id)}/presigned?storage=${storageType}`,
          );
          if (!presignedResponse.ok) throw new Error("presigned request failed");
          const presigned = (await presignedResponse.json()) as {
            data?: { url?: string; filename?: string };
          };
          const data = presigned?.data;
          if (!data?.url) throw new Error("presigned response missing url");
          const objectResponse = await fetch(data.url);
          if (!objectResponse.ok) throw new Error("object fetch failed");
          blob = await objectResponse.blob();
          if (data.filename) filename = data.filename;
        } catch {
          blob = null;
        }
      }

      if (!blob) {
        const proxyResponse = await fetch(
          `/api/public/download/${encodeURIComponent(current.data.id)}?storage=${storageType}`,
        );
        if (!proxyResponse.ok) throw new Error("download request failed");
        const disposition = proxyResponse.headers.get("content-disposition");
        const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/);
        const plain = disposition?.match(/filename="([^"]+)"/);
        if (encoded) {
          try {
            filename = decodeURIComponent(encoded[1]);
          } catch {
            filename = encoded[1];
          }
        } else if (plain) {
          filename = plain[1];
        }
        blob = await proxyResponse.blob();
      }

      const objectUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(objectUrl);
    } catch {
      setDownloadError("下载失败，请重试");
      window.open(current?.data.url ?? "", "_blank");
    } finally {
      setDownloading(false);
    }
  };

  const backHref = () => albumHref(detail()?.data.album_value ?? "/");

  return (
    <div
      class={`preview-shell ${
        props.overlay
          ? "preview-overlay fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-gallery-bg text-gallery-ink"
          : "min-h-dvh bg-gallery-bg text-gallery-ink"
      }`}
    >
      <header class={`${headerGridCls} border-b ${lineCls} ${mutedCls}`}>
        <div class="justify-self-start">
          <Show
            when={props.overlay}
            fallback={
              <a
                class={`inline-flex cursor-pointer items-center gap-2 border-0 bg-none p-0 text-[0.78rem] no-underline transition-colors hover:text-gallery-primary ${accentCls}`}
                href={backHref()}
                aria-label="返回图库"
              >
                <span class="text-[1.45rem] leading-none">× </span>
                <span class="max-[760px]:hidden">返回图库</span>
              </a>
            }
          >
            <button
              class={`inline-flex cursor-pointer items-center gap-2 border-0 bg-none p-0 text-[0.78rem] transition-colors hover:text-gallery-primary ${accentCls}`}
              type="button"
              onClick={closePreview}
              aria-label="返回图库"
            >
              <span class="text-[1.45rem] leading-none">× </span>
              <span class="max-[760px]:hidden">返回图库</span>
            </button>
          </Show>
        </div>
                <span class="max-w-[40vw] truncate text-[0.78rem] text-gallery-ink">
                  {detail()?.data.album_name}
                </span>
        <div class="flex items-center justify-self-end gap-3">
          <Show when={downloadError()}>
            <span class={`text-[0.74rem] ${accentCls}`} role="alert">
              {downloadError()}
            </span>
          </Show>
          <Show when={detail()?.data.media_managed && (detail()?.data.url || detail()?.data.video_url)}>
            <a
              class="cursor-pointer text-[0.78rem] text-inherit no-underline transition-colors hover:text-gallery-primary"
              href={`/api/public/download/${encodeURIComponent(props.id)}`}
              download={detail()?.data.image_name ?? ""}
            >
              {detail()?.data.url ? "下载原图" : "下载原视频"}
            </a>
          </Show>
          <Show when={!detail()?.data.media_managed && detail()?.data.url}>
            <button
              class="cursor-pointer border-0 bg-none p-0 font-[inherit] text-[0.78rem] text-inherit transition-colors hover:text-gallery-primary disabled:cursor-default disabled:opacity-60"
              type="button"
              disabled={downloading()}
              onClick={() => void handleDownload()}
            >
              {downloading() ? "下载中…" : "下载原图"}
            </button>
          </Show>
          <Show when={detail()?.data.album_license}>
            {(license) => (
              <span class="max-w-[40vw] truncate text-[0.72rem] text-gallery-muted">{license()}</span>
            )}
          </Show>
        </div>
      </header>
      <Show when={loading()}>
        <div class={mainGridCls} aria-hidden="true">
          <section class={stageCls}>
            <div class={`w-full animate-pulse rounded-lg bg-gallery-ink/5 ${mediaCls}`} />
          </section>
          <aside class={asideCls}>
            <div class="mt-2 h-3 w-24 animate-pulse rounded-full bg-gallery-ink/10" />
            <div class="h-9 w-3/4 animate-pulse rounded-lg bg-gallery-ink/10" />
            <div class="mt-2 grid gap-2.5">
              <div class="h-3 w-2/5 animate-pulse rounded-full bg-gallery-ink/10" />
              <div class="h-3 w-3/5 animate-pulse rounded-full bg-gallery-ink/10" />
              <div class="h-3 w-1/3 animate-pulse rounded-full bg-gallery-ink/10" />
            </div>
          </aside>
        </div>
      </Show>
      <Show when={!loading() && error()}>
        <div class="grid min-h-[calc(100dvh-48px)] content-center place-items-center gap-3 text-center">
          <h1 class="m-0 text-[clamp(2rem,5vw,3.75rem)] font-semibold leading-none tracking-[-0.06em] text-gallery-ink [overflow-wrap:anywhere]">
            找不到这张照片
          </h1>
          <p class={`m-0 ${mutedCls}`}>{error()}</p>
          <a
            class="inline-flex cursor-pointer items-center rounded-full bg-gallery-ink px-[17px] py-2.5 text-gallery-bg transition-transform hover:-translate-y-px active:scale-[0.98]"
            href="/"
          >
            返回图库
          </a>
        </div>
      </Show>
      <Show when={!loading() && detail()}>
        {(payload) => {
          const current = () => payload().data;
          const primarySource = () => photoDetailSource(current());
          const source = () => {
            const primary = primarySource();
            const fallback = photoPreviewSource(current());
            if (primary !== failedSource()) return primary;
            return fallback && fallback !== primary && fallback !== failedFallback() ? fallback : null;
          };
          const live = () => current().media_managed && current().url && current().video_url;
          const poster = () => {
            const preview = photoPreviewSource(current());
            return preview === current().video_url ? undefined : preview ?? undefined;
          };
          return (
            <main class={mainGridCls}>
              <section class={stageCls}>
                <Show
                  when={current().type !== 2 || (live() && !playLivePhoto())}
                  fallback={
                    <video
                      class="block h-[calc(100dvh-116px)] w-full object-contain max-[760px]:h-[56dvh]"
                      src={current().video_url ?? current().url ?? ""}
                      poster={poster()}
                      controls
                      autoplay
                      muted
                      loop
                    />
                  }
                >
                  <BlurhashImage
                    class={mediaCls}
                    src={source()}
                    blurhash={current().blurhash}
                    fit="contain"
                    loading="eager"
                    alt={current().title ?? current().image_name ?? ""}
                    onError={() => {
                      if (source() === primarySource()) setFailedSource(primarySource());
                      else setFailedFallback(source());
                    }}
                  />
                  <Show when={failedSource()}>
                    <span class="absolute bottom-4 rounded-full bg-gallery-bg/90 px-3 py-1.5 text-xs text-gallery-ink" role="status">
                      {source() ? "原图无法在浏览器中显示，当前显示缩略图" : photoProcessingLabel(current().processing_status) || "无法预览，请下载原图"}
                    </span>
                  </Show>
                </Show>
                <Show when={live()}>
                  <button class="absolute right-4 top-4 cursor-pointer rounded-full border border-gallery-border bg-gallery-bg/90 px-3 py-1.5 text-xs text-gallery-ink" type="button" onClick={() => setPlayLivePhoto((playing) => !playing)}>
                    {playLivePhoto() ? "查看静态照片" : "播放 Live Photo"}
                  </button>
                </Show>
                <Show when={payload().neighbors.previous}>
                  {(previous) => (
                    <a
                      class={`absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border bg-gallery-bg/80 text-3xl leading-none no-underline backdrop-blur-[10px] transition-colors hover:text-gallery-primary ${lineCls} left-[22px] max-[760px]:left-3 max-[760px]:size-9`}
                      href={`/preview/${encodeURIComponent(previous().id)}`}
                      aria-label="上一张"
                    >
                      ‹
                    </a>
                  )}
                </Show>
                <Show when={payload().neighbors.next}>
                  {(next) => (
                    <a
                      class={`absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border bg-gallery-bg/80 text-3xl leading-none no-underline backdrop-blur-[10px] transition-colors hover:text-gallery-primary ${lineCls} right-[22px] max-[760px]:right-3 max-[760px]:size-9`}
                      href={`/preview/${encodeURIComponent(next().id)}`}
                      aria-label="下一张"
                    >
                      ›
                    </a>
                  )}
                </Show>
              </section>
              <aside class={`${asideCls} max-h-[90vh] overflow-y-auto`}>
                <div class="mb-2 text-[0.72rem] tracking-[0.08em] uppercase">PHOTO / DETAIL</div>
                <h1 class="m-0 text-[clamp(1.7rem,3vw,2.8rem)] font-semibold leading-none tracking-[-0.06em] text-gallery-ink [overflow-wrap:anywhere]">
                  {current().title || current().image_name || "未命名照片"}
                </h1>
                <Show when={current().detail}>
                  <p class={`m-0 text-[0.9rem] leading-[1.7] ${mutedCls}`}>{current().detail}</p>
                </Show>
                <div class={`grid gap-px border-y ${lineCls}`}>
                  <PreviewFact label="尺寸" value={`${current().width} × ${current().height}`} />
                  <PreviewFact label="相册" value={current().album_name ?? "首页"} />
                  <PreviewFact label="相机" value={exifField(current(), "make", "model")} />
                  <PreviewFact label="镜头" value={exifField(current(), "lens_model")} />
                  <PreviewFact label="光圈" value={exifField(current(), "f_number")} />
                  <PreviewFact label="快门" value={exifField(current(), "exposure_time")} />
                  <PreviewFact label="ISO" value={exifField(current(), "iso_speed_rating")} />
                  <PreviewFact label="焦段" value={exifField(current(), "focal_length")} />
                </div>
                <Show when={labelsOf(current()).length > 0}>
                  <div class="grid gap-2">
                    <span class="text-[0.74rem] text-gallery-muted">标签</span>
                    <div class="flex flex-wrap gap-1.5">
                      <For each={labelsOf(current())}>
                        {(label) => (
                          <span
                            class={`rounded-full border px-2 py-1 text-[0.7rem] ${lineCls} ${accentCls}`}
                          >
                            {label}
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
                <button
                  class={`w-fit cursor-pointer border-0 bg-transparent p-0 text-[0.76rem] transition-colors hover:text-gallery-primary ${mutedCls}`}
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(window.location.href);
                  }}
                >
                  复制分享链接
                </button>
              </aside>
            </main>
          );
        }}
      </Show>
    </div>
  );
}

function PreviewFact(props: { label: string; value: string | null }) {
  return (
    <Show when={props.value}>
      <div
        class={`flex justify-between gap-4 border-b border-gallery-border py-2.5 last:border-b-0`}
      >
        <span class="text-[0.74rem] text-gallery-muted">{props.label}</span>
        <strong class="text-right text-[0.8rem] font-medium text-gallery-ink">{props.value}</strong>
      </div>
    </Show>
  );
}

/** 代理模式上传的 url 带 ?storage=r2|s3 查询参数，可据此判断图片归属的存储。 */
function storageProviderFromUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url, window.location.origin).searchParams.get("storage") ?? undefined;
  } catch {
    return undefined;
  }
}

type DownloadConfig = {
  data?: {
    s3DirectDownload?: boolean;
    r2DirectDownload?: boolean;
    driver?: string;
  };
};

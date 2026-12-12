import { Target } from "@lucide/solid";
import { LayoutGridIcon, LayoutPanelTopIcon, MapPinIcon, MonitorCogIcon, TelescopeIcon } from "@picimpact/utils/icons";
import { Button } from "@ui-sdk/solid/button";
import { toast } from "../notifications";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import { exifField, NavIcon } from "../admin/shared";
import { getJson } from "../api";
import { BlurhashImage } from "../components/BlurhashImage";
import { IconButton, IconTooltip } from "../components/IconTooltip";
import { libraryHref, libraryPath, type LibraryFilter } from "../library";
import { mergeProcessing, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import { libraryRoute, previewRoute } from "../router";
import { siteConfig, siteConfigReady } from "../site";
import type { PublicImage, PublicImagePage } from "../types";
import { PublicPreview } from "./PreviewView";

const galleryGap = 4;
const publicGalleryPageSize = 50;
const singleColumnClass = "mx-auto flex w-full max-w-3xl flex-col gap-10 px-3 sm:px-4";
const singleColumnSizes = "(min-width: 784px) 736px, (min-width: 640px) calc(100vw - 48px), calc(100vw - 32px)";
const skeletonRatios = [
  "4 / 5", "1 / 1", "3 / 4", "5 / 4", "2 / 3", "4 / 3",
  "3 / 5", "1 / 1", "5 / 6", "6 / 5", "3 / 4", "4 / 5",
];

export function PublicHome(props: { album?: string; library?: LibraryFilter; singleColumn?: boolean }) {
  const [feed, setFeed] = createSignal<PublicImagePage>();
  const photos = () => feed()?.data ?? [];
  const [loading, setLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [loadFailed, setLoadFailed] = createSignal(false);
  let moreSentinel: HTMLDivElement | undefined;
  let moreObserver: IntersectionObserver | undefined;
  let request = 0;
  const feedUrl = (page: number) => {
    const filters = props.library ?? { album: props.album ?? "/" };
    return `/api/public/images?${new URLSearchParams({ ...filters, page: String(page), pageSize: String(publicGalleryPageSize) })}`;
  };

  useProcessingPolling(photos, true, (patches) => {
    if (patches.size) setFeed((current) => current && { ...current, data: current.data.map((photo) => mergeProcessing(photo, patches)) });
  });

  async function load(reset = true) {
    if (!reset && (loading() || loadingMore())) return;
    const currentRequest = ++request;
    const nextPage = reset ? 1 : (feed()?.page ?? 1) + 1;
    if (reset) {
      setLoading(true);
      setFeed(undefined);
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }
    setLoadFailed(false);
    try {
      const pageResponse = await getJson<PublicImagePage>(feedUrl(nextPage));
      if (currentRequest !== request) return;
      setFeed((current) => reset ? pageResponse : { ...pageResponse, data: [...(current?.data ?? []), ...pageResponse.data] });
      return pageResponse.data[0]?.id;
    } catch (cause) {
      if (currentRequest !== request) return;
      setLoadFailed(true);
      toast.error(cause instanceof Error ? cause.message : "图库加载失败");
    } finally {
      if (currentRequest === request) {
        setLoading(false);
        setLoadingMore(false);
        if (!reset && moreSentinel && moreObserver) {
          moreObserver.unobserve(moreSentinel);
          moreObserver.observe(moreSentinel);
        }
      }
    }
  }

  const observeMoreSentinel = (element: HTMLDivElement) => {
    moreSentinel = element;
    moreObserver?.disconnect();
    moreObserver = new IntersectionObserver(
      (entries) => {
        if (!props.singleColumn && entries.some((entry) => entry.isIntersecting)) void load(false);
      },
      { rootMargin: "600px 0px" },
    );
    moreObserver.observe(element);
  };

  createEffect(
    () => feedUrl(1),
    () => {
      void load();
    },
  );

  onCleanup(() => {
    request += 1;
    moreObserver?.disconnect();
  });
  const hasMore = () => (feed()?.page ?? 0) < (feed()?.pages ?? 0);

  return (
    <>
      <main id="main-content" class="px-1 pt-2 pb-4 min-[640px]:px-2">
        <Show when={!loading()} fallback={<PublicGallerySkeleton singleColumn={props.singleColumn} />}>
          <Show
            when={photos().length > 0}
            fallback={
              <Show when={!loadFailed()} fallback={
                <div class="my-6 flex flex-wrap items-center justify-center gap-3" role="status">
                  <p>照片加载失败</p>
                  <Button class="action-outline" onClick={() => void load()}>重试</Button>
                </div>
              }>
                <p class="my-4 text-center">还没有公开照片</p>
              </Show>
            }
          >
            <Show when={props.singleColumn} fallback={<MasonryGallery photos={photos()} />}>
              <SingleColumnGallery photos={photos()} />
            </Show>
            <Show when={hasMore()}>
              <Show when={props.singleColumn || loadFailed()} fallback={
                <>
                  <div ref={observeMoreSentinel} class="h-px" aria-hidden="true" />
                  <Show when={loadingMore()}>
                    <p class="my-4 text-center text-sm text-gallery-muted" role="status" aria-live="polite">加载中…</p>
                  </Show>
                </>
              }>
                <Button
                  class="action-outline mx-auto my-4 flex cursor-pointer text-sm text-gallery-ink disabled:opacity-60"
                  type="button"
                  disabled={loadingMore()}
                  onClick={() => void load(false)}
                >
                  {loadingMore() ? "加载中…" : loadFailed() ? "重试加载" : "加载更多"}
                </Button>
              </Show>
            </Show>
          </Show>
        </Show>
      </main>
      <Show when={previewRoute()}>
        {(preview) => <PublicPreview id={preview().id} album={props.album ?? "/"} feed={feed()}
          closeHref={props.library && libraryHref(props.library.dimension, props.library.value)}
          loadMore={hasMore() ? () => load(false) : undefined} loadingMore={loadingMore()} />}
      </Show>
    </>
  );
}

export function PublicNav(props: { singleColumn: boolean; mapDock?: boolean; onToggleLayout?: () => void }) {
  return (
    <header class={["public-nav fixed inset-x-0 top-0 z-[70] h-(--public-nav-height) w-full", { "public-map-dock": props.mapDock }]}>
      <div class="public-nav-inner mx-auto flex h-full w-full items-center justify-between gap-2 px-3 min-[1024px]:px-4 md:max-w-[80%] lg:max-w-[75%]">
        <a
          class={["public-nav-brand grid min-h-6 min-w-0 items-center text-base font-semibold text-gallery-ink no-underline transition-opacity hover:opacity-80", { "public-map-home": props.mapDock }]}
          href="/"
          aria-label={props.mapDock ? "回到首页" : siteConfigReady() ? undefined : "首页"}
          data-loading={siteConfigReady() ? undefined : ""}
        >
          <Show when={props.mapDock}>
            <NavIcon view="home" />
          </Show>
          <span class="public-nav-brand-label col-start-1 row-start-1 truncate">
            {siteConfigReady() ? siteConfig().title : ""}
          </span>
          <span
            class="public-nav-brand-skeleton col-start-1 row-start-1 h-3.5 w-16 max-w-full"
            aria-hidden="true"
          />
        </a>
        <div class="flex flex-none items-center gap-1">
          <Show when={props.onToggleLayout}>
            <IconTooltip label="单列布局" side="bottom" render={(trigger) => (
              <button
                {...trigger}
                class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon border-0 bg-transparent p-0 text-gallery-muted transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary"
                type="button"
                aria-label="单列布局"
                aria-pressed={props.singleColumn ? "true" : "false"}
                data-animated-icon-trigger=""
                onClick={() => props.onToggleLayout?.()}
              >
                <Show when={props.singleColumn} fallback={<LayoutGridIcon size={18} />}>
                  <LayoutPanelTopIcon size={18} />
                </Show>
              </button>
            )} />
          </Show>
          <IconTooltip label="照片档案" side="bottom" render={(trigger) => (
            <a
              {...trigger}
              class="public-library-nav grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon border-0 bg-transparent p-0 text-gallery-muted no-underline transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary"
              href={libraryPath}
              aria-label="照片档案"
              aria-current={libraryRoute() ? "page" : undefined}
              data-animated-icon-trigger=""
            >
              <TelescopeIcon size={18} />
            </a>
          )} />
          <Show when={!props.mapDock}>
            <IconTooltip label="地图" side="bottom" render={(trigger) => (
              <a
                {...trigger}
                class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon border-0 bg-transparent p-0 text-gallery-muted no-underline transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary"
                href="/map"
                aria-label="地图"
                data-animated-icon-trigger=""
              >
                <MapPinIcon size={18} />
              </a>
            )} />
          </Show>
          <IconTooltip label="管理" side="bottom" render={(trigger) => (
            <a
              {...trigger}
              class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon border-0 bg-transparent p-0 text-gallery-muted no-underline transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary"
              href="/admin"
              aria-label="管理"
              data-animated-icon-trigger=""
            >
              <MonitorCogIcon size={18} />
            </a>
          )} />
        </div>
      </div>
    </header>
  );
}

function MasonryGallery(props: { photos: PublicImage[] }) {
  const [grid, setGrid] = createSignal<HTMLDivElement>();
  const [size, setSize] = createSignal({ width: 0, columns: 2 });

  createEffect(() => [grid(), Boolean(previewRoute())] as const, ([element, previewOpen]) => {
    if (!element || previewOpen) return;
    const gallery = element.closest("main");
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let offset = 0;
    let settle: number | undefined;

    const release = () => {
      window.clearTimeout(settle);
      offset = 0;
      element.style.removeProperty("translate");
    };

    const onWheel = (event: WheelEvent) => {
      if (motion.matches || event.defaultPrevented || event.ctrlKey || event.shiftKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        !(event.target instanceof Node) || !gallery?.contains(event.target)) return;

      const scroll = document.scrollingElement;
      if (!scroll) return;
      const remaining = scroll.scrollHeight - scroll.clientHeight;
      const position = scroll.scrollTop;
      const direction = event.deltaY < 0 ? 1 : -1;
      const atEdge = direction > 0 ? position >= 0 && position <= 1 : position >= remaining - 1 && position <= remaining;
      if (remaining <= 1 || !atEdge) { release(); return; }

      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scroll.clientHeight : 1;
      const pressure = 1 - Math.exp(-Math.abs(event.deltaY * unit) / 48);
      if (offset * direction < 0) offset = 0;
      offset += direction * (16 - Math.abs(offset)) * pressure;
      element.style.translate = `0 ${offset}px`;
      window.clearTimeout(settle);
      settle = window.setTimeout(release, 72);
    };

    gallery?.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("scroll", release, { passive: true });
    motion.addEventListener("change", release);
    return () => {
      gallery?.removeEventListener("wheel", onWheel);
      window.removeEventListener("scroll", release);
      motion.removeEventListener("change", release);
      release();
    };
  });

  createEffect(
    grid,
    (element) => {
      if (!element) return;
      const update = () => {
        const width = element.clientWidth;
        const columns = Number(getComputedStyle(element).getPropertyValue("--gallery-columns")) || 2;
        setSize((size) => size.width === width && size.columns === columns ? size : { width, columns });
      };
      const observer = new ResizeObserver(update);
      observer.observe(element);
      update();
      onCleanup(() => observer.disconnect());
    },
  );

  const layout = createMemo(() => {
    const { width, columns: columnCount } = size();
    const columnWidth = Math.max(0, (width - (columnCount - 1) * galleryGap) / columnCount);
    const heights = Array<number>(columnCount).fill(0);
    const items = props.photos.map((photo) => {
      const column = heights.indexOf(Math.min(...heights));
      const top = heights[column];
      const ratio = photo.width > 0 && photo.height > 0 ? photo.width / photo.height : 1;
      const height = Math.round(columnWidth / ratio);
      heights[column] += height + galleryGap;
      return { top, left: column * (columnWidth + galleryGap), height };
    });
    return { items, columnWidth, height: Math.max(0, Math.max(...heights) - galleryGap) };
  });

  return (
    <div
      ref={setGrid}
      class="relative w-full md:w-[80%] md:mx-auto lg:max-w-[75%] [--gallery-columns:2] sm:[--gallery-columns:3] lg:[--gallery-columns:4] xl:[--gallery-columns:5] motion-safe:transition-[translate] motion-safe:duration-180 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{ height: `${layout().height}px` }}
    >
      <For each={props.photos}>
        {(photo, index) => {
          const position = () => layout().items[index()];
          return (
            <a
              class="masonry-item group absolute overflow-hidden no-underline"
              href={`/preview/${encodeURIComponent(photo.id)}`}
              style={{
                top: `${position()?.top ?? 0}px`,
                left: `${position()?.left ?? 0}px`,
                width: `${layout().columnWidth}px`,
                height: `${position()?.height ?? 0}px`,
              }}
            >
          <MasonryPhoto photo={photo} priority={index() < 2} />
            </a>
          );
        }}
      </For>
    </div>
  );
}

function MasonryPhoto(props: { photo: PublicImage; priority: boolean }) {
  const title = () => props.photo.title || props.photo.image_name || "未命名照片";
  const exif = createMemo(() => exposureDetails(props.photo));

  return (
    <div class="relative size-full bg-gallery-accent">
      <GalleryPhotoImage photo={props.photo} priority={props.priority} hoverZoom />
      <div class="pointer-events-none absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-black/70 via-black/20 to-transparent p-3 text-white opacity-0 transition-opacity duration-300 group-focus-visible:opacity-100 group-hover:opacity-100">
        <strong class="truncate text-sm font-medium">{title()}</strong>
        <Show when={exif().length > 0}>
          <div class="mt-2 grid grid-cols-2 gap-1.5" aria-hidden="true">
            <For each={exif()}>
              {(value) => (
                <span class="truncate rounded-lg bg-white/15 px-2 py-1 text-xs text-white/90 backdrop-blur-xl">
                  {value}
                </span>
              )}
            </For>
          </div>
        </Show>
      </div>
      <LiveBadge photo={props.photo} />
    </div>
  );
}

function exposureDetails(photo: PublicImage) {
  const iso = exifField(photo, "iso_speed_rating");
  return [
    exifField(photo, "focal_length"),
    exifField(photo, "f_number"),
    exifField(photo, "exposure_time"),
    iso && `ISO ${iso}`,
  ].filter(Boolean);
}

function GalleryPhotoImage(props: { photo: PublicImage; priority: boolean; hoverZoom?: boolean; singleColumn?: boolean }) {
  const [hovered, setHovered] = createSignal(false);
  const liveVideo = () => {
    const { type, url, video_url } = props.photo;
    return type === 2 && url && video_url !== url ? video_url : null;
  };
  const thumbnail = () => {
    const { preview_url, url, video_url } = props.photo;
    return preview_url && preview_url !== url && preview_url !== video_url ? preview_url : null;
  };
  const source = () => props.singleColumn ? props.photo.gallery_url ?? thumbnail() : photoPreviewSource(props.photo);
  const srcset = () => {
    const { gallery_url, gallery_width, preview_width } = props.photo;
    const preview = thumbnail();
    return props.singleColumn && gallery_url && gallery_width && preview && preview_width && preview_width < gallery_width
      ? `${preview} ${preview_width}w, ${gallery_url} ${gallery_width}w`
      : undefined;
  };

  return (
    <div
      class="relative size-full"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse" && liveVideo() && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          setHovered(true);
        }
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <Show when={!source() && photoProcessingLabel(props.photo.processing_status)}>
        {(label) => (
          <span class="absolute bottom-2 left-2 z-10 rounded-full bg-black/55 px-2 py-1 text-[0.68rem] text-white backdrop-blur-sm">
            {label()}
          </span>
        )}
      </Show>
      <BlurhashImage
        class="size-full"
        hoverZoom={props.hoverZoom}
        src={source()}
        sizes={props.singleColumn ? singleColumnSizes : undefined}
        srcset={srcset()}
        originalSrc={props.singleColumn ? thumbnail() : props.photo.url}
        blurhash={props.photo.blurhash}
        loading={props.priority ? "eager" : "lazy"}
      />
      <Show when={hovered() && !previewRoute() && liveVideo()} keyed>
        {(src) => <GalleryLiveVideo src={src} />}
      </Show>
    </div>
  );
}

function GalleryLiveVideo(props: { src: string }) {
  const [playing, setPlaying] = createSignal(false);
  let video!: HTMLVideoElement;
  createEffect(() => props.src, () => {
    void video.play().catch(() => setPlaying(false));
    return () => video.pause();
  });

  return (
    <video ref={video} class="pointer-events-none absolute inset-0 size-full object-cover"
      style={{ visibility: playing() ? "visible" : "hidden" }}
      src={props.src} muted playsinline aria-hidden="true"
      onPlaying={() => setPlaying(true)} onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />
  );
}

function LiveBadge(props: { photo: PublicImage }) {
  return (
    <Show when={props.photo.type === 2}>
      <span class="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-xs leading-4 text-white backdrop-blur-sm">
        <Target class="size-3.5" aria-hidden="true" /> Live
      </span>
    </Show>
  );
}

function SingleColumnGallery(props: { photos: PublicImage[] }) {
  return (
    <div class={singleColumnClass}>
      <For each={props.photos}>
        {(photo, index) => {
          const title = () => photo.title || photo.image_name || "未命名照片";
          const exif = createMemo(() => {
            const camera = [exifField(photo, "make"), exifField(photo, "model")].filter(Boolean).join(" ");
            return [camera, ...exposureDetails(photo)].filter(Boolean).join(" · ");
          });

          return (
            <article class="min-w-0">
              <a
                class="relative block w-full bg-gallery-accent focus-visible:z-10"
                href={`/preview/${encodeURIComponent(photo.id)}`}
                aria-label={title()}
                style={{ "aspect-ratio": photo.width > 0 && photo.height > 0 ? `${photo.width} / ${photo.height}` : "1" }}
              >
                <GalleryPhotoImage photo={photo} priority={index() < 2} singleColumn />
                <LiveBadge photo={photo} />
              </a>
              <div class="mt-3 px-1">
                <h2 class="text-lg break-words text-gallery-ink">{title()}</h2>
                <Show when={exif()}>
                  {(details) => <p class="mt-1 text-sm break-words text-gallery-muted">{details()}</p>}
                </Show>
                <Show when={photo.labels?.length}>
                  <div class="mt-2 flex flex-wrap gap-1.5">
                    <For each={photo.labels}>
                      {(tag) => (
                        <a class="max-w-full rounded-full bg-gallery-accent px-2 py-0.5 text-xs break-words text-gallery-ink no-underline hover:underline" href={libraryHref("tag", tag)}>
                          {tag}
                        </a>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </article>
          );
        }}
      </For>
    </div>
  );
}

function PublicGallerySkeleton(props: { singleColumn?: boolean }) {
  return (
    <Show when={props.singleColumn} fallback={<MasonryGallerySkeleton />}>
      <div class={singleColumnClass} aria-hidden="true">
        <For each={["3 / 2", "4 / 3"]}>
          {(ratio) => (
            <div>
              <div class="bg-gallery-accent/80 motion-safe:animate-pulse" style={{ "aspect-ratio": ratio }} />
              <div class="mt-3 ml-1 h-5 w-40 max-w-full rounded bg-gallery-accent/80 motion-safe:animate-pulse" />
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}

function MasonryGallerySkeleton() {
  return (
    <div
      class="w-full md:w-[80%] md:mx-auto lg:max-w-[75%] columns-2 gap-1 sm:columns-3 lg:columns-4 xl:columns-5"
      aria-hidden="true"
    >
      <For each={skeletonRatios}>
        {(ratio) => (
          <div
            class="mb-1 break-inside-avoid bg-gallery-accent/80 motion-safe:animate-pulse"
            style={{ "aspect-ratio": ratio }}
          />
        )}
      </For>
    </div>
  );
}

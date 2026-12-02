import { Button } from "@ui-sdk/solid/button";
import { toast } from "@ui-sdk/solid/toast";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import { exifField } from "../admin/shared";
import { getJson } from "../api";
import { BlurhashImage } from "../components/BlurhashImage";
import { mergeProcessing, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import { previewRoute } from "../router";
import { siteConfig, siteConfigReady } from "../site";
import type { PublicImage, PublicImagePage } from "../types";
import { PublicPreview } from "./PreviewView";

const galleryGap = 4;
const skeletonRatios = [
  "4 / 5", "1 / 1", "3 / 4", "5 / 4", "2 / 3", "4 / 3",
  "3 / 5", "1 / 1", "5 / 6", "6 / 5", "3 / 4", "4 / 5",
];

export function PublicHome(props: { album: string }) {
  const [feed, setFeed] = createSignal<PublicImagePage>();
  const photos = () => feed()?.data ?? [];
  const [loading, setLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [loadFailed, setLoadFailed] = createSignal(false);
  let request = 0;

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
      const pageResponse = await getJson<PublicImagePage>(
        `/api/public/images?album=${encodeURIComponent(props.album)}&page=${nextPage}&pageSize=60`,
      );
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
      }
    }
  }

  createEffect(
    () => props.album,
    () => {
      void load();
    },
  );

  onCleanup(() => { request += 1; });
  const hasMore = () => (feed()?.page ?? 0) < (feed()?.pages ?? 0);

  return (
    <>
      <main id="main-content" class="px-1 pt-2 pb-4 min-[640px]:px-2">
        <Show when={!loading()} fallback={<PublicGallerySkeleton />}>
          <Show
            when={photos().length > 0}
            fallback={
              <Show when={!loadFailed()}>
                <p class="my-4 text-center">还没有公开照片</p>
              </Show>
            }
          >
            <MasonryGallery photos={photos()} />
            <Show when={hasMore()}>
              <Button
                class="action-outline mx-auto my-4 flex cursor-pointer text-sm text-gallery-ink disabled:opacity-60"
                type="button"
                disabled={loadingMore()}
                onClick={() => void load(false)}
              >
                {loadingMore() ? "加载中…" : "加载更多"}
              </Button>
            </Show>
          </Show>
        </Show>
      </main>
      <Show when={previewRoute()}>
        {(preview) => <PublicPreview id={preview().id} album={props.album} feed={feed()}
          loadMore={hasMore() ? () => load(false) : undefined} loadingMore={loadingMore()} />}
      </Show>
    </>
  );
}

export function PublicNav() {
  return (
    <header class="public-nav fixed inset-x-0 top-0 z-[70] h-(--public-nav-height) w-full">
      <div class="mx-auto flex h-full w-full items-center justify-between gap-2 px-3 min-[1024px]:px-4 md:max-w-[80%]">
        <a
          class="public-nav-brand grid min-h-6 min-w-0 items-center text-base font-semibold text-gallery-ink no-underline transition-opacity hover:opacity-80"
          href="/"
          aria-label={siteConfigReady() ? undefined : "首页"}
          data-loading={siteConfigReady() ? undefined : ""}
        >
          <span class="public-nav-brand-label col-start-1 row-start-1 truncate">
            {siteConfigReady() ? siteConfig().title : ""}
          </span>
          <span
            class="public-nav-brand-skeleton col-start-1 row-start-1 h-3.5 w-16 max-w-full"
            aria-hidden="true"
          />
        </a>
        <div class="flex flex-none items-center gap-1">
          <a
            class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon text-gallery-muted no-underline transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary"
            href="/map"
            aria-label="地图"
          >
            <GalleryIcon name="map" class="size-[18px]" />
          </a>
          <Button
            class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon border-0 bg-transparent p-0 text-gallery-muted shadow-none transition-colors hover:bg-gallery-accent hover:text-gallery-primary"
            type="button"
            aria-label="搜索"
          >
            <GalleryIcon name="search" class="size-[18px]" />
          </Button>
          <a
            class="grid size-(--glass-control-height) cursor-pointer place-items-center rounded-icon text-gallery-muted no-underline transition-colors duration-200 hover:bg-gallery-accent hover:text-gallery-primary max-[760px]:hidden"
            href="/admin"
            aria-label="管理"
          >
            <GalleryIcon name="admin" class="size-[18px]" />
          </a>
        </div>
      </div>
    </header>
  );
}

export const iconPaths = {
  map: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z",
  search: "M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0Z M21 21l-6-6",
  admin: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  live: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18Z M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z M12 12h.01",
  external:
    "M15 3h6v6 M10 14 21 3 M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  camera:
    "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z M15 13a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  image:
    "M21 15V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2Z M8.5 10a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z M21 15l-5-5L5 21",
} as const;

export type IconName = keyof typeof iconPaths;

export function GalleryIcon(props: { name: IconName; class?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class={props.class}>
      <path d={iconPaths[props.name]} />
    </svg>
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
      class="relative w-full md:w-[80%] md:mx-auto [--gallery-columns:2] sm:[--gallery-columns:3] lg:[--gallery-columns:4] xl:[--gallery-columns:5] motion-safe:transition-[translate] motion-safe:duration-180 motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{ height: `${layout().height}px` }}
    >
      <For each={props.photos}>
        {(photo, index) => {
          const position = () => layout().items[index()];
          return (
            <a
              class="masonry-item group absolute no-underline"
              href={`/preview/${encodeURIComponent(photo.id)}`}
              style={{
                top: `${position()?.top ?? 0}px`,
                left: `${position()?.left ?? 0}px`,
                width: `${layout().columnWidth}px`,
                height: `${position()?.height ?? 0}px`,
              }}
            >
              <MasonryPhoto photo={photo} priority={index() < 5} />
            </a>
          );
        }}
      </For>
    </div>
  );
}

function MasonryPhoto(props: { photo: PublicImage; priority: boolean }) {
  const title = () => props.photo.title || props.photo.image_name || "未命名照片";
  const source = () => photoPreviewSource(props.photo);
  const exif = createMemo(() => {
    const iso = exifField(props.photo, "iso_speed_rating");
    return [
      exifField(props.photo, "focal_length"),
      exifField(props.photo, "f_number"),
      exifField(props.photo, "exposure_time"),
      iso && `ISO ${iso}`,
    ].filter(Boolean);
  });

  return (
    <div class="relative size-full bg-gallery-accent">
      <Show when={!source() && photoProcessingLabel(props.photo.processing_status)}>
        <span class="absolute bottom-2 left-2 z-10 rounded-full bg-black/55 px-2 py-1 text-[0.68rem] text-white backdrop-blur-sm">
          {photoProcessingLabel(props.photo.processing_status)}
        </span>
      </Show>
      <BlurhashImage class="size-full" src={source()} originalSrc={props.photo.url} blurhash={props.photo.blurhash} loading={props.priority ? "eager" : "lazy"} />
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
      <Show when={props.photo.type === 2}>
        <span class="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/50 px-2 py-1 text-xs leading-4 text-white backdrop-blur-sm">
          <GalleryIcon name="live" class="size-3.5" /> Live
        </span>
      </Show>
    </div>
  );
}

function PublicGallerySkeleton() {
  return (
    <div
      class="w-full md:w-[80%] md:mx-auto columns-2 gap-1 sm:columns-3 lg:columns-4 xl:columns-5"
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

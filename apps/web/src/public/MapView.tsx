import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { render } from "@solidjs/web";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import Supercluster from "supercluster";

import { exifField } from "../admin/shared";
import { getJson } from "../api";
import { BlurhashImage, blurhashDataUrl } from "../components/BlurhashImage";
import { mergeProcessing, originalImageFallback, photoPreviewSource, useProcessingPolling } from "../media-client";
import type { PublicImage } from "../types";
import { GalleryIcon, PublicNav, iconPaths, type IconName } from "./HomeView";

/** 地图打点数据（对齐 v3 fetchMapImages）：已展示且带有效经纬度的公开图片。 */
export function PublicMap() {
  const [photos, setPhotos] = createSignal<PublicImage[]>([]);
  const [loading, setLoading] = createSignal(true);
  const [error, setError] = createSignal<string | null>(null);

  useProcessingPolling(photos, true, (patches) => {
    if (patches.size) setPhotos((current) => current.map((photo) => mergeProcessing(photo, patches)));
  });

  createEffect(
    () => true,
    () => {
      void (async () => {
        setError(null);
        try {
          const response = await getJson<{ data: PublicImage[] }>("/api/public/map");
          setPhotos(response.data);
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : "地图加载失败");
        } finally {
          setLoading(false);
        }
      })();
    },
  );

  return (
    <div class="public-shell">
      <PublicNav />
      <main class="overflow-hidden pt-12">
        <Show when={error()}>
          {(message) => (
            <div class="mx-3 my-4 rounded-lg border border-gallery-border px-3.5 py-2.5 text-sm text-red-600 dark:text-red-400" role="alert">
              {message()}
            </div>
          )}
        </Show>
        <Show when={!loading()} fallback={<div class="h-[calc(100dvh-3rem)] w-full animate-pulse bg-gallery-accent/60" />}>
          <div class="h-[calc(100dvh-3rem)] w-full overflow-hidden">
            <MapCanvas photos={photos()} />
          </div>
        </Show>
      </main>
    </div>
  );
}

type MapPointProperties = { imageId: string };
type MapFeature = ReturnType<Supercluster<MapPointProperties>["getClusters"]>[number];

const SVG_NS = "http://www.w3.org/2000/svg";

/** 供命令式 marker 使用的内联 SVG 图标（与 GalleryIcon 同一套 lucide path）。 */
function markerIcon(name: IconName, cls: string) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", iconPaths[name]);
  svg.appendChild(path);
  return svg;
}

function clusterSize(count: number) {
  if (count < 10) return 36;
  if (count < 50) return 42;
  if (count < 100) return 48;
  return 54;
}

/** 聚合气泡：数量 + 图片图标，点击放大展开（对齐 v3）。 */
function buildClusterElement(count: number, onZoom: () => void) {
  const size = clusterSize(count);
  const root = document.createElement("div");
  root.className = "group relative cursor-pointer";
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", `Cluster of ${count} photos`);

  const halo = document.createElement("div");
  halo.className =
    "absolute rounded-full bg-gallery-ink/15 transition-all duration-300 group-hover:bg-gallery-ink/25";
  halo.style.width = `${size + 12}px`;
  halo.style.height = `${size + 12}px`;
  halo.style.top = "-6px";
  halo.style.left = "-6px";

  const core = document.createElement("div");
  core.className =
    "relative flex items-center justify-center rounded-full bg-gallery-ink text-gallery-bg shadow-lg transition-transform duration-200 group-hover:scale-105";
  core.style.width = `${size}px`;
  core.style.height = `${size}px`;

  const stack = document.createElement("div");
  stack.className = "flex flex-col items-center gap-0.5 leading-none";
  const countLabel = document.createElement("span");
  countLabel.className = "text-sm font-bold";
  countLabel.textContent = String(count);
  stack.appendChild(countLabel);
  stack.appendChild(markerIcon("image", "size-3 opacity-70"));

  core.appendChild(stack);
  root.appendChild(halo);
  root.appendChild(core);
  root.addEventListener("click", (event) => {
    event.stopPropagation();
    onZoom();
  });
  return root;
}

/** 单图 marker：圆形缩略图 + 小尾巴（对齐 v3）。 */
function buildPhotoElement(photo: PublicImage, onOpen: () => void) {
  const title = photo.title || photo.image_name || "未命名照片";
  // 注意：根元素同时是 maplibre 的定位元素（内联 transform），不能加 transition-transform，
  // 否则定位更新被 300ms 缓动拖慢导致 marker 拖尾、hover 重判抖动；缩放放在内层 frame 上
  const root = document.createElement("div");
  root.className = "group relative cursor-pointer";
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", title);
  root.title = title;

  const frame = document.createElement("div");
  frame.className =
    "relative h-10 w-10 overflow-hidden rounded-full border-2 border-gallery-bg bg-gallery-bg shadow-lg transition-transform duration-300 group-hover:scale-110";
  const image = document.createElement("img");
  let source = photoPreviewSource(photo);
  const placeholder = blurhashDataUrl(photo.blurhash);
  if (placeholder) frame.style.backgroundImage = `url(${placeholder})`;
  image.alt = title;
  image.loading = "lazy";
  image.draggable = false;
  image.onerror = () => {
    const original = originalImageFallback(source, photo.url);
    if (original) {
      source = original;
      image.src = original;
    } else {
      image.style.opacity = "0";
    }
  };
  if (source) image.src = source;
  image.className = "size-full object-cover";
  frame.appendChild(image);

  const tail = document.createElement("div");
  tail.className =
    "absolute -bottom-1 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-gallery-bg bg-gallery-bg";

  root.appendChild(frame);
  root.appendChild(tail);
  root.addEventListener("click", (event) => {
    event.stopPropagation();
    onOpen();
  });
  return root;
}

function MapCanvas(props: { photos: PublicImage[] }) {
  const [container, setContainer] = createSignal<HTMLDivElement>();

  const photoById = createMemo(() => {
    const byId = new Map<string, PublicImage>();
    for (const photo of props.photos) byId.set(photo.id, photo);
    return byId;
  });

  const points = createMemo(() =>
    props.photos
      .filter((photo) => {
        // 服务端已过滤，客户端兜底再做一次合法性校验（对齐 v3）
        const lat = Number(photo.lat);
        const lon = Number(photo.lon);
        return (
          Number.isFinite(lat) && Number.isFinite(lon) &&
          lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180
        );
      })
      .map((photo): Supercluster.PointFeature<MapPointProperties> => ({
        type: "Feature",
        properties: { imageId: photo.id },
        geometry: { type: "Point", coordinates: [Number(photo.lon), Number(photo.lat)] },
      })),
  );

  const clusterIndex = createMemo(() => {
    const index = new Supercluster<MapPointProperties>({ radius: 60, maxZoom: 16 });
    index.load(points());
    return index;
  });

  let map: maplibregl.Map | null = null;
  let popup: maplibregl.Popup | null = null;
  let popupDispose: (() => void) | null = null;
  const markers = new Map<string, maplibregl.Marker>();

  const mapStyleFor = (darkMode: boolean) =>
    darkMode
      ? "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json"
      : "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

  function openPopup(photo: PublicImage) {
    if (!popup || !map) return;
    const [longitude, latitude] = [Number(photo.lon), Number(photo.lat)];
    // 弹窗内容用 Solid 渲染（复用 BlurhashImage / GalleryIcon），随弹窗关闭销毁；
    // 先把 wrapper 挂进文档再渲染 —— Solid render 对游离节点会延迟挂载
    popupDispose?.();
    const wrapper = document.createElement("div");
    popup.setDOMContent(wrapper).setLngLat([longitude, latitude]).addTo(map);
    popupDispose = render(
      () => <PopupCard photo={photo} onClose={() => popup?.remove()} />,
      wrapper,
    );
  }

  /** 按当前视野同步聚合点；marker 按聚合/图片 id 做差量增删，避免拖动时整层重建。 */
  function syncMarkers() {
    if (!map) return;
    const index = clusterIndex();
    const bounds = map.getBounds();
    const features = index.getClusters(
      [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
      Math.floor(map.getZoom()),
    );

    const alive = new Set<string>();
    for (const feature of features) {
      const [longitude, latitude] = feature.geometry.coordinates;
      const properties = feature.properties;
      if ("cluster" in properties && properties.cluster) {
        const { cluster_id: clusterId, point_count: count } = properties;
        const key = `cluster-${clusterId}`;
        alive.add(key);
        if (markers.has(key)) continue;
        const element = buildClusterElement(count, () => {
          if (!map) return;
          map.flyTo({
            center: [longitude, latitude],
            zoom: Math.min(index.getClusterExpansionZoom(clusterId), 20),
            duration: 500,
          });
        });
        markers.set(
          key,
          new maplibregl.Marker({ element, anchor: "center" })
            .setLngLat([longitude, latitude])
            .addTo(map),
        );
      } else {
        const photo = photoById().get(properties.imageId);
        if (!photo) continue;
        const key = `point-${photo.id}`;
        alive.add(key);
        if (markers.has(key)) continue;
        const element = buildPhotoElement(photo, () => openPopup(photo));
        markers.set(
          key,
          new maplibregl.Marker({ element, anchor: "bottom" })
            .setLngLat([longitude, latitude])
            .addTo(map),
        );
      }
    }
    for (const [key, marker] of markers) {
      if (!alive.has(key)) {
        marker.remove();
        markers.delete(key);
      }
    }
  }

  createEffect(
    () => true,
    () => {
      const element = container();
      if (!element) return;
      // v4 无手动主题开关，跟随系统深浅色切换底图样式（对应 v3 的 next-themes）
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      const onSchemeChange = (event: MediaQueryListEvent) => {
        map?.setStyle(mapStyleFor(event.matches));
      };
      media.addEventListener("change", onSchemeChange);

    map = new maplibregl.Map({
      container: element,
      style: mapStyleFor(media.matches),
      center: [121, 31],
      zoom: 1.5,
    });
    map.addControl(new maplibregl.GeolocateControl({ trackUserLocation: true }), "top-left");
    map.addControl(new maplibregl.FullscreenControl(), "top-left");
    map.addControl(new maplibregl.NavigationControl(), "top-left");
    map.addControl(new maplibregl.ScaleControl());

    popup = new maplibregl.Popup({
      closeButton: false,
      maxWidth: "320px",
      className: "map-popup",
      offset: 8,
    });
    popup.on("close", () => {
      popupDispose?.();
      popupDispose = null;
    });

    map.on("load", syncMarkers);
    map.on("move", syncMarkers);

    onCleanup(() => {
      media.removeEventListener("change", onSchemeChange);
      popupDispose?.();
      popup?.remove();
      markers.forEach((marker) => marker.remove());
      markers.clear();
      map?.remove();
      map = null;
      popup = null;
    });
    },
  );

  return <div ref={setContainer} class="relative size-full" />;
}

function PopupCard(props: { photo: PublicImage; onClose: () => void }) {
  const title = () => props.photo.title || props.photo.image_name || "未命名照片";
  const source = () => photoPreviewSource(props.photo);
  const camera = () => {
    const make = exifField(props.photo, "make");
    const model = exifField(props.photo, "model");
    return [make, model].filter(Boolean).join(" ") || null;
  };
  const iso = () => exifField(props.photo, "iso_speed_rating");
  const chips = createMemo(() =>
    [
      exifField(props.photo, "f_number"),
      exifField(props.photo, "exposure_time"),
      iso() && `ISO ${iso()}`,
      exifField(props.photo, "focal_length"),
    ].filter((chip): chip is string => Boolean(chip)),
  );

  return (
    <div class="w-72 overflow-hidden rounded-xl bg-gallery-bg text-gallery-ink shadow-2xl">
      <div class="relative aspect-[16/10] w-full overflow-hidden">
        <Show when={source()}>
          {(src) => (
            <BlurhashImage
              class="size-full"
              src={src()}
              originalSrc={props.photo.url}
              alt={title()}
              blurhash={props.photo.blurhash}
            />
          )}
        </Show>
        <div class="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
        <button
          type="button"
          aria-label="关闭"
          class="absolute right-2 top-2 z-10 grid size-7 cursor-pointer place-items-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70"
          onClick={props.onClose}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
            stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="size-3.5">
            <path d="M18 6 6 18 M6 6l12 12" />
          </svg>
        </button>
        <div class="absolute bottom-0 left-0 right-0 p-3">
          <h3 class="truncate text-sm font-semibold text-white drop-shadow-md">{title()}</h3>
        </div>
      </div>
      <div class="space-y-2.5 p-3">
        <Show when={camera()}>
          {(value) => (
            <div class="flex items-center gap-1.5 text-xs text-gallery-muted">
              <GalleryIcon name="camera" class="size-3.5 shrink-0" />
              <span class="truncate">{value()}</span>
            </div>
          )}
        </Show>
        <Show when={chips().length > 0}>
          <div class="flex flex-wrap gap-1">
            <For each={chips()}>
              {(chip) => (
                <span class="rounded-full bg-gallery-accent px-2 py-0.5 text-[11px] font-medium text-gallery-muted">
                  {chip}
                </span>
              )}
            </For>
          </div>
        </Show>
        <div class="flex justify-end">
          <a
            class="inline-flex items-center gap-1.5 rounded-lg bg-gallery-ink px-3 py-1.5 text-xs text-gallery-bg no-underline transition-opacity hover:opacity-90"
            href={`/preview/${encodeURIComponent(props.photo.id)}`}
          >
            查看详情 <GalleryIcon name="external" class="size-3" />
          </a>
        </div>
      </div>
    </div>
  );
}

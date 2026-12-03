import { createSignal } from "solid-js";

import { isLibraryDimension, libraryPath, type LibraryDimension } from "./library";

export type Route =
  | { kind: "public"; album: string }
  | { kind: "library"; dimension: LibraryDimension; value?: string }
  | { kind: "map" }
  | { kind: "preview"; id: string }
  | { kind: "admin" };

type GalleryRoute = Extract<Route, { kind: "public" | "library" }>;

export function routeFromPath(pathname: string, search = ""): Route {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return { kind: "admin" };
  if (pathname === "/map") return { kind: "map" };
  if (pathname === libraryPath || pathname === `${libraryPath}/`) {
    const query = new URLSearchParams(search);
    const dimension = query.get("dimension");
    return isLibraryDimension(dimension)
      ? { kind: "library", dimension, value: query.get("value")?.trim() || undefined }
      : { kind: "library", dimension: "year" };
  }
  const previewIndex = pathname.lastIndexOf("/preview/");
  if (previewIndex !== -1) {
    return {
      kind: "preview",
      id: decodeURIComponent(pathname.slice(previewIndex + "/preview/".length)),
    };
  }
  return {
    kind: "public",
    album: pathname === "/" ? "/" : decodeURIComponent(pathname),
  };
}

const [route, setRoute] = createSignal<Route>(
  typeof window === "undefined"
    ? { kind: "public", album: "/" }
    : routeFromPath(window.location.pathname, window.location.search),
);

export { route };

/**
 * 图库背景路由：从图库点开预览时图库保持挂载，预览以全屏浮层呈现（对齐 v3 拦截路由）。
 * 值为 null 表示当前没有图库背景（直接打开 /preview/... 或后台），预览按独立页渲染。
 */
const initialRoute = route();
export const [galleryRoute, setGalleryRoute] = createSignal<GalleryRoute | null>(
  initialRoute.kind === "public" || initialRoute.kind === "library" ? initialRoute : null,
);

export const homeRoute = () => {
  const current = galleryRoute();
  return current?.kind === "public" ? current : null;
};

export const libraryRoute = () => {
  const current = galleryRoute();
  return current?.kind === "library" ? current : null;
};

export const previewRoute = () => {
  const current = route();
  return current.kind === "preview" ? current : null;
};

export const adminRoute = () => {
  const current = route();
  return current.kind === "admin" ? current : null;
};

export const mapRoute = () => {
  const current = route();
  return current.kind === "map" ? current : null;
};

function applyRoute(next: Route, scroll: boolean) {
  setRoute(next);
  if (next.kind === "public" || next.kind === "library") {
    setGalleryRoute((current) => {
      if (next.kind === "public" && current?.kind === "public" && current.album === next.album) return current;
      if (next.kind === "library" && current?.kind === "library" && current.dimension === next.dimension && current.value === next.value) return current;
      return next;
    });
    if (scroll) window.scrollTo(0, 0);
  } else if (next.kind === "admin" || next.kind === "map") {
    setGalleryRoute(null);
  }
  // preview：不动 galleryRoute —— 有图库背景即浮层模式，否则按独立页渲染
}

/** 客户端导航：写历史后应用路由；公开页滚动回顶部，预览浮层保持背景图库的滚动位置。 */
export function navigate(href: string) {
  const url = new URL(href, window.location.origin);
  const next = routeFromPath(url.pathname, url.search);
  if (window.location.pathname + window.location.search !== url.pathname + url.search) {
    if (next.kind === "preview" && route().kind === "preview") {
      history.replaceState(history.state, "", href);
    } else if (next.kind === "preview") {
      history.pushState({ picimpactPreviewDepth: 1 }, "", href);
    } else {
      history.pushState(null, "", href);
    }
  }
  applyRoute(next, true);
}

/** 关闭预览浮层：一次退回图库入口（浏览器自动恢复图库滚动位置）。 */
export function closePreview(fallback = "/") {
  const depth = Number(history.state?.picimpactPreviewDepth ?? 0);
  if (depth > 0) {
    history.go(-depth);
  } else {
    navigate(fallback);
  }
}

let installed = false;

/**
 * 安装全局路由：同源 <a> 走客户端导航（对齐 v3 Link 行为），避免整页刷新造成的闪动；
 * 后台路径不拦截，视图切换仍由 AdminApp 自行处理。
 */
export function installRouter() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("popstate", () => {
    applyRoute(routeFromPath(window.location.pathname, window.location.search), false);
  });
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!anchor || anchor.hasAttribute("download")) return;
    const linkTarget = anchor.getAttribute("target");
    if (linkTarget && linkTarget !== "_self") return;
    const href = anchor.getAttribute("href") ?? "";
    if (!href || href.startsWith("#")) return;
    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      return;
    }
    if (url.origin !== window.location.origin) return;
    if (route().kind === "admin" || routeFromPath(url.pathname).kind === "admin") return;
    event.preventDefault();
    navigate(url.pathname + url.search);
  });
}

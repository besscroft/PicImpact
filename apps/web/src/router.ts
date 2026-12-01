import { createSignal } from "solid-js";

export type Route =
  | { kind: "public"; album: string }
  | { kind: "map" }
  | { kind: "preview"; id: string }
  | { kind: "admin" };

export type PublicRoute = Extract<Route, { kind: "public" }>;

export function routeFromPath(pathname: string): Route {
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return { kind: "admin" };
  if (pathname === "/map") return { kind: "map" };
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
    : routeFromPath(window.location.pathname),
);

export { route };

/**
 * 图库背景路由：从图库点开预览时图库保持挂载，预览以全屏浮层呈现（对齐 v3 拦截路由）。
 * 值为 null 表示当前没有图库背景（直接打开 /preview/... 或后台），预览按独立页渲染。
 */
const initialRoute = route();
export const [galleryRoute, setGalleryRoute] = createSignal<PublicRoute | null>(
  initialRoute.kind === "public" ? { kind: "public", album: initialRoute.album } : null,
);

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
  if (next.kind === "public") {
    // 同相册保持对象不变，避免浮层关闭等场景触发无谓的子树更新
    setGalleryRoute((current) =>
      current?.album === next.album ? current : { kind: "public", album: next.album },
    );
    if (scroll) window.scrollTo(0, 0);
  } else if (next.kind === "admin" || next.kind === "map") {
    setGalleryRoute(null);
  }
  // preview：不动 galleryRoute —— 有图库背景即浮层模式，否则按独立页渲染
}

/** 客户端导航：写历史后应用路由；公开页滚动回顶部，预览浮层保持背景图库的滚动位置。 */
export function navigate(pathname: string) {
  const next = routeFromPath(pathname);
  if (window.location.pathname !== pathname) {
    if (next.kind === "preview" && route().kind === "preview") {
      history.replaceState(history.state, "", pathname);
    } else if (next.kind === "preview") {
      history.pushState({ picimpactPreviewDepth: 1 }, "", pathname);
    } else {
      history.pushState(null, "", pathname);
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
    applyRoute(routeFromPath(window.location.pathname), false);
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

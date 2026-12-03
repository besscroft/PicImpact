import { Button } from "@ui-sdk/solid/button";
import { Drawer, DrawerBackdrop, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@ui-sdk/solid/drawer";
import { For, Show, createSignal, onCleanup } from "solid-js";
import type { JSX } from "@solidjs/web";

import type { AuthUser } from "../auth-client";
import { IconButton, IconTooltip } from "../components/IconTooltip";
import { siteConfig } from "../site";
import type { View } from "../types";
import { NavIcon, ToolbarIcon, btnPrimary, rowAction } from "./shared";

/* 菜单数据：View 既是路由段也是菜单文案的单一来源 */
export const moduleLabels: Record<View, string> = {
  dashboard: "概览",
  upload: "上传图片",
  photos: "图片管理",
  albums: "相册",
  storage: "存储管理",
  config: "配置",
  account: "账户设置",
};

export type UploadSaveApi = {
  save: () => Promise<void>;
  ready: () => boolean;
  /** 是否显示「保存」按钮：批量上传自动入库不显示，仅单张（含 LivePhoto）手动保存时显示 */
  visible: () => boolean;
};

/* 解析 /admin 与 /admin/<view>；非规范路径（未知子段、/admin/dashboard 等）返回 null，由调用方归一化 */
export function adminViewFromPath(pathname: string): View | null {
  if (pathname === "/admin" || pathname === "/admin/") return "dashboard";
  if (!pathname.startsWith("/admin/")) return null;
  const segment = decodeURIComponent(pathname.slice("/admin/".length)).split("/")[0];
  if (segment === "dashboard") return null;
  return segment in moduleLabels ? (segment as View) : null;
}

export function adminPathForView(view: View): string {
  return view === "dashboard" ? "/admin" : `/admin/${view}`;
}

function moduleLinkCls(active: boolean, rail: boolean) {
  return `flex h-auto w-full cursor-pointer items-center gap-2.5 rounded-md border-0 px-2.5 py-2 text-left text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground disabled:pointer-events-none disabled:opacity-50 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
    active ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "bg-transparent font-normal"
  }${rail ? " justify-center px-0" : " justify-start"}`;
}

/* 红框 1：侧边栏（Logo、菜单、回到首页、用户信息） */
function AdminSidebar(props: {
  view: () => View;
  rail: () => boolean;
  mobile?: boolean;
  user: () => AuthUser | null;
  authConfigured: () => boolean;
  onNavigate: (view: View) => void;
  onSignOut: () => void;
}) {
  return (
    <aside
      class={`admin-sidebar flex flex-col overflow-y-auto pb-3.5 pt-3 transition-[width] duration-200 ${
        props.mobile ? "min-h-0 flex-1 px-3" : `admin-sidebar--desktop bg-sidebar ${props.rail() ? "w-[58px] px-2" : "w-[232px] px-3"}`
      }`}
      aria-label="管理侧栏"
    >
      <IconTooltip label={siteConfig().title} side="right" disabled={!props.rail()} render={(trigger) => (
        <a
          {...trigger}
          href="/"
          aria-label={siteConfig().title}
          class={`flex h-auto w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
            props.rail() ? "justify-center rounded-icon px-0" : "justify-start rounded-lg"
          }`}
        >
          <span
            class="grid size-8 flex-none place-items-center rounded-full border border-sidebar-border text-sm font-semibold text-foreground"
            aria-hidden="true"
          >
            P
          </span>
          <span
            class={`admin-brand overflow-hidden text-ellipsis whitespace-nowrap text-[0.93rem] font-bold tracking-wide text-foreground ${
              props.rail() ? "hidden" : ""
            }`}
          >
            {siteConfig().title}
          </span>
        </a>
      )} />

      <nav class="mt-4 grid gap-0.5" aria-label="业务模块">
        <For each={Object.keys(moduleLabels) as View[]}>
          {(item) => <IconTooltip label={moduleLabels[item]} side="right" disabled={!props.rail()} render={(trigger) => (
            <a
              {...trigger}
              href={adminPathForView(item)}
              aria-current={props.view() === item ? "page" : undefined}
              aria-label={props.rail() ? moduleLabels[item] : undefined}
              class={moduleLinkCls(props.view() === item, props.rail())}
              onClick={(event) => {
                if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                props.onNavigate(item);
              }}
            >
              <NavIcon view={item} />
              <span
                class={`overflow-hidden text-ellipsis whitespace-nowrap ${props.rail() ? "hidden" : ""}`}
              >
                {moduleLabels[item]}
              </span>
            </a>
          )} />}
        </For>
      </nav>

      <div class="mt-auto grid gap-0.5">
        <IconTooltip label="回到首页" side="right" disabled={!props.rail()} render={(trigger) => (
          <a
            {...trigger}
            href="/"
            aria-label={props.rail() ? "回到首页" : undefined}
            class={moduleLinkCls(false, props.rail())}
          >
            <NavIcon view="home" />
            <span
              class={`overflow-hidden text-ellipsis whitespace-nowrap ${props.rail() ? "hidden" : ""}`}
            >
              回到首页
            </span>
          </a>
        )} />
      </div>

      <div
        class={`mt-3 flex items-center gap-2.5 pt-3 ${
          props.rail() ? "justify-center px-0" : "px-2"
        }`}
      >
        <span
          class="grid size-[30px] flex-none place-items-center rounded-full bg-sidebar-accent text-xs font-medium text-foreground"
          aria-hidden="true"
        >
          P
        </span>
        <div class={`grid min-w-0 leading-tight ${props.rail() ? "hidden" : ""}`}>
          <span class="truncate text-[0.82rem] font-semibold text-foreground">
            {props.user()?.name || props.user()?.username || "admin"}
          </span>
          <span class="truncate text-[0.7rem] text-muted-foreground">PicImpact v4</span>
        </div>
        <Show when={props.authConfigured() && !props.rail()}>
          <Button
            class={`ml-auto text-xs text-muted-foreground hover:text-foreground ${rowAction}`}
            type="button"
            onClick={props.onSignOut}
          >
            退出
          </Button>
        </Show>
      </div>
    </aside>
  );
}

/* 红框 2：顶栏（折叠触发 + 视图上下文操作） */
function AdminHeader(props: {
  view: () => View;
  sidebarToggle: JSX.Element;
  uploadSaveApi: () => UploadSaveApi | null;
}) {
  return (
    <header class="admin-toolbar flex flex-wrap items-center gap-2 px-4 sm:gap-3.5">
      {props.sidebarToggle}
      <h1 class="sr-only">
        {props.view() === "albums" ? "相册管理" : moduleLabels[props.view()]}
      </h1>
      <div class="flex-1" />
      <Show when={props.view() === "upload" && props.uploadSaveApi()?.visible()}>
        <Button
          class={btnPrimary}
          type="button"
          disabled={!props.uploadSaveApi()!.ready()}
          onClick={() => props.uploadSaveApi()!.save()}
          pendingAnnouncement="保存中"
        >
          <span data-show="idle">保存</span>
          <span data-show="pending">保存中…</span>
        </Button>
      </Show>
    </header>
  );
}

/* 管理端基础布局框架：红框 1 侧边栏 + 红框 2 顶栏 + 红框 3 内容区（children） */
export function AdminLayout(props: {
  view: () => View;
  sidebarOpen: () => boolean;
  onToggleSidebar: () => void;
  user: () => AuthUser | null;
  authConfigured: () => boolean;
  onNavigate: (view: View) => void;
  onSignOut: () => void;
  uploadSaveApi: () => UploadSaveApi | null;
  children: JSX.Element;
}) {
  const viewport = window.matchMedia("(max-width: 760px)");
  const [mobile, setMobile] = createSignal(viewport.matches);
  const [drawerOpen, setDrawerOpen] = createSignal(false);
  const updateViewport = (event: MediaQueryListEvent) => {
    setMobile(event.matches);
    setDrawerOpen(false);
  };
  viewport.addEventListener("change", updateViewport);
  onCleanup(() => viewport.removeEventListener("change", updateViewport));
  const rail = () => !props.sidebarOpen();
  const toggleClass = "sidebar-toggle grid shrink-0 cursor-pointer place-items-center rounded-icon bg-transparent p-0 text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground";
  return (
    <main class="grid h-dvh grid-cols-[auto_minmax(0,1fr)] overflow-hidden max-[760px]:grid-cols-1">
      <Show when={!mobile()}>
        <AdminSidebar {...props} rail={rail} />
      </Show>
      <div class="flex min-h-0 min-w-0 flex-col">
        <AdminHeader
          view={props.view}
          sidebarToggle={
            <Show when={mobile()} fallback={
              <IconButton class={toggleClass} aria-label={props.sidebarOpen() ? "收起侧栏" : "展开侧栏"} aria-expanded={props.sidebarOpen() ? "true" : "false"} onClick={props.onToggleSidebar}>
                <ToolbarIcon />
              </IconButton>
            }>
              <Drawer side="left" open={drawerOpen()} onOpenChange={setDrawerOpen}>
                <IconTooltip label="打开导航" side="bottom" render={(trigger) => (
                  <DrawerTrigger {...trigger} class={toggleClass} aria-label="打开导航"><ToolbarIcon /></DrawerTrigger>
                )} />
                <DrawerBackdrop />
                <DrawerContent class="mobile-sidebar">
                  <div class="admin-drawer-heading flex items-center justify-between px-4 py-2">
                    <DrawerTitle class="m-0 text-base font-semibold">管理菜单</DrawerTitle>
                    <DrawerClose class={rowAction}>关闭</DrawerClose>
                  </div>
                  <AdminSidebar {...props} mobile rail={() => false} onNavigate={(view) => { setDrawerOpen(false); props.onNavigate(view); }} />
                </DrawerContent>
              </Drawer>
            </Show>
          }
          uploadSaveApi={props.uploadSaveApi}
        />
        {/* 红框 3：内容区 */}
        <div
          class={`min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pb-4 pt-1 ${
            props.view() === "upload" ? "md:flex md:flex-col" :
              props.view() === "albums" ? "[scrollbar-gutter:stable]" : ""
          }`}
        >
          {props.children}
        </div>
      </div>
    </main>
  );
}

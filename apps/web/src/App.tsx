import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast,
} from "@ui-sdk/solid/toast";
import { Show, createEffect, createSignal } from "solid-js";

import {
  AdminLayout,
  adminPathForView,
  adminViewFromPath,
  type UploadSaveApi,
} from "./admin/AdminLayout";
import { LoadingState } from "./admin/shared";
import { getJson } from "./api";
import { LoginScreen } from "./LoginScreen";
import { PublicHome, PublicNav } from "./public/HomeView";
import { PublicMap } from "./public/MapView";
import { PublicPreview } from "./public/PreviewView";
import { type AuthUser, type AuthSessionInfo } from "./auth-client";
import { adminRoute, galleryRoute, installRouter, mapRoute, previewRoute } from "./router";
import type { Album, Config, Dashboard, View } from "./types";
import { AccountView } from "./views/AccountView";
import { AlbumsView } from "./views/AlbumsView";
import { ConfigView, StorageConfigView } from "./views/ConfigView";
import { DashboardView } from "./views/DashboardView";
import { PhotosView } from "./views/PhotosView";
import { UploadView } from "./views/UploadView";

const MAX_TOAST_DURATION = 3000;

function AdminApp() {
  // 初始视图来自 URL，深链 /admin/<view> 可直达对应页面
  const [view, setView] = createSignal<View>(
    adminViewFromPath(window.location.pathname) ?? "dashboard",
  );
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [configs, setConfigs] = createSignal<Config[]>([]);
  const [dashboard, setDashboard] = createSignal<Dashboard | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [authReady, setAuthReady] = createSignal(false);
  const [authConfigured, setAuthConfigured] = createSignal(false);
  const [authenticated, setAuthenticated] = createSignal(false);
  const [registrationOpen, setRegistrationOpen] = createSignal(false);
  const [user, setUser] = createSignal<AuthUser | null>(null);
  const [sidebarOpen, setSidebarOpen] = createSignal(true);
  const [uploadSaveApi, setUploadSaveApi] = createSignal<UploadSaveApi | null>(null);
  const [albumFormApi, setAlbumFormApi] = createSignal<{ open: () => void } | null>(null);
  // 概览「最近上传」点击后要定位的图片：进入图片管理时打开对应详情
  const [photoFocus, setPhotoFocus] = createSignal<string | null>(null);

  async function refresh(options: { silent?: boolean } = {}) {
    // silent：数据静默更新，不触发全页骨架屏（用于开关切换等局部变更后的同步）
    if (!options.silent) setLoading(true);
    try {
      const [albumResponse, configResponse, dashboardResponse] = await Promise.all([
        getJson<{ data: Album[] }>("/api/albums"),
        getJson<{ data: Config[] }>("/api/config"),
        getJson<{ data: Dashboard }>("/api/admin/dashboard"),
      ]);
      setAlbums(albumResponse.data);
      setConfigs(configResponse.data);
      setDashboard(dashboardResponse.data);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  async function refreshDashboard() {
    try {
      const response = await getJson<{ data: Dashboard }>("/api/admin/dashboard");
      setDashboard(response.data);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "概览刷新失败");
    }
  }

  async function refreshAlbums() {
    const response = await getJson<{ data: Album[] }>("/api/albums");
    setAlbums(response.data);
    void refreshDashboard();
    return response.data;
  }

  async function loadSession() {
    try {
      const response = await getJson<{
        configured: boolean;
        authenticated: boolean;
        registrationOpen: boolean;
        session: { user: AuthUser } | AuthSessionInfo | null;
      }>("/api/session");
      setAuthConfigured(response.configured);
      setAuthenticated(response.authenticated);
      setRegistrationOpen(response.registrationOpen);
      // better-auth 的 get-session 返回 { user, session }，这里取 user 供侧栏与账户设置使用
      const sessionUser = (
        response.session as { user?: AuthUser } | null
      )?.user;
      setUser(sessionUser ?? null);
      if (!response.configured || response.authenticated) {
        await refresh();
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "无法检查登录状态");
    } finally {
      setAuthReady(true);
    }
  }

  async function signOut() {
    try {
      const response = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!response.ok) throw new Error();
      setAuthenticated(false);
      toast.success("已退出登录");
    } catch {
      toast.error("退出登录失败，请重试");
    }
  }

  async function saveStorageConfig(values: Record<string, string>) {
    try {
      const response = await fetch("/api/storage-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!response.ok) throw new Error();
      const { data } = (await response.json()) as { data: Config[] };
      setConfigs((previous) => {
        const updated = new Map(previous.map((config) => [config.config_key, config]));
        for (const config of data) updated.set(config.config_key, config);
        return [...updated.values()];
      });
      toast.success("存储配置已保存");
      return true;
    } catch {
      toast.error("存储配置保存失败");
      return false;
    }
  }

  /* 菜单导航写入 URL，每个菜单页面即一个路由；同视图重复点击不新增历史记录 */
  function navigate(next: View) {
    // 移动端抽屉导航后收起（含点击当前视图时：视为关闭抽屉的手势）
    if (view() === next) return;
    history.pushState(null, "", adminPathForView(next));
    setView(next);
  }

  createEffect(
    () => true,
    () => {
      void loadSession();
      // 非规范路径（/admin/dashboard、未知子段等）归一化到当前视图的规范地址
      if (window.location.pathname !== adminPathForView(view())) {
        history.replaceState(null, "", adminPathForView(view()));
      }
      // 浏览器前进/后退时按 URL 切回对应视图；已离开后台路径时交给全局路由，
      // 避免把图库历史条目改写成后台地址
      window.addEventListener("popstate", () => {
        const path = window.location.pathname;
        if (path !== "/admin" && !path.startsWith("/admin/")) return;
        const next = adminViewFromPath(path) ?? "dashboard";
        setView(next);
        if (path !== adminPathForView(next)) {
          history.replaceState(null, "", adminPathForView(next));
        }
      });
    },
  );

  return (
    <div class="app-shell">
      <Show when={!authReady()}>
        <main class="grid min-h-dvh place-items-center px-[5vw] py-12">
          <LoadingState />
        </main>
      </Show>

      <Show when={authReady() && authConfigured() && !authenticated()}>
        <main class="grid min-h-dvh place-items-center px-[5vw] py-12">
          <LoginScreen
            registrationOpen={registrationOpen()}
            onRegistrationClosed={() => setRegistrationOpen(false)}
            onAuthenticated={() => {
              toast.success(registrationOpen() ? "账号已创建" : "登录成功");
              setRegistrationOpen(false);
              setAuthenticated(true);
              void refresh();
            }}
          />
        </main>
      </Show>

      <Show when={authReady() && (!authConfigured() || authenticated())}>
        <AdminLayout
          view={view}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen())}
          user={user}
          authConfigured={authConfigured}
          onNavigate={navigate}
          onSignOut={signOut}
          uploadSaveApi={uploadSaveApi}
          albumFormApi={albumFormApi}
        >
          <Show when={!loading()} fallback={<LoadingState />}>
            <Show when={view() === "dashboard"}>
              <DashboardView
                dashboard={dashboard()}
                onOpenPhoto={(id) => {
                  setPhotoFocus(id);
                  navigate("photos");
                }}
              />
            </Show>
            <Show when={view() === "upload"}>
              <UploadView
                albums={albums()}
                onChanged={refreshDashboard}
                registerSave={setUploadSaveApi}
              />
            </Show>
            <Show when={view() === "photos"}>
              <PhotosView
                albums={albums()}
                focusPhotoId={photoFocus()}
                onFocusHandled={() => setPhotoFocus(null)}
                onChanged={() => refresh({ silent: true })}
              />
            </Show>
            <Show when={view() === "albums"}>
              <AlbumsView
                albums={albums()}
                onChanged={refreshAlbums}
                registerAction={setAlbumFormApi}
              />
            </Show>
            <Show when={view() === "storage"}>
              <StorageConfigView configs={configs()} onSaveStorage={saveStorageConfig} />
            </Show>
            <Show when={view() === "config"}>
              <ConfigView />
            </Show>
            <Show when={view() === "account"}>
              <AccountView
                user={user()}
                onUserNameChange={(name) =>
                  setUser((previous) => (previous ? { ...previous, name } : previous))
                }
              />
            </Show>
          </Show>
        </AdminLayout>
      </Show>
    </div>
  );
}

function App() {
  // 预览从图库打开时图库保持挂载（浮层模式），返回时无重载、滚动位置原位保留
  createEffect(
    () => true,
    () => {
      installRouter();
    },
  );

  createEffect(
    () => true,
    () => {
      const timers = new Map<string, ReturnType<typeof setTimeout>>();
      function syncTimers() {
        const notifications = toast.toasts();
        const activeIds = new Set(notifications.map(({ id }) => id));
        for (const [id, timer] of timers) {
          if (activeIds.has(id)) continue;
          clearTimeout(timer);
          timers.delete(id);
        }
        for (const { id, duration } of notifications) {
          if (timers.has(id)) continue;
          const timeout = Math.min(duration, MAX_TOAST_DURATION);
          timers.set(id, setTimeout(() => toast.dismiss(id), timeout));
        }
      }

      const unsubscribe = toast.subscribe(syncTimers);
      syncTimers();
      return () => {
        unsubscribe();
        for (const timer of timers.values()) clearTimeout(timer);
      };
    },
  );

  return (
    <>
      <Show when={!adminRoute()} fallback={<AdminApp />}>
        <div class="public-shell">
          <Show when={!previewRoute()}>
            <PublicNav />
          </Show>
          <Show when={galleryRoute()}>{(gallery) => <PublicHome album={gallery().album} />}</Show>
          <Show when={mapRoute()}>
            <PublicMap />
          </Show>
          <Show when={!galleryRoute() && previewRoute()}>
            {(preview) => <PublicPreview id={preview().id} />}
          </Show>
        </div>
      </Show>
      <ToastRegion side="bottom" align="end" aria-label="通知">
        {(item) => (
          <Toast>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              data-show="success"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="m16 9-5.5 5.5L8 12" />
            </svg>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              data-show="error"
              aria-hidden="true"
            >
              <path d="m15 9-6 6" />
              <path d="M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z" />
              <path d="m9 9 6 6" />
            </svg>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              data-show="warning"
              aria-hidden="true"
            >
              <path d="M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
              <path d="M12 9v4m0 4h.01" />
            </svg>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              data-show="loading"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <div data-slot="stack">
              <ToastTitle />
              <ToastDescription />
            </div>
            <Show when={item.action}>
              <ToastAction data-variant="solid" />
            </Show>
            <ToastClose aria-label="关闭">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </ToastClose>
          </Toast>
        )}
      </ToastRegion>
    </>
  );
}

export default App;

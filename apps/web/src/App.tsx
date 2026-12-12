import { Show, createEffect, createSignal, onCleanup } from "solid-js";

import { AdminLayout, adminPathForView, adminViewFromPath } from "./admin/AdminLayout";
import { LoadingState } from "./admin/shared";
import { getJson } from "./api";
import { Notifications } from "./components/Notifications";
import { LoginScreen } from "./LoginScreen";
import { toast } from "./notifications";
import { PublicHome, PublicNav } from "./public/HomeView";
import { PublicLibrary } from "./public/LibraryView";
import { PublicMap } from "./public/MapView";
import { PublicPreview } from "./public/PreviewView";
import { type AuthUser, type AuthSessionInfo } from "./auth-client";
import { adminRoute, galleryRoute, homeRoute, installRouter, libraryRoute, mapRoute, previewRoute } from "./router";
import type { Album, Dashboard, View } from "./types";
import { AccountView } from "./views/AccountView";
import { AlbumsView } from "./views/AlbumsView";
import { ConfigView, StorageConfigView } from "./views/ConfigView";
import { DashboardView } from "./views/DashboardView";
import { PhotosView } from "./views/PhotosView";
import { TasksView } from "./views/TasksView";
import { UploadView } from "./views/UploadView";

function AdminApp() {
  // 初始视图来自 URL，深链 /admin/<view> 可直达对应页面
  const [view, setView] = createSignal<View>(
    adminViewFromPath(window.location.pathname) ?? "dashboard",
  );
  const [albums, setAlbums] = createSignal<Album[]>([]);
  const [dashboard, setDashboard] = createSignal<Dashboard | null>(null);
  const [dashboardFailed, setDashboardFailed] = createSignal(false);
  const [loading, setLoading] = createSignal(true);
  const [authReady, setAuthReady] = createSignal(false);
  const [authConfigured, setAuthConfigured] = createSignal(false);
  const [authenticated, setAuthenticated] = createSignal(false);
  const [registrationOpen, setRegistrationOpen] = createSignal(false);
  const [user, setUser] = createSignal<AuthUser | null>(null);
  const [sidebarOpen, setSidebarOpen] = createSignal(true);
  // 概览「最近上传」点击后要定位的图片：进入图片管理时打开对应详情
  const [photoFocus, setPhotoFocus] = createSignal<string | null>(null);

  async function refresh(options: { silent?: boolean } = {}) {
    // silent：数据静默更新，不触发全页骨架屏（用于开关切换等局部变更后的同步）
    if (!options.silent) setLoading(true);
    await Promise.all([
      getJson<{ data: Album[] }>("/api/albums")
        .then((response) => { setAlbums(response.data); })
        .catch((cause) => toast.error(cause instanceof Error ? cause.message : "相册加载失败"))
        .finally(() => setLoading(false)),
      refreshDashboard(),
    ]);
  }

  let dashboardRequest = 0;
  async function refreshDashboard() {
    const request = ++dashboardRequest;
    setDashboardFailed(false);
    try {
      const response = await getJson<{ data: Dashboard }>("/api/admin/dashboard");
      if (request === dashboardRequest) setDashboard(response.data);
    } catch (cause) {
      if (request !== dashboardRequest) return;
      setDashboardFailed(true);
      if (dashboard()) toast.error(cause instanceof Error ? cause.message : "概览刷新失败");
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
        void refresh();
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

      <Show when={authReady() && !authConfigured()}>
        <main class="grid min-h-dvh place-items-center px-[5vw] py-12">
          <section class="admin-panel w-[min(440px,100%)] p-8 text-center">
            <h1 class="mb-2 text-xl font-semibold">后台暂不可用</h1>
            <p class="text-sm text-muted-foreground">管理员认证尚未配置，请联系站点管理员。</p>
          </section>
        </main>
      </Show>

      <Show when={authReady() && authenticated()}>
        <AdminLayout
          view={view}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={() => setSidebarOpen(!sidebarOpen())}
          user={user}
          authConfigured={authConfigured}
          onNavigate={navigate}
          onSignOut={signOut}
        >
          <Show when={view() === "dashboard"}>
            <DashboardView
              dashboard={dashboard()}
              failed={dashboardFailed()}
              onRetry={refreshDashboard}
              onOpenPhoto={(id) => {
                setPhotoFocus(id);
                navigate("photos");
              }}
            />
          </Show>
          <Show when={view() !== "dashboard" && !loading()} fallback={view() !== "dashboard" && <LoadingState />}>
            <Show when={view() === "upload"}>
              <UploadView
                albums={albums()}
                onChanged={refreshDashboard}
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
            <Show when={view() === "tasks"}>
              <TasksView />
            </Show>
            <Show when={view() === "albums"}>
              <AlbumsView
                albums={albums()}
                onChanged={refreshAlbums}
              />
            </Show>
            <Show when={view() === "storage"}>
              <StorageConfigView />
            </Show>
            <Show when={view() === "config"}>
              <ConfigView onImported={() => refresh({ silent: true })} />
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
  const mobileViewport = window.matchMedia("(width < 640px)");
  const [mobile, setMobile] = createSignal(mobileViewport.matches);
  const [layoutPreference, setLayoutPreference] = createSignal<boolean>();
  const singleColumn = () => layoutPreference() ?? mobile();
  const isHomePage = () => homeRoute()?.album === "/";
  const isPhotoGallery = () => isHomePage() || libraryRoute()?.value !== undefined;

  const updateViewport = (event: MediaQueryListEvent) => setMobile(event.matches);
  mobileViewport.addEventListener("change", updateViewport);
  onCleanup(() => mobileViewport.removeEventListener("change", updateViewport));

  function toggleHomeLayout() {
    setLayoutPreference(!singleColumn());
    window.scrollTo(0, 0);
  }

  // 预览从图库打开时图库保持挂载（浮层模式），返回时无重载、滚动位置原位保留
  createEffect(
    () => true,
    () => {
      installRouter();
    },
  );

  return (
    <>
      <Show when={!adminRoute()} fallback={<AdminApp />}>
        <div class="public-shell">
          <Show when={!previewRoute()}>
            <PublicNav singleColumn={singleColumn()} mapDock={Boolean(mapRoute())} onToggleLayout={isPhotoGallery() ? toggleHomeLayout : undefined} />
          </Show>
          <Show when={homeRoute()}>
            {(gallery) => <PublicHome album={gallery().album} singleColumn={isHomePage() && singleColumn()} />}
          </Show>
          <Show when={libraryRoute()}>
            {(archive) => <PublicLibrary dimension={archive().dimension} value={archive().value} singleColumn={isPhotoGallery() && singleColumn()} />}
          </Show>
          <Show when={mapRoute()}>
            <PublicMap />
          </Show>
          <Show when={!galleryRoute() && previewRoute()}>
            {(preview) => <PublicPreview id={preview().id} />}
          </Show>
        </div>
      </Show>
      <Notifications />
    </>
  );
}

export default App;

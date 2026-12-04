import { Check, FolderInput, ListChecks, LoaderCircle, Maximize } from "@lucide/solid";
import { DeleteIcon, FilePenLineIcon, RefreshCWIcon, XIcon } from "@picimpact/utils/icons";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/solid/alert-dialog";
import { Button } from "@ui-sdk/solid/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/solid/menu";
import { IconButton } from "../components/IconTooltip";
import { Input } from "@ui-sdk/solid/input";
import { toast } from "../notifications";
import { Checkbox, CheckboxIndicator } from "@ui-sdk/solid/checkbox";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/solid/dialog";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { animate } from "motion";

import {
  EXIF_ROWS,
  EmptyState,
  FilterSelect,
  PHOTO_PAGE_SIZE,
  SwitchRow,
  TagInput,
  badgeSecondary,
  btnDanger,
  btnOutline,
  btnPrimary,
  cardCls,
  dialogBackdropCls,
  dialogBodyCls,
  dialogContentCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  exifCellCls,
  exifTableCls,
  exifValue,
  focusRing,
  formatExifDateTime,
  fieldCls,
  inputCls,
  labelCls,
  metaCls,
  rowAction,
  dialogContentNarrowCls,
} from "../admin/shared";
import { getJson } from "../api";
import { BlurhashImage } from "../components/BlurhashImage";
import { mergeProcessing, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import { PreviewZoomContent } from "../public/PreviewZoom";
import type { AdminPhotoPage, Album, Photo } from "../types";
import type { TaskKind } from "../server/processing/model";
import { BatchAlbumDialog } from "./BatchAlbumDialog";

/* 卡片操作统一为图标按钮，参考 v3 的简约样式 */
const iconActionCls = `inline-flex size-(--glass-control-height) shrink-0 cursor-pointer items-center justify-center rounded-icon border border-border bg-background p-0 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 ${focusRing}`;
const photoGridCls = "grid grid-cols-2 content-start gap-2 min-[540px]:grid-cols-[repeat(auto-fill,minmax(240px,1fr))] min-[1010px]:min-h-0 min-[1010px]:flex-1";
const photoThumbnailSizeCls = "aspect-3/2 w-full min-[540px]:aspect-auto min-[540px]:h-[180px]";

type PhotoVisibilityField = "show" | "show_on_mainpage";

export function PhotosView(props: {
  albums: Album[];
  /** 概览「最近上传」跳转过来时要定位并打开详情的图片 id（仅挂载时消费一次） */
  focusPhotoId?: string | null;
  onFocusHandled?: () => void;
  onChanged: () => Promise<void>;
}) {
  const [album, setAlbum] = createSignal("");
  const [showStatus, setShowStatus] = createSignal("");
  const [camera, setCamera] = createSignal("");
  const [lens, setLens] = createSignal("");
  const [photos, setPhotos] = createSignal<Photo[]>([]);
  const [total, setTotal] = createSignal(0);
  const [loadedPages, setLoadedPages] = createSignal(0);
  const [hasMore, setHasMore] = createSignal(false);
  const [listLoading, setListLoading] = createSignal(true);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [cameras, setCameras] = createSignal<string[]>([]);
  const [lenses, setLenses] = createSignal<string[]>([]);
  const [version, setVersion] = createSignal(0);
  const [editing, setEditing] = createSignal<Photo | null>(null);
  const [viewing, setViewing] = createSignal<Photo | null>(null);
  const [savingVisibility, setSavingVisibility] = createSignal(false);
  const [batchAlbumIds, setBatchAlbumIds] = createSignal<string[] | null>(null);
  const [batchSelecting, setBatchSelecting] = createSignal(false);
  const [batchIds, setBatchIds] = createSignal<string[]>([]);
  const [batchBusy, setBatchBusy] = createSignal(false);
  const [taskKind, setTaskKind] = createSignal<TaskKind | null>(null);
  const loadedIds = createMemo(() => [...new Set(photos().map((photo) => photo.id))]);
  const selectedIds = createMemo(() => new Set(batchIds()));
  const allLoadedSelected = () => loadedIds().length > 0 && loadedIds().every((id) => selectedIds().has(id));
  const batchActionsDisabled = () => listLoading() || batchBusy() || batchIds().length === 0;

  // focus 只在首次加载时生效，消费后清除，避免刷新被拉回定位页
  let pendingFocus = props.focusPhotoId ?? "";
  let scrollFocusPending = false;
  let listGrid: HTMLDivElement | undefined;
  // 筛选/刷新重置列表并递增代号；旧代号的响应一律丢弃，避免写入错代数据
  let generation = 0;

  const reload = () => setVersion((value) => value + 1);

  createEffect(
    () => [album(), showStatus(), camera(), lens(), version()],
    () => {
      void resetAndLoad();
    },
  );

  createEffect(
    () => true,
    () => {
      void (async () => {
        try {
          const { data } = await getJson<{ data: { cameras: string[]; lenses: string[] } }>(
            "/api/photos/camera-lens-list",
          );
          setCameras(data.cameras);
          setLenses(data.lenses);
        } catch {
          // 相机/镜头筛选列表加载失败时保持为空
        }
      })();
    },
  );

  useProcessingPolling(photos, false, (patches) => {
    if (!patches.size) return;
    setPhotos((list) => list.map((photo) => mergeProcessing(photo, patches)));
    setViewing((current) => current ? mergeProcessing(current, patches) : current);
  });

  // 无限滚动触点：进入视口（含 600px 预载余量）时追加下一页
  let sentinel: HTMLDivElement | undefined;
  let moreObserver: IntersectionObserver | undefined;

  const observeSentinel = (el: HTMLDivElement) => {
    sentinel = el;
    moreObserver?.disconnect();
    moreObserver = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px 0px" },
    );
    moreObserver.observe(el);
  };

  onCleanup(() => moreObserver?.disconnect());

  function buildParams(pageValue: number) {
    const params = new URLSearchParams();
    if (album()) params.set("album", album());
    if (showStatus()) params.set("show", showStatus());
    if (camera()) params.set("camera", camera());
    if (lens()) params.set("lens", lens());
    params.set("page", String(pageValue));
    params.set("pageSize", String(PHOTO_PAGE_SIZE));
    return params.toString();
  }

  // 应用一页结果：替换或追加列表，并同步分页状态与详情栏
  function applyPage(list: Photo[], pageValue: number, pagesValue: number, totalValue: number) {
    setPhotos(list);
    setTotal(totalValue);
    setLoadedPages(pageValue);
    setHasMore(pageValue < pagesValue);
    const current = viewing();
    if (current) {
      setViewing(list.find((item) => item.id === current.id) ?? null);
    }
  }

  // 筛选/刷新：从第 1 页拉起整个列表
  async function resetAndLoad() {
    const gen = generation + 1;
    generation = gen;
    setBatchIds([]);
    setListLoading(true);
    setLoadingMore(false);
    try {
      const params = new URLSearchParams(buildParams(1));
      if (pendingFocus) params.set("focus", pendingFocus);
      const first = await getJson<AdminPhotoPage>(`/api/photos?${params.toString()}`);
      // 消费 focus：详情栏打开目标图片
      const focusId = pendingFocus;
      pendingFocus = "";
      if (focusId) props.onFocusHandled?.();
      if (gen !== generation) return;
      const focused = focusId ? (first.data.find((item) => item.id === focusId) ?? null) : null;
      if (focused) {
        preloadDetailImage(focused);
        setViewing(focused);
      }
      let list = [...first.data];
      // 定位图落在后端页码时（最近上传一般就在第 1 页）按序补齐之前的页，保证列表向上完整
      if (focusId && first.page > 1) {
        const earlier: Photo[] = [];
        for (let pageValue = 1; pageValue < first.page && gen === generation; pageValue += 1) {
          const response = await getJson<AdminPhotoPage>(`/api/photos?${buildParams(pageValue)}`);
          earlier.push(...response.data);
        }
        if (gen !== generation) return;
        list = [...earlier, ...first.data];
      }
      applyPage(list, first.page, first.pages, first.total);
      if ((focused || scrollFocusPending) && listGrid) {
        scrollFocusPending = false;
        listGrid.querySelector("[data-current]")?.scrollIntoView({ block: "nearest" });
      }
    } catch (cause) {
      if (gen === generation) {
        // 失败时关闭追加，避免旧分页状态触发 loadMore 写入错代数据
        setHasMore(false);
        toast.error(cause instanceof Error ? cause.message : "图片加载失败");
      }
    } finally {
      if (gen === generation) {
        setListLoading(false);
        // 重置完成后重挂触点：内容变少时触点可能一直留在预载区内而没有新的交叉事件
        if (sentinel && moreObserver) {
          moreObserver.unobserve(sentinel);
          moreObserver.observe(sentinel);
        }
      }
    }
  }

  // 追加下一页（无限滚动）
  async function loadMore() {
    if (listLoading() || loadingMore() || !hasMore()) return;
    const gen = generation;
    setLoadingMore(true);
    let appended = false;
    try {
      const response = await getJson<AdminPhotoPage>(`/api/photos?${buildParams(loadedPages() + 1)}`);
      if (gen !== generation) return;
      setPhotos((list) => [...list, ...response.data]);
      setTotal(response.total);
      setLoadedPages(response.page);
      setHasMore(response.page < response.pages);
      appended = true;
    } catch (cause) {
      if (gen === generation) toast.error(cause instanceof Error ? cause.message : "加载更多图片失败");
    } finally {
      if (gen === generation) {
        setLoadingMore(false);
        // 重新观察触点：追加后触点可能仍留在 rootMargin 预载区内但没有产生新的
        // 交叉事件，重挂一次让 IO 主动上报当前状态，避免滚到底却不再加载
        if (appended && sentinel && moreObserver) {
          moreObserver.unobserve(sentinel);
          moreObserver.observe(sentinel);
        }
      }
    }
  }

  async function updateVisibility(field: PhotoVisibilityField, checked: boolean) {
    const photo = viewing();
    if (!photo || savingVisibility()) return;
    const patch = { [field]: checked ? 0 : 1 };
    setSavingVisibility(true);
    try {
      const response = await fetch(`/api/photos/${encodeURIComponent(photo.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) throw new Error("更新失败");
      // 静默更新本地数据（列表徽标与详情开关即时反映），不重载列表、不触发骨架屏
      setPhotos((list) => list.map((item) => (item.id === photo.id ? { ...item, ...patch } : item)));
      setViewing((current) => current?.id === photo.id ? { ...current, ...patch } : current);
      toast.success("图片可见性已更新");
      void props.onChanged();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "更新失败");
    } finally {
      setSavingVisibility(false);
    }
  }

  async function retryProcessing(photo: Photo) {
    try {
      const response = await fetch(`/api/photos/${encodeURIComponent(photo.id)}/processing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "retry", priority: 10 }),
      });
      if (!response.ok) throw new Error("重新处理失败");
      const next = { ...photo, processing_status: "pending" as const };
      setPhotos((list) => list.map((item) => item.id === photo.id ? next : item));
      setViewing(next);
      toast.success("已提交重新处理");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "重新处理失败");
    }
  }

  function exitBatchSelection() {
    setBatchSelecting(false);
    setBatchIds([]);
  }

  async function submitTask(kind: TaskKind) {
    const ids = batchIds();
    if (!ids.length || batchBusy()) return;
    setBatchBusy(true);
    try {
      const response = await fetch("/api/admin/tasks/batches", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, ids }),
      });
      const body = await response.json() as { data?: { total: number }; message?: string };
      if (!response.ok || !body.data) throw new Error(body.message ?? "提交任务失败");
      exitBatchSelection();
      toast.success(`已提交任务，${body.data.total} 张图片待检查`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "提交任务失败");
    } finally {
      setBatchBusy(false);
    }
  }

  async function submitBatchDelete() {
    const ids = batchIds();
    if (!batchSelecting() || listLoading() || batchBusy() || ids.length === 0) return;
    setBatchBusy(true);
    try {
      const response = await fetch("/api/photos/batch-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!response.ok) throw new Error("删除失败");
      exitBatchSelection();
      toast.success("批量删除已完成");
      reload();
      void props.onChanged();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "删除失败");
    } finally {
      setBatchBusy(false);
    }
  }

  async function submitBatchVisibility(
    field: PhotoVisibilityField,
    value: 0 | 1,
    successMessage: string,
  ) {
    const ids = batchIds();
    if (!batchSelecting() || listLoading() || batchBusy() || ids.length === 0) return;
    setBatchBusy(true);
    try {
      const response = await fetch("/api/photos/batch-visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, field, value }),
      });
      if (!response.ok) throw new Error("批量更新失败");
      setBatchIds([]);
      toast.success(successMessage);
      reload();
      void props.onChanged();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "批量更新失败");
    } finally {
      setBatchBusy(false);
    }
  }

  function toggleBatch(id: string, checked: boolean) {
    if (listLoading() || batchBusy()) return;
    if (selectedIds().has(id) === checked) return;
    setBatchIds((ids) => checked ? [...ids, id] : ids.filter((value) => value !== id));
  }

  function handlePhotoClick(photo: Photo) {
    if (batchSelecting()) {
      toggleBatch(photo.id, !selectedIds().has(photo.id));
      return;
    }
    preloadDetailImage(photo);
    setViewing(photo);
  }

  const albumOptions = () =>
    props.albums.map((item) => ({ value: item.album_value, label: item.name }));
  // 只有首次加载（还没拿到过数据）才展示骨架屏
  const initialLoading = () => listLoading() && photos().length === 0;
  const batchActionLabel = () => batchSelecting() ? "取消批量操作" : "批量操作";

  return (
    <section class="@container flex flex-col gap-5 min-[1010px]:h-full">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="flex flex-wrap gap-2">
          <FilterSelect
            value={album()}
            placeholder="相册"
            options={albumOptions()}
            onChange={(value) => setAlbum(value)}
          />
          <FilterSelect
            value={showStatus()}
            placeholder="状态"
            options={[
              { value: "0", label: "公开" },
              { value: "1", label: "私有" },
            ]}
            onChange={(value) => setShowStatus(value)}
          />
          <FilterSelect
            value={camera()}
            placeholder="相机"
            options={cameras().map((item) => ({ value: item, label: item }))}
            onChange={(value) => setCamera(value)}
          />
          <FilterSelect
            value={lens()}
            placeholder="镜头"
            options={lenses().map((item) => ({ value: item, label: item }))}
            onChange={(value) => setLens(value)}
          />
        </div>
        <div class="ml-auto flex items-center justify-end gap-2 max-sm:w-full">
          <Show when={total() > 0}>
            <span class={`${metaCls} mr-auto`} aria-live="polite">共 {total()} 张</span>
          </Show>
          <IconButton
            class={`${iconActionCls} data-[selecting]:border-foreground/30 data-[selecting]:bg-muted data-[selecting]:text-foreground`}
            type="button"
            aria-label={batchActionLabel()}
            data-animated-icon-trigger={batchSelecting() ? "" : undefined}
            data-selecting={batchSelecting() ? "" : undefined}
            disabled={batchBusy() || (!batchSelecting() && (listLoading() || total() === 0))}
            onClick={() => {
              if (batchSelecting()) {
                exitBatchSelection();
              } else {
                setViewing(null);
                setBatchSelecting(true);
              }
            }}
          >
            <Show when={batchSelecting()} fallback={<ListChecks class="size-4" aria-hidden="true" />}>
              <XIcon class="size-4" strokeWidth={2} />
            </Show>
          </IconButton>
          <IconButton
            class={iconActionCls}
            type="button"
            aria-label={listLoading() ? "正在刷新" : "刷新"}
            aria-busy={listLoading() ? "true" : undefined}
            disabled={listLoading() || batchBusy()}
            data-animated-icon-trigger=""
            onClick={reload}
          >
            <Show when={listLoading()} fallback={<RefreshCWIcon size={16} />}>
              <LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" />
            </Show>
          </IconButton>
        </div>
      </div>

      {/* 首次加载展示骨架屏；已有数据时保留旧列表并压暗，筛选/翻页不闪烁 */}
      <Show when={!initialLoading()} fallback={<PhotoGridSkeleton />}>
        <Show
          when={total() > 0}
          fallback={
            <EmptyState
              title="还没有照片"
              detail={album() || showStatus() || camera() || lens() ? "没有符合筛选条件的照片。" : "通过「上传图片」页写入第一条记录。"}
            />
          }
        >
          <div
            class={`flex gap-3.5 min-[1010px]:min-h-0 min-[1010px]:flex-1 transition-opacity duration-200 ${listLoading() ? "pointer-events-none opacity-50" : ""}`}
            aria-busy={listLoading() ? "true" : undefined}
          >
            <div class="min-w-0 flex-1 min-[1010px]:flex min-[1010px]:min-h-0 min-[1010px]:flex-col">
              <div
                ref={listGrid}
                class={`${photoGridCls} no-scrollbar min-[1010px]:overflow-y-auto ${batchSelecting() ? "pb-[calc(9rem+env(safe-area-inset-bottom))] min-[760px]:pb-20" : ""}`}
              >
                <For each={photos()}>
                  {(photo) => (
                    <article
                      class={`${cardCls} ${photoThumbnailSizeCls} group relative overflow-hidden`}
                      data-current={viewing()?.id === photo.id ? "" : undefined}
                    >
                      <Button
                        class="absolute inset-0 block size-full cursor-pointer border-0 bg-secondary p-0 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        type="button"
                        aria-label={`${batchSelecting() ? (selectedIds().has(photo.id) ? "取消选择" : "选择") : "查看"} ${photo.title || photo.image_name || "图片"}`}
                        aria-pressed={batchSelecting() ? (selectedIds().has(photo.id) ? "true" : "false") : undefined}
                        onClick={() => handlePhotoClick(photo)}
                      >
                        <BlurhashImage
                          class="size-full bg-secondary"
                          hoverZoom
                          src={photoPreviewSource(photo)}
                          originalSrc={photo.url}
                          blurhash={photo.blurhash}
                          loading="lazy"
                        />
                        <Show when={!photoPreviewSource(photo) && photoProcessingLabel(photo.processing_status)}>
                          {(label) => <span class="absolute inset-x-2 bottom-2 text-center text-xs text-muted-foreground">{label()}</span>}
                        </Show>
                      </Button>
                      <Show when={photoPreviewSource(photo)}>
                        <div class="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-3 pb-2.5 pt-10 text-left opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-within:opacity-100 group-data-current:opacity-100">
                          <span class="truncate text-sm font-semibold text-white">
                            {photo.title || photo.image_name || photo.id}
                          </span>
                          <span class="truncate text-xs text-white/85">
                            {[photo.album_name, photoFormat(photo), `${photo.width} × ${photo.height}`]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          <Show when={photo.show !== 0 || (photo.labels?.length ?? 0) > 0}>
                            <div class="flex flex-wrap gap-1.5">
                              <Show when={photo.show !== 0}>
                                <span class="rounded-full bg-white/25 px-2 py-0.5 text-xs text-white">私有</span>
                              </Show>
                              <For each={(photo.labels ?? []).slice(0, 3)}>
                                {(tag) => (
                                  <span class="rounded-full bg-white/25 px-2 py-0.5 text-xs text-white">{tag}</span>
                                )}
                              </For>
                            </div>
                          </Show>
                        </div>
                      </Show>
                      <Show when={batchSelecting()}>
                        <Checkbox
                          class={`absolute top-2 right-2 z-10 size-6 cursor-pointer rounded-md border border-foreground/30 bg-background/95 text-foreground shadow-sm data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground disabled:cursor-default ${focusRing}`}
                          aria-label={`选择 ${photo.title || photo.image_name || photo.id}`}
                          checked={selectedIds().has(photo.id)}
                          disabled={listLoading() || batchBusy()}
                          onCheckedChange={(checked) => toggleBatch(photo.id, checked === true)}
                        >
                          <CheckboxIndicator aria-hidden="true"><Check class="size-full" /></CheckboxIndicator>
                        </Checkbox>
                      </Show>
                    </article>
                  )}
                </For>
                <Show when={loadingMore()}>
                  <div class="col-span-full flex items-center justify-center py-4" aria-live="polite">
                    <div class="h-6 w-36 rounded-full bg-black/10 motion-safe:animate-pulse" />
                  </div>
                </Show>
                {/* 无限滚动触点：永远挂在网格内容底部，靠 IntersectionObserver 触发追加 */}
                <div ref={observeSentinel} class="col-span-full h-px" aria-hidden="true" />
              </div>
            </div>
            <Show when={viewing()}>
              <PhotoInspector
                photo={viewing()!}
                onEdit={() => {
                  const current = viewing();
                  if (current) setEditing(current);
                }}
                savingVisibility={savingVisibility()}
                onToggleVisibility={(field, checked) => void updateVisibility(field, checked)}
                onRetryProcessing={() => {
                  const current = viewing();
                  if (current) void retryProcessing(current);
                }}
                onClose={() => setViewing(null)}
              />
            </Show>
          </div>
        </Show>
      </Show>

      <Show when={editing()}>
        {(photo) => (
          <PhotoEditDialog
            photo={photo()}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              reload();
              void props.onChanged();
            }}
          />
        )}
      </Show>

      <Show when={batchAlbumIds()}>
        {(ids) => (
          <BatchAlbumDialog
            ids={ids()}
            albums={props.albums}
            onClose={() => setBatchAlbumIds(null)}
            onSaved={() => {
              setBatchAlbumIds(null);
              reload();
              void props.onChanged();
            }}
          />
        )}
      </Show>

      <Show when={batchSelecting()}>
        <div class="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3 pb-[env(safe-area-inset-bottom)]">
          <div role="group" aria-label="图片批量操作" class="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1.5 rounded-2xl border border-border bg-card/95 px-2.5 py-2 shadow-xl supports-[backdrop-filter]:backdrop-blur-md">
            <div class="flex items-center gap-1.5 whitespace-nowrap max-[699px]:w-full max-[699px]:justify-center">
              <span class={`${metaCls} px-2 tabular-nums`} aria-live="polite">
                {batchBusy() ? "处理中…" : `已选 ${batchIds().length} 张`}
              </span>
              <Button
                class={rowAction}
                disabled={listLoading() || batchBusy() || loadedIds().length === 0}
                onClick={() => setBatchIds(allLoadedSelected() ? [] : loadedIds())}
              >
                {allLoadedSelected() ? "取消全选" : "全选"}
              </Button>
            </div>
            <Button class={btnOutline} disabled={batchActionsDisabled()} onClick={() => setBatchAlbumIds([...batchIds()])}>
              <FolderInput class="size-4" aria-hidden="true" />
              修改相册
            </Button>
            <Menu>
              <MenuTrigger class={btnOutline} disabled={batchActionsDisabled()}>处理图片</MenuTrigger>
              <MenuContent side="top" sideOffset={6}>
                <MenuItem value="exif" onSelect={() => { setTaskKind("exif"); }}>更新 EXIF</MenuItem>
                <MenuItem value="compression" onSelect={() => { setTaskKind("compression"); }}>更新压缩图</MenuItem>
              </MenuContent>
            </Menu>
            <div class="flex items-center gap-1.5 whitespace-nowrap">
              <Button class={btnOutline} disabled={batchActionsDisabled()} onClick={() => void submitBatchVisibility("show", 0, "已显示所选图片")}>
                显示
              </Button>
              <Button class={btnOutline} disabled={batchActionsDisabled()} onClick={() => void submitBatchVisibility("show", 1, "已隐藏所选图片")}>
                隐藏
              </Button>
            </div>
            <div class="flex items-center gap-1.5 whitespace-nowrap">
              <Button class={btnOutline} disabled={batchActionsDisabled()} onClick={() => void submitBatchVisibility("show_on_mainpage", 0, "已将所选图片设为首页显示")}>
                首页显示
              </Button>
              <Button class={btnOutline} disabled={batchActionsDisabled()} onClick={() => void submitBatchVisibility("show_on_mainpage", 1, "已取消所选图片的首页显示")}>
                首页隐藏
              </Button>
            </div>
            <AlertDialog onOpenChange={(open, details) => {
              if (!open && details.returnValue === "confirm") void submitBatchDelete();
            }}>
              <AlertDialogTrigger
                class={btnDanger}
                disabled={batchActionsDisabled()}
                data-animated-icon-trigger=""
              >
                <DeleteIcon size={16} class="shrink-0" />
                删除
              </AlertDialogTrigger>
              <AlertDialogBackdrop class={dialogBackdropCls} />
              <AlertDialogContent
                class="fixed z-50 flex w-[min(420px,calc(100%-24px))] flex-col p-0"
              >
                <header class={dialogHeadingCls}>
                  <AlertDialogTitle class={dialogTitleCls}>批量删除照片</AlertDialogTitle>
                </header>
                <AlertDialogDescription class="m-0 px-4 py-4 text-sm text-foreground">
                  确定删除选中的 {batchIds().length} 张照片？此操作无法撤销。
                </AlertDialogDescription>
                <footer class={dialogFooterCls}>
                  <AlertDialogClose class={btnOutline}>取消</AlertDialogClose>
                  <AlertDialogClose
                    class={btnDanger}
                    value="confirm"
                    disabled={batchActionsDisabled()}
                    data-animated-icon-trigger=""
                    data-agent-confirm={`删除已选的 ${batchIds().length} 张照片`}
                  >
                    <DeleteIcon size={16} class="shrink-0" />
                    确认删除
                  </AlertDialogClose>
                </footer>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </Show>
      <AlertDialog open={taskKind() !== null} onOpenChange={(open, details) => {
        if (open) return;
        const kind = taskKind();
        setTaskKind(null);
        if (kind && details.returnValue === "confirm") void submitTask(kind);
      }}>
        <AlertDialogBackdrop class={dialogBackdropCls} />
        <AlertDialogContent class={dialogContentNarrowCls}>
          <div class="grid gap-2 px-5 py-5">
            <AlertDialogTitle class={dialogTitleCls}>{taskKind() === "exif" ? "更新 EXIF" : "更新压缩图"}</AlertDialogTitle>
            <AlertDialogDescription class="text-sm text-muted-foreground">
              {taskKind() === "exif"
                ? `从 ${batchIds().length} 张原图重新读取 EXIF 和拍摄位置，替换现有记录。`
                : `为 ${batchIds().length} 张图片生成两档 AVIF，分别用于缩略图和单列画廊。`}
            </AlertDialogDescription>
          </div>
          <div class={dialogFooterCls}>
            <AlertDialogClose class={btnOutline} value="cancel">取消</AlertDialogClose>
            <AlertDialogClose class={btnPrimary} value="confirm">加入任务队列</AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>

    </section>
  );
}

/* 首次加载骨架屏：列模板与卡片高度对齐真实网格，加载完成后不产生布局跳动 */
function PhotoGridSkeleton() {
  return (
    <div class="flex gap-3.5 min-[1010px]:min-h-0 min-[1010px]:flex-1" aria-hidden="true">
      <div class="min-w-0 flex-1 min-[1010px]:flex min-[1010px]:min-h-0 min-[1010px]:flex-col">
        <div class={`${photoGridCls} min-[1010px]:overflow-hidden`}>
          <For each={Array.from({ length: 12 })}>
            {() => <div class={`${photoThumbnailSizeCls} rounded-md bg-black/10 motion-safe:animate-pulse`} />}
          </For>
        </div>
      </div>
    </div>
  );
}

/* 悬浮信息用：从文件名/链接后缀推断格式（JPG、WEBP…），取不到则返回空串 */
function photoFormat(photo: Photo) {
  const source = photo.image_name || photo.url || "";
  const match = /\.([a-zA-Z0-9]+)(?:[?#]|$)/.exec(source);
  return match ? match[1].toUpperCase() : "";
}

/* 点击卡片即预载详情大图：网络加载与滑入动画并行，等详情内容挂载时多半已进缓存；视频不预载 */
function preloadDetailImage(photo: Photo) {
  if (photo.type === 2) return;
  const url = photoPreviewSource(photo);
  if (!url) return;
  const img = new Image();
  img.src = url;
}

function PhotoEditDialog(props: { photo: Photo; onClose: () => void; onSaved: () => void }) {
  const [draft, setDraft] = createSignal<Photo>({
    ...props.photo,
    labels: props.photo.labels ? [...props.photo.labels] : [],
  });
  const [pending, setPending] = createSignal(false);
  const update = (patch: Partial<Photo>) => setDraft({ ...draft(), ...patch });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const current = draft();
    setPending(true);
    try {
      const response = await fetch(`/api/photos/${encodeURIComponent(current.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: current.title ?? null,
          detail: current.detail ?? null,
          sort: current.sort,
          labels: current.labels ?? [],
          show: current.show,
          show_on_mainpage: current.show_on_mainpage,
        }),
      });
      if (!response.ok) throw new Error("更新失败");
      toast.success("图片已保存");
      props.onSaved();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "更新失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog defaultOpen onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={`${dialogContentCls} w-[min(520px,100%)]`} aria-label="编辑图片">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class={dialogHeadingCls}>
            <DialogTitle class={dialogTitleCls}>编辑图片</DialogTitle>
            <DialogClose class={rowAction}>关闭</DialogClose>
          </header>
          <div class={dialogBodyCls}>
            <label class={`${fieldCls} ${labelCls}`}>
              标题
              <Input
                class={inputCls}
                value={draft().title ?? ""}
                placeholder="请输入图片标题"
                onValueChange={(value) => update({ title: value })}
              />
            </label>
            <label class={`${fieldCls} ${labelCls}`}>
              详情
              <Input
                class={inputCls}
                value={draft().detail ?? ""}
                placeholder="请输入图片详情"
                onValueChange={(value) => update({ detail: value })}
              />
            </label>
            <TagInput
              tags={draft().labels ?? []}
              placeholder="添加标签后回车"
              onChange={(tags) => update({ labels: tags })}
            />
            <SwitchRow
              label="显示状态"
              detail="关闭后图片不会在前台显示"
              checked={draft().show === 0}
              onChange={(checked) => update({ show: checked ? 0 : 1 })}
            />
            <SwitchRow
              label="首页显示"
              detail="开启后图片会显示在首页"
              checked={draft().show_on_mainpage === 0}
              onChange={(checked) => update({ show_on_mainpage: checked ? 0 : 1 })}
            />
          </div>
          <footer class={dialogFooterCls}>
            <Button class={btnPrimary} type="submit" disabled={pending()}>
              {pending() ? "更新中…" : "更新"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* 图片详情栏 —— 替代弹窗，宽约两张卡片，滑入动画；窄容器时悬浮在右侧 */
type InspectorBodyProps = {
  photo: Photo;
  savingVisibility: boolean;
  onToggleVisibility: (field: PhotoVisibilityField, checked: boolean) => void;
};

function PhotoInspector(props: InspectorBodyProps & {
  onEdit: () => void;
  onRetryProcessing: () => void;
  onClose: () => void;
}) {
  const photo = () => props.photo;
  const originalUrl = () => {
    const source = photo().type === 2 ? photo().video_url || photo().url : photo().url;
    if (!source) return null;
    try {
      const url = new URL(source, window.location.href);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
    } catch {
      return null;
    }
  };
  const originalLabel = () => photo().type === 2 ? "查看原视频" : "查看原图";
  const [originalOpen, setOriginalOpen] = createSignal(false);
  let inspector!: HTMLElement;
  // 两段式挂载：外壳（标题栏+骨架）随滑入动画先上屏，动画结束后再挂大图/EXIF 等重内容，
  // 避免首帧「建 DOM + 网格重排 + 图片解码」和动画抢主线程导致卡顿
  const [ready, setReady] = createSignal(false);
  let disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  createEffect(
    () => true,
    () => {
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
        setReady(true);
        return;
      }
      const entrance = animate(inspector, { opacity: [0, 1], x: [36, 0] }, { duration: 0.35, ease: [0.22, 1, 0.36, 1] });
      // 结束或被打断（面板卸载）都放行；已卸载则不再置位
      entrance.finished.then(
        () => {
          if (!disposed) setReady(true);
        },
        () => {
          if (!disposed) setReady(true);
        },
      );
    },
  );

  return (
    <aside
      ref={inspector}
      class={`${cardCls} flex flex-col overflow-hidden @max-[1009px]:fixed @max-[1009px]:inset-y-3 @max-[1009px]:right-3 @max-[1009px]:z-40 @max-[1009px]:w-[min(494px,calc(100vw-24px))] @min-[1010px]:h-full @min-[1010px]:w-[494px] @min-[1010px]:shrink-0`}
      aria-label="图片详情"
    >
      <header class="flex flex-none items-center justify-between gap-2 border-b border-border px-3.5 py-2.5">
        <h2 class="m-0 min-w-0 truncate text-sm font-semibold text-foreground">
          {photo().title || photo().image_name || photo().id}
        </h2>
        <div class="flex flex-none gap-1.5">
          <Show when={photo().media_managed && photo().processing_status === "failed"}>
            <Button class={rowAction} type="button" onClick={() => props.onRetryProcessing()}>
              重试处理
            </Button>
          </Show>
          <Show when={originalUrl()}>
            {(url) => (
              <Dialog open={originalOpen()} onOpenChange={setOriginalOpen}>
                <DialogTrigger render={(trigger) => (
                  <IconButton {...trigger} class={iconActionCls} aria-label={originalLabel()}>
                    <Maximize class="size-4" aria-hidden="true" />
                  </IconButton>
                )} />
                <Show when={photo().type === 2} fallback={
                  <Show when={originalOpen() && url()} keyed>{(source) => (
                    <PreviewZoomContent source={source} title={photo().title || photo().image_name || "原图"} />
                  )}</Show>
                }>
                  <DialogBackdrop class={dialogBackdropCls} />
                  <DialogContent class={dialogContentCls}>
                    <header class={`${dialogHeadingCls} gap-3`}>
                      <DialogTitle class={`${dialogTitleCls} min-w-0 truncate`}>
                        {photo().title || photo().image_name || originalLabel()}
                      </DialogTitle>
                      <DialogClose class={rowAction}>关闭</DialogClose>
                    </header>
                    <Show when={url()} keyed>{(source) => (
                      <OriginalVideo source={source} label={photo().title || photo().image_name || "原视频"} />
                    )}</Show>
                  </DialogContent>
                </Show>
              </Dialog>
            )}
          </Show>
          <IconButton
            class={iconActionCls}
            type="button"
            aria-label="编辑图片"
            data-animated-icon-trigger=""
            onClick={() => props.onEdit()}
          >
            <FilePenLineIcon size={16} />
          </IconButton>
          <IconButton class={iconActionCls} type="button" data-animated-icon-trigger="" aria-label="关闭详情" onClick={props.onClose}>
            <XIcon class="size-4" strokeWidth={2} />
          </IconButton>
        </div>
      </header>
      <div class="no-scrollbar min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
        <Show when={ready()} fallback={<InspectorSkeleton />}>
          <InspectorBody
            photo={photo()}
            savingVisibility={props.savingVisibility}
            onToggleVisibility={props.onToggleVisibility}
          />
        </Show>
      </div>
    </aside>
  );
}

function OriginalVideo(props: { source: string; label: string }) {
  const [status, setStatus] = createSignal<"loading" | "ready" | "error">("loading");

  return (
    <div class="relative grid h-[min(68dvh,42rem)] min-h-0 place-items-center overflow-hidden bg-muted">
      <Show when={status() !== "error"} fallback={<p class="px-4 text-center text-sm text-muted-foreground" role="status">无法预览原文件</p>}>
        <video class="absolute inset-0 size-full object-contain" src={props.source} aria-label={props.label} controls playsinline preload="metadata"
          onLoadedMetadata={() => setStatus("ready")} onError={() => setStatus("error")} />
        <Show when={status() === "loading"}>
          <p class="pointer-events-none absolute rounded-md bg-background px-3 py-1.5 text-sm text-muted-foreground" role="status">正在加载原文件…</p>
        </Show>
      </Show>
    </div>
  );
}

/* 详情栏重内容：大图/视频、标签、EXIF、元信息与开关。骨架期不挂载，滑入动画结束后整块上屏，
   数据渲染和入场动画错开，互不抢帧 */
function InspectorBody(props: InspectorBodyProps) {
  const photo = () => props.photo;

  const exifRows = () =>
    EXIF_ROWS.map((row) => {
      const raw = exifValue(photo().exif, row.key);
      return {
        label: row.label,
        value: row.key === "dateTime" && raw ? formatExifDateTime(raw) : raw,
      };
    }).filter((row) => row.value);

  return (
    <>
      <Show
        when={photo().type === 2 && photo().video_url}
        fallback={
          <BlurhashImage
            class="aspect-[3/2] w-full rounded-md bg-secondary"
            src={photoPreviewSource(photo())}
            originalSrc={photo().url}
            blurhash={photo().blurhash}
            alt={photo().detail ?? ""}
          />
        }
      >
        <video
          class="aspect-[3/2] w-full rounded-md bg-secondary object-cover"
          src={photo().video_url ?? ""}
          controls
          muted
          loop
          playsinline
        />
      </Show>
      <Show when={(photo().labels ?? []).length > 0}>
        <div class="mt-3 flex flex-wrap gap-1.5">
          <For each={photo().labels ?? []}>
            {(tag) => <span class={`${badgeSecondary} cursor-default`}>{tag}</span>}
          </For>
        </div>
      </Show>
      <Show when={exifRows().length > 0}>
        <table class={`${exifTableCls} mt-3`}>
          <thead>
            <tr>
              <th class={exifCellCls}>参数</th>
              <th class={exifCellCls}>值</th>
            </tr>
          </thead>
          <tbody>
            <For each={exifRows()}>
              {(row) => (
                <tr>
                  <td class={`${exifCellCls} text-muted-foreground`}>{row.label}</td>
                  <td class={exifCellCls}>{row.value}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </Show>
      <div class="mt-3 grid gap-2">
        <div class="flex justify-between gap-3 rounded-lg border border-border bg-secondary px-3 py-2">
          <span class="text-xs text-muted-foreground">详情</span>
          <strong class="text-[0.82rem] font-medium text-foreground">{photo().detail || "—"}</strong>
        </div>
        <div class="flex justify-between gap-3 rounded-lg border border-border bg-secondary px-3 py-2">
          <span class="text-xs text-muted-foreground">尺寸</span>
          <strong class="text-[0.82rem] font-medium text-foreground">{photo().width} × {photo().height}</strong>
        </div>
        <div class="flex justify-between gap-3 rounded-lg border border-border bg-secondary px-3 py-2">
          <span class="text-xs text-muted-foreground">经纬度</span>
          <strong class="text-[0.82rem] font-medium text-foreground">{photo().lon || "—"} / {photo().lat || "—"}</strong>
        </div>
      </div>
      <div class="mt-3 grid gap-2">
        <SwitchRow
          label="显示状态"
          detail="关闭后图片不会在前台显示"
          checked={photo().show === 0}
          disabled={props.savingVisibility}
          onChange={(checked) => props.onToggleVisibility("show", checked)}
        />
        <SwitchRow
          label="首页显示"
          checked={photo().show_on_mainpage === 0}
          disabled={props.savingVisibility}
          onChange={(checked) => props.onToggleVisibility("show_on_mainpage", checked)}
        />
      </div>
    </>
  );
}

/* 详情栏内容挂载前的骨架占位：块面布局对齐真实内容，动画期间不留空白 */
function InspectorSkeleton() {
  return (
    <div class="grid gap-3" aria-hidden="true">
      <div class="aspect-[3/2] w-full rounded-md bg-secondary motion-safe:animate-pulse" />
      <div class="h-9 rounded-lg bg-secondary motion-safe:animate-pulse" />
      <div class="h-9 rounded-lg bg-secondary motion-safe:animate-pulse" />
    </div>
  );
}

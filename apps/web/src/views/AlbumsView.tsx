import { Search } from "@lucide/solid";
import { DeleteIcon, FilePenLineIcon, XIcon } from "@picimpact/utils/icons";
import { Button } from "@ui-sdk/solid/button";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog";
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from "@ui-sdk/solid/dialog";
import { Field, FieldLabel } from "@ui-sdk/solid/field";
import { Input, InputGroup } from "@ui-sdk/solid/input";
import { NumberInput, NumberInputControl, NumberInputGroup } from "@ui-sdk/solid/number-input";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/solid/segmented-control";
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { Textarea } from "@ui-sdk/solid/textarea";
import { toast } from "../notifications";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import { isReservedAlbumRoute } from "../album-route";
import {
  ChoiceSelect,
  SwitchRow,
  albumHref,
  btnDanger,
  btnOutline,
  btnPrimary,
  cardCls,
  dialogBackdropCls,
  fieldCls,
  focusRing,
  inputCls,
  labelCls,
  badgeSecondary,
  segmentedItemCls,
  segmentedTrackCls,
  switchCls,
  switchThumbCls,
} from "../admin/shared";
import { BlurhashImage } from "../components/BlurhashImage";
import { IconTooltip } from "../components/IconTooltip";
import { mergeProcessing, photoPreviewSource, useProcessingPolling } from "../media-client";
import type { AdminPhotoPage, Album, Photo } from "../types";
import { getAlbumWorkspace, type AlbumFilter } from "./album-workspace";

const THEME_OPTIONS = [
  { value: "0", label: "默认样式" },
  { value: "1", label: "简约样式" },
  { value: "2", label: "拍立得样式" },
];

const IMAGE_SORTING_OPTIONS = [
  { value: 1, label: "上传时间 新→旧" },
  { value: 2, label: "拍摄时间 新→旧" },
  { value: 3, label: "上传时间 旧→新" },
  { value: 4, label: "拍摄时间 旧→新" },
];

const FILTERS: { value: AlbumFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "public", label: "公开" },
  { value: "hidden", label: "隐藏" },
];

const textActionCls = "inline-flex h-(--glass-control-height) cursor-pointer items-center border-0 bg-transparent px-0 text-sm shadow-none hover:bg-transparent hover:underline hover:underline-offset-4 disabled:opacity-50";
const albumRefreshWarning = "更改已保存，但相册列表刷新失败。请重新加载页面。";

export function AlbumsView(props: {
  albums: Album[];
  onChanged: () => Promise<Album[]>;
}) {
  const [query, setQuery] = createSignal("");
  const [filter, setFilter] = createSignal<AlbumFilter>("all");
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [editor, setEditor] = createSignal<{ album: Album | null } | null>(null);
  const [deleting, setDeleting] = createSignal<Album | null>(null);
  const [deletePending, setDeletePending] = createSignal(false);
  const [togglingId, setTogglingId] = createSignal<string | null>(null);
  const workspace = createMemo(() =>
    getAlbumWorkspace(props.albums, query(), filter(), selectedId()),
  );
  const editing = () => Boolean(editor() || deleting());
  const busy = () => editing() || togglingId() !== null;
  let inspector!: HTMLElement;
  let list!: HTMLElement;
  let editTrigger: HTMLElement | null = null;
  let deleteTrigger: HTMLElement | null = null;

  function openEditor(album: Album | null, trigger: Element | null) {
    editTrigger = trigger instanceof HTMLElement ? trigger : null;
    setEditor({ album });
  }

  function closeEditor() {
    setEditor(null);
    queueMicrotask(() => {
      (editTrigger?.isConnected ? editTrigger : inspector.querySelector<HTMLElement>(".album-edit") ?? inspector).focus();
    });
  }

  function selectAlbum(album: Album) {
    setSelectedId(album.id);
    if (inspector.offsetTop >= list.offsetTop + list.offsetHeight) {
      inspector.focus();
    }
  }

  async function reloadAfterChange() {
    try {
      return await props.onChanged();
    } catch {
      toast.warning(albumRefreshWarning);
    }
  }

  async function onSaved(path: string, album: Album | null) {
    const updated = await reloadAfterChange();
    const saved = updated?.find((item) =>
      album ? item.id === album.id : item.album_value === path,
    );
    if (saved) {
      if (getAlbumWorkspace([saved], query(), filter(), saved.id).rows.length === 0) {
        setQuery("");
        setFilter("all");
      }
      setSelectedId(saved.id);
    }
    if (updated) toast.success(album ? "相册已保存" : "相册已新建");
    setEditor(null);
    queueMicrotask(() => inspector.focus());
  }

  function toggleShow(album: Album) {
    if (busy()) return;
    const show = album.show === 0 ? 1 : 0;
    setTogglingId(album.id);
    toast.promise(
      async () => {
        try {
          const response = await fetch(`/api/albums/${encodeURIComponent(album.id)}/show`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ show }),
          });
          if (!response.ok) throw new Error("更新失败");
          await props.onChanged().catch(() => {
            throw new Error(albumRefreshWarning);
          });
        } finally {
          setTogglingId(null);
        }
      },
      {
        loading: "正在更新相册公开状态…",
        success: show === 0 ? "相册已公开" : "相册已隐藏",
        error: (cause) => (cause instanceof Error ? cause.message : "更新失败"),
      },
    );
  }

  async function confirmDelete() {
    const album = deleting();
    if (!album || deletePending()) return;
    setDeletePending(true);
    try {
      const response = await fetch(`/api/albums/${encodeURIComponent(album.id)}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("删除失败");
      const updated = await reloadAfterChange();
      setDeleting(null);
      if (updated) toast.success("相册已删除");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "删除失败");
    } finally {
      setDeletePending(false);
    }
  }

  return (
    <section class="@container h-full" aria-label="相册管理">
      <div class="grid grid-cols-1 gap-4 @min-[680px]:h-full @min-[680px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] @min-[680px]:grid-rows-[minmax(0,1fr)]">
        <section class={`${cardCls} flex min-h-0 min-w-0 flex-col`} aria-label="相册列表" ref={list}>
          <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border p-3 @max-[410px]:grid @max-[410px]:grid-cols-1">
            <SegmentedControl
              class={segmentedTrackCls}
              aria-label="前台展示筛选"
              value={filter()}
              disabled={editing()}
              onValueChange={(next) => {
                if (next) setFilter(next as AlbumFilter);
              }}
            >
              <SegmentedControlIndicator />
              <For each={FILTERS}>
                {(item) => (
                  <SegmentedControlItem class={segmentedItemCls} value={item.value}>
                    {item.label}
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
            <div class="ml-auto flex w-[312px] max-w-full items-center gap-2 @max-[410px]:w-full">
              <InputGroup class="flex min-w-0 flex-1 items-center gap-0 border border-input bg-card p-0 text-muted-foreground">
                <span class="grid h-full w-(--glass-control-height) flex-none place-items-center border-r border-border" aria-hidden="true">
                  <Search class="size-4 flex-none" />
                </span>
                <Input
                  type="search"
                  class="w-full min-w-0 border-0 bg-transparent px-2 text-sm text-foreground shadow-none"
                  aria-label="搜索名称或路径"
                  placeholder="搜索名称或路径"
                  value={query()}
                  disabled={editing()}
                  onValueChange={setQuery}
                />
              </InputGroup>
              <Button
                class={`${btnPrimary} whitespace-nowrap`}
                type="button"
                onClick={(event) => {
                  if (editor()?.album) inspector.querySelector<HTMLInputElement>("input")?.focus();
                  if (!busy()) openEditor(null, event.currentTarget);
                }}
              >
                新建相册
              </Button>
            </div>
          </div>
          <div
            class="overflow-auto [--album-header-height:2rem] [--album-row-height:calc(3.5rem+1px)] @max-[680px]:h-[calc(var(--album-header-height)+var(--album-row-height)*var(--album-row-count))] @max-[680px]:max-h-[min(42vh,440px)] @max-[680px]:[scrollbar-gutter:stable] @min-[680px]:no-scrollbar @min-[680px]:min-h-0 @min-[680px]:flex-1 @min-[680px]:overscroll-contain"
            style={{ "--album-row-count": Math.max(2, props.albums.length) }}
          >
            <table class="w-full table-fixed border-separate border-spacing-0 text-left">
              <thead>
                <tr>
                  <th scope="col" class="sticky top-0 z-[1] h-(--album-header-height) border-b border-border bg-muted px-3 text-left text-xs font-medium text-muted-foreground">
                    相册名
                  </th>
                  <th scope="col" class="sticky top-0 z-[1] w-[28%] border-b border-border bg-muted px-3 text-left text-xs font-medium text-muted-foreground">
                    路径
                  </th>
                  <th scope="col" class="sticky top-0 z-[1] w-[22%] border-b border-border bg-muted px-3 text-left text-xs font-medium text-muted-foreground @max-[410px]:hidden">
                    主题
                  </th>
                  <th scope="col" class="sticky top-0 z-[1] w-[104px] border-b border-border bg-muted px-3 text-left text-xs font-medium text-muted-foreground">
                    公开状态
                  </th>
                </tr>
              </thead>
              <tbody>
                <For each={workspace().rows} keyed={(album) => album.id}>
                  {(album) => (
                    <tr
                      class={["h-(--album-row-height) transition-colors hover:bg-muted data-current:bg-accent motion-reduce:transition-none", { "cursor-pointer": !editing() }]}
                      data-current={workspace().selected?.id === album().id ? "" : undefined}
                      onClick={(event) => {
                        if (editing()) return;
                        if (event.target instanceof Element && event.target.closest("button, label")) return;
                        selectAlbum(album());
                      }}
                    >
                      <td class="border-b border-border">
                        <Button
                          class="album-row-action block h-14 w-full cursor-pointer truncate border-0 bg-transparent px-3 py-2 text-left text-sm font-medium text-foreground shadow-none hover:bg-transparent aria-[current=true]:underline aria-[current=true]:underline-offset-4"
                          type="button"
                          aria-current={
                            workspace().selected?.id === album().id ? "true" : undefined
                          }
                          title={album().name}
                          disabled={editing()}
                          onClick={() => selectAlbum(album())}
                        >
                          {album().name}
                        </Button>
                      </td>
                      <td class="border-b border-border px-3 py-2 text-xs text-muted-foreground">
                        <span class="block truncate font-mono" title={albumHref(album().album_value)}>
                          {albumHref(album().album_value)}
                        </span>
                      </td>
                      <td class="border-b border-border px-3 py-2 text-[0.82rem] text-muted-foreground @max-[410px]:hidden">
                        <span class={`${badgeSecondary} max-w-full truncate`}>
                          {THEME_OPTIONS.find((item) => item.value === album().theme)?.label ??
                            "默认样式"}
                        </span>
                      </td>
                      <td class="border-b border-border px-3">
                        <AlbumStatusToggle
                          album={album()}
                          disabled={editing()}
                          syncing={togglingId() !== null}
                          onToggle={() => toggleShow(album())}
                        />
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
            <Show when={!workspace().rows.length}>
              <div class="grid min-h-[calc(var(--album-row-height)*2)] content-center gap-1.5 px-5 py-4 text-center">
                <p class="text-sm font-medium text-foreground">
                  {props.albums.length ? "没有匹配的相册" : "还没有相册"}
                </p>
                <p class="text-sm leading-relaxed text-muted-foreground">
                  {props.albums.length
                    ? "试试其他关键词或切换筛选条件。"
                    : "点击「新建相册」创建第一个相册。"}
                </p>
              </div>
            </Show>
          </div>
          <footer class="mt-auto flex shrink-0 items-center justify-between gap-2 border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">
            <span class="tabular-nums">
              {workspace().rows.length === props.albums.length
                ? `共 ${props.albums.length} 个相册`
                : `显示 ${workspace().rows.length} 个，共 ${props.albums.length} 个`}
            </span>
            <span>按相册顺序排列</span>
          </footer>
        </section>
        <aside
          class={`${cardCls} flex min-h-0 min-w-0 flex-col @min-[680px]:no-scrollbar @min-[680px]:overflow-y-auto @min-[680px]:overscroll-contain @min-[680px]:[&>*]:shrink-0`}
          aria-label="相册详情"
          tabindex={-1}
          ref={inspector}
        >
          <Show
            when={editor()?.album}
            keyed
            fallback={
              <Show
                when={workspace().selected}
                fallback={<p class="p-4.5 text-[0.85rem] text-muted-foreground">相册详情将在这里显示。</p>}
              >
                {(album) => (
                  <AlbumDetails
                    album={album()}
                    busy={busy()}
                    onEdit={(trigger) => openEditor(album(), trigger)}
                    onToggle={() => toggleShow(album())}
                    onDelete={(trigger) => {
                      deleteTrigger = trigger;
                      setDeleting(album());
                    }}
                  />
                )}
              </Show>
            }
          >
            {(album) => (
              <AlbumEditor
                album={album}
                albums={props.albums}
                onClose={closeEditor}
                onSaved={(path) => onSaved(path, album)}
              />
            )}
          </Show>
        </aside>
      </div>
      <Show when={editor()?.album === null}>
        <AlbumEditor
          album={null}
          albums={props.albums}
          onClose={closeEditor}
          onSaved={(path) => onSaved(path, null)}
        />
      </Show>
      <Show when={deleting()} keyed>
        {(album) => (
          <DeleteAlbumDialog
            album={album}
            pending={deletePending()}
            returnFocus={() => deleteTrigger}
            onClose={() => {
              setDeleting(null);
              queueMicrotask(() => deleteTrigger?.focus());
            }}
            onConfirm={confirmDelete}
          />
        )}
      </Show>
    </section>
  );
}

function AlbumStatus(props: { album: Album }) {
  const isPublic = () => props.album.show === 0;
  return (
    <span
      class={`inline-flex items-center gap-1.5 text-xs ${
        isPublic() ? "text-foreground" : "text-muted-foreground"
      }`}
    >
      <span aria-hidden="true" class={`size-1.5 rounded-full border border-current ${isPublic() ? "bg-current" : ""}`} />
      {isPublic() ? "公开" : "隐藏"}
    </span>
  );
}

function AlbumStatusToggle(props: { album: Album; disabled: boolean; syncing: boolean; onToggle: () => void }) {
  const isPublic = () => props.album.show === 0;
  return (
    <label class="inline-flex min-h-11 items-center gap-2 text-xs whitespace-nowrap">
      <Switch
        class={`${switchCls} data-readonly:cursor-default motion-reduce:transition-none`}
        aria-label={`${props.album.name}：在前台公开`}
        checked={isPublic()}
        disabled={props.disabled}
        readOnly={props.syncing}
        onCheckedChange={() => props.onToggle()}
      >
        <SwitchThumb class={`${switchThumbCls} motion-reduce:transition-none`} />
      </Switch>
      <span class={["transition-colors motion-reduce:transition-none", isPublic() ? "text-foreground" : "text-muted-foreground"]}>
        {isPublic() ? "公开" : "隐藏"}
      </span>
    </label>
  );
}

function AlbumDetails(props: {
  album: Album;
  busy: boolean;
  onEdit: (trigger: HTMLElement) => void;
  onToggle: () => void;
  onDelete: (trigger: HTMLElement) => void;
}) {
  const [preview, setPreview] = createSignal<Photo | null>(null);
  useProcessingPolling(() => {
    const current = preview();
    return current ? [current] : [];
  }, false, (patches) => {
    if (patches.size) setPreview((current) => current ? mergeProcessing(current, patches) : current);
  });

  createEffect(
    () => props.album.album_value,
    (path) => {
      const controller = new AbortController();
      setPreview(null);
      const params = new URLSearchParams({ album: path, pageSize: "1" });
      void fetch(`/api/photos?${params}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) return;
          const { data } = (await response.json()) as AdminPhotoPage;
          const photo = data[0];
          if (photo && !controller.signal.aborted) setPreview(photo);
        })
        .catch(() => undefined);
      onCleanup(() => controller.abort());
    },
  );

  return (
    <>
      <header class="border-b border-border px-4 py-3.5">
        <div class="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>相册详情</span>
          <AlbumStatus album={props.album} />
        </div>
        <h2 class="m-0 text-2xl leading-tight font-bold text-foreground [overflow-wrap:anywhere]">
          {props.album.name}
        </h2>
        <p class="mt-1 mb-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {albumHref(props.album.album_value)}
        </p>
      </header>
      <Show when={preview()}>
        {(photo) => (
          <BlurhashImage
            class="mx-4 mt-3 block h-[108px] w-[calc(100%-32px)] rounded-md bg-secondary"
            src={photoPreviewSource(photo())}
            originalSrc={photo().url}
            blurhash={photo().blurhash}
            alt={photo().title || `${props.album.name}中的照片`}
          />
        )}
      </Show>
      <section class="grid gap-1.5 border-b border-border px-4 py-3">
        <h3 class="m-0 text-[0.86rem] font-semibold text-foreground">简介</h3>
        <p class="m-0 text-[0.82rem] leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {props.album.detail || "暂无简介"}
        </p>
      </section>
      <section class="grid gap-1.5 border-b border-border px-4 py-3">
        <h3 class="m-0 text-[0.86rem] font-semibold text-foreground">前台展示</h3>
        <dl class="m-0 grid gap-1.5 text-[0.81rem]">
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">显示状态</dt>
            <dd class="m-0 text-right [overflow-wrap:anywhere]">
              <Button
                type="button"
                class={textActionCls}
                disabled={props.busy}
                onClick={props.onToggle}
              >
                {props.album.show === 0 ? "设为隐藏" : "设为公开"}
              </Button>
            </dd>
          </div>
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">相册顺序</dt>
            <dd class="m-0 text-right tabular-nums [overflow-wrap:anywhere]">{props.album.sort}</dd>
          </div>
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">相册主题</dt>
            <dd class="m-0 text-right [overflow-wrap:anywhere]">
              {THEME_OPTIONS.find((item) => item.value === props.album.theme)?.label ?? "默认样式"}
            </dd>
          </div>
        </dl>
      </section>
      <section class="grid gap-1.5 border-b border-border px-4 py-3">
        <h3 class="m-0 text-[0.86rem] font-semibold text-foreground">图片设置</h3>
        <dl class="m-0 grid gap-1.5 text-[0.81rem]">
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">图片排序</dt>
            <dd class="m-0 text-right [overflow-wrap:anywhere]">
              {IMAGE_SORTING_OPTIONS.find((item) => item.value === props.album.image_sorting)
                ?.label ?? "未设置"}
            </dd>
          </div>
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">随机排序</dt>
            <dd class="m-0 text-right [overflow-wrap:anywhere]">{props.album.random_show === 0 ? "开启" : "关闭"}</dd>
          </div>
          <div class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
            <dt class="text-muted-foreground">许可协议</dt>
            <dd class="m-0 text-right [overflow-wrap:anywhere]">{props.album.license || "未设置"}</dd>
          </div>
        </dl>
      </section>
      <footer class="mt-auto flex flex-wrap items-center justify-end gap-2 px-4 py-3">
        <Button
          class={`${textActionCls} mr-auto gap-1.5 text-muted-foreground hover:text-destructive hover:no-underline`}
          type="button"
          disabled={props.busy}
          data-animated-icon-trigger=""
          onClick={(event) => props.onDelete(event.currentTarget)}
        >
          <DeleteIcon size={16} class="shrink-0" />
          删除相册
        </Button>
        <Button
          class={`${btnOutline} album-edit`}
          type="button"
          disabled={props.busy}
          data-animated-icon-trigger=""
          onClick={(event) => props.onEdit(event.currentTarget)}
        >
          <FilePenLineIcon size={16} class="shrink-0" />
          <span>编辑相册</span>
        </Button>
      </footer>
    </>
  );
}

function DeleteAlbumDialog(props: {
  album: Album;
  pending: boolean;
  returnFocus: () => HTMLElement | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  return (
    <AlertDialog
      defaultOpen
      onOpenChange={(open, details) => {
        if (open) return;
        if (props.pending) details.cancel();
        else props.onClose();
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        class="fixed z-50 flex max-h-[88dvh] w-[min(420px,calc(100%-24px))] flex-col overflow-auto p-0"
        initialFocus="[data-slot=alert-dialog-close]"
        finalFocus={props.returnFocus}
      >
        <header class="border-b border-border px-4 py-3.5">
          <AlertDialogTitle
            class="m-0 text-lg font-semibold tracking-tight text-foreground"
          >
            删除相册
          </AlertDialogTitle>
        </header>
        <div class="grid gap-2 px-4 py-4 text-[0.88rem] leading-relaxed text-foreground [overflow-wrap:anywhere]">
          <AlertDialogDescription class="m-0">
            「{props.album.name}」将从相册列表和前台移除。相册内的图片仍会保留。
          </AlertDialogDescription>
          <p class="m-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {albumHref(props.album.album_value)}
          </p>
        </div>
        <footer class="flex flex-wrap items-center justify-end gap-2 px-4 pb-4 pt-3">
          <AlertDialogClose class={btnOutline} disabled={props.pending}>
            取消
          </AlertDialogClose>
          <Button class={btnDanger} type="button" disabled={props.pending} data-animated-icon-trigger="" onClick={props.onConfirm}>
            <DeleteIcon size={16} class="shrink-0" />
            {props.pending ? "删除中…" : "确认删除"}
          </Button>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AlbumEditor(props: {
  album: Album | null;
  albums: Album[];
  onClose: () => void;
  onSaved: (path: string) => Promise<void>;
}) {
  const creating = props.album === null;
  const [name, setName] = createSignal(props.album?.name ?? "");
  const [albumValue, setAlbumValue] = createSignal(
    props.album ? albumHref(props.album.album_value) : "/",
  );
  const [detail, setDetail] = createSignal(props.album?.detail ?? "");
  const [sort, setSort] = createSignal<number | null>(props.album?.sort ?? 0);
  const [license, setLicense] = createSignal(props.album?.license ?? "");
  const [theme, setTheme] = createSignal(props.album?.theme ?? "0");
  const [show, setShow] = createSignal(props.album ? props.album.show === 0 : false);
  const [randomShow, setRandomShow] = createSignal(
    props.album ? props.album.random_show === 0 : false,
  );
  const [imageSorting, setImageSorting] = createSignal(props.album?.image_sorting ?? 1);
  const [pending, setPending] = createSignal(false);
  let nameInput!: HTMLInputElement;

  if (!creating) {
    createEffect(
      () => true,
      () => nameInput.focus(),
    );
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending()) return;
    const path = albumValue().trim();
    if (!name().trim() || !path) {
      toast.error("请填写相册名称和路由");
      return;
    }
    if (!path.startsWith("/")) {
      toast.error("路由必须以 / 开头");
      return;
    }
    if (isReservedAlbumRoute(path)) {
      toast.error("该路径为系统预留，请换一个相册路径");
      return;
    }
    if (
      props.albums.some(
        (album) => album.id !== props.album?.id && albumHref(album.album_value) === albumHref(path),
      )
    ) {
      toast.error("这个前台路径已被其他相册使用。");
      return;
    }
    setPending(true);
    try {
      const response = await fetch(
        props.album ? `/api/albums/${encodeURIComponent(props.album.id)}` : "/api/albums",
        {
          method: props.album ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            album_value: path,
            name: name().trim(),
            detail: detail().trim() || null,
            sort: sort() ?? 0,
            license: license().trim() || null,
            theme: theme(),
            show: show() ? 0 : 1,
            random_show: randomShow() ? 0 : 1,
            image_sorting: Number(imageSorting()),
          }),
        },
      );
      if (!response.ok) throw new Error("保存失败");
      await props.onSaved(path);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setPending(false);
    }
  }

  const form = () => (
    <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <Show when={creating} fallback={
        <header class="border-b border-border px-4 py-3.5">
          <h2 class="m-0 text-xl leading-tight font-semibold text-foreground">编辑相册</h2>
        </header>
      }>
        <header class="shrink-0 border-b border-border pt-[env(safe-area-inset-top)]">
          <div class="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <DialogTitle class="m-0 text-xl leading-tight font-semibold text-foreground">新建相册</DialogTitle>
            <IconTooltip label="关闭新建相册" render={(trigger) => (
              <DialogClose
                {...trigger}
                class={`grid size-10 shrink-0 cursor-pointer place-items-center rounded-icon text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 ${focusRing}`}
                aria-label="关闭新建相册"
                data-animated-icon-trigger=""
                disabled={pending()}
              >
                <XIcon class="size-5" strokeWidth={2} />
              </DialogClose>
            )} />
          </div>
        </header>
      </Show>
      <div class={creating ? "min-h-0 flex-1 overflow-y-auto overscroll-contain" : "contents"}>
        <fieldset
          class={`grid grid-cols-2 gap-3 border-0 ${creating ? "mx-auto w-full max-w-3xl px-4 py-5 max-[480px]:grid-cols-1 sm:px-6 sm:py-6" : "m-0 border-b border-border p-3.5 @max-[350px]:grid-cols-1"}`}
          disabled={pending()}
        >
          <Field class={fieldCls}>
            <FieldLabel class={labelCls}>名称</FieldLabel>
            <Input
              ref={nameInput}
              class={inputCls}
              type="text"
              value={name()}
              placeholder="请输入相册名称"
              onValueChange={setName}
            />
          </Field>
          <Field class={fieldCls}>
            <FieldLabel class={labelCls}>前台路径</FieldLabel>
            <Input
              class={`${inputCls} font-mono`}
              type="text"
              value={albumValue()}
              placeholder="/travel，必须以 / 开头"
              onValueChange={setAlbumValue}
            />
          </Field>
          <Field class={`${fieldCls} col-span-full`}>
            <FieldLabel class={labelCls}>简介</FieldLabel>
            <Textarea
              class={`${inputCls} h-auto resize-y py-2 leading-5`}
              rows={3}
              value={detail()}
              placeholder="请输入相册详情"
              onValueChange={setDetail}
            />
          </Field>
          <Field class={fieldCls}>
            <FieldLabel class={labelCls}>相册顺序</FieldLabel>
            <NumberInput value={sort()} onValueChange={setSort} format={{ useGrouping: false }}>
              <NumberInputGroup class="w-full">
                <NumberInputControl class="w-full px-2.5 font-mono text-left" />
              </NumberInputGroup>
            </NumberInput>
          </Field>
          <Field class={fieldCls}>
            <FieldLabel class={labelCls}>许可协议</FieldLabel>
            <Input
              class={inputCls}
              type="text"
              value={license()}
              placeholder="如 CC-BY-NC-ND，可选"
              onValueChange={setLicense}
            />
          </Field>
          <AlbumSelect label="相册主题" placeholder="默认样式" value={theme()} options={THEME_OPTIONS} onChange={setTheme} disabled={pending()} />
          <AlbumSelect label="图片排序规则" placeholder="默认排序" value={imageSorting()} options={IMAGE_SORTING_OPTIONS} onChange={setImageSorting} disabled={pending()} />
          <div class="col-span-full">
            <SwitchRow label="在前台公开" checked={show()} disabled={pending()} onChange={setShow} />
          </div>
          <div class="col-span-full">
            <SwitchRow
              label="随机排序"
              detail="开启后相册内图片将随机展示"
              checked={randomShow()}
              disabled={pending()}
              onChange={setRandomShow}
            />
          </div>
        </fieldset>
      </div>
      <footer class={creating ? "shrink-0 border-t border-border pb-[env(safe-area-inset-bottom)]" : "mt-auto"}>
        <div class={`flex flex-wrap items-center justify-end gap-2 px-4 py-3 ${creating ? "mx-auto w-full max-w-3xl sm:px-6" : ""}`}>
          <Button class={btnOutline} type="button" disabled={pending()} onClick={props.onClose}>
            取消
          </Button>
          <Button class={btnPrimary} type="submit" disabled={pending()}>
            {pending() ? "保存中…" : "保存相册"}
          </Button>
        </div>
      </footer>
    </form>
  );

  if (!creating) return form();

  return (
    <Dialog defaultOpen closeOnOutsidePress={false} dismissible={!pending()} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent
        class="album-create-dialog gap-0 overflow-hidden p-0"
        initialFocus={() => nameInput}
      >
        {form()}
      </DialogContent>
    </Dialog>
  );
}

function AlbumSelect<Value extends string | number>(props: {
  label: string;
  placeholder: string;
  value: Value;
  options: { value: Value; label: string }[];
  disabled: boolean;
  onChange: (value: Value) => void;
}) {
  return (
    <ChoiceSelect
      label={props.label}
      options={props.options.map(({ value, label }) => ({ value: String(value), label }))}
      placeholder={props.placeholder}
      value={String(props.value)}
      disabled={props.disabled}
      onChange={(value) => {
        const option = props.options.find((item) => String(item.value) === value);
        if (option) props.onChange(option.value);
      }}
    />
  );
}

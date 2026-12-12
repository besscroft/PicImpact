import { ChevronRight, RefreshCw } from "@lucide/solid";
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@ui-sdk/solid/alert-dialog";
import { Button } from "@ui-sdk/solid/button";
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from "@ui-sdk/solid/dialog";
import { Progress, ProgressIndicator, ProgressTrack } from "@ui-sdk/solid/progress";
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js";

import { EmptyState, LoadingState, badgeDestructive, badgeSecondary, btnDanger, btnOutline, btnPrimary, cardCls, dialogBackdropCls, dialogContentCls, dialogContentNarrowCls, dialogFooterCls, focusRing } from "../admin/shared";
import { getJson } from "../api";
import { toast } from "../notifications";
import type { PhotoTaskBatch, PhotoTaskBatchDetail, PhotoTaskItem, ResourceKind, TaskKind } from "../server/processing/model";

const endpoint = "/api/admin/tasks/batches";
const compactTaskButton = "max-sm:min-h-10 max-sm:[--glass-action-padding:0.625rem]";
const dialogTaskButton = "max-sm:min-h-11 max-sm:min-w-20";
const taskLabels: Record<TaskKind, string> = { exif: "更新 EXIF", compression: "更新压缩图" };
const scopeLabels = { all: "全量", selection: "选定图片" };
const itemStatuses: Record<PhotoTaskItem["status"], string> = {
  waiting: "待检查", pending: "排队中", processing: "处理中", partial: "部分完成", completed: "已完成",
  failed: "失败", paused: "已暂停", skipped: "已跳过", cancelled: "已取消",
};
const resourceLabels: Record<ResourceKind, string> = {
  metadata: "EXIF 信息", thumbnail: "缩略图 · 最长边 640 px", gallery: "画廊图 · 宽度上限 1536 px", thumbhash: "占位图",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short", hour12: false });
const progressCounts = {
  waiting: "待检查", queued: "排队", processing: "处理中", completed: "完成", failed: "失败", skipped: "跳过", cancelled: "取消",
} as const;
const progressKeys = Object.keys(progressCounts) as (keyof typeof progressCounts)[];

function isActive(batch: PhotoTaskBatch) {
  return batch.waiting + batch.queued + batch.processing > 0;
}

function batchStatus(batch: PhotoTaskBatch) {
  if (batch.cancelledAt) return "已取消";
  if (isActive(batch)) return "执行中";
  return batch.failed ? "已结束 · 有失败" : "已结束";
}

function BatchProgress(props: { batch: PhotoTaskBatch; compact?: boolean }) {
  const batch = () => props.batch;
  const done = () => batch().completed + batch().failed + batch().skipped + batch().cancelled;
  return <div class="grid min-w-0 gap-2 text-xs text-muted-foreground">
    <div class="font-medium text-foreground tabular-nums">已结束 {done()} / {batch().total} 张</div>
    <Progress aria-label="任务进度" value={batch().total ? Math.round(100 * done() / batch().total) : 100}>
      <ProgressTrack class="h-1.5 overflow-hidden rounded-full bg-muted">
        <ProgressIndicator class="h-full rounded-full bg-primary" />
      </ProgressTrack>
    </Progress>
    <div class={`flex-wrap gap-x-3 gap-y-1 tabular-nums ${props.compact && !batch().total ? "hidden @min-[40rem]:flex" : "flex"}`}>
      <For each={progressKeys}>{(key) => <Show when={key !== "cancelled" || batch().cancelled > 0}>
        <span class={props.compact && batch()[key] === 0 ? "hidden @min-[40rem]:inline" : undefined}>{progressCounts[key]} {batch()[key]}</span>
      </Show>}</For>
    </div>
  </div>;
}

function Pagination(props: { page: number; hasNext: boolean; label: string; onChange: (page: number) => void }) {
  return <Show when={props.page > 1 || props.hasNext}>
    <nav aria-label={props.label} class="flex shrink-0 flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground sm:justify-end">
      <Button class={`${btnOutline} ${compactTaskButton}`} disabled={props.page <= 1} onClick={() => props.onChange(props.page - 1)}>上一页</Button>
      <span class="px-2 tabular-nums">第 {props.page} 页</span>
      <Button class={`${btnOutline} ${compactTaskButton}`} disabled={!props.hasNext} onClick={() => props.onChange(props.page + 1)}>下一页</Button>
    </nav>
  </Show>;
}

function PhotoItem(props: { item: PhotoTaskItem; onRetry: (imageId: string) => Promise<void> }) {
  const item = () => props.item;
  const resourceStatus = (kind: ResourceKind) => {
    const { remainingResources, status } = item();
    if (!remainingResources) return "";
    if (!remainingResources.includes(kind)) return "已完成";
    if (status === "cancelled") return "已取消";
    if (status === "failed") return "失败";
    return "未完成";
  };
  return <li class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 py-3 @min-[34rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] @min-[34rem]:gap-x-4">
    <div class="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
      <p class="text-sm font-medium text-foreground">{item().title || item().filename || item().imageId}</p>
      <Show when={item().title && item().filename}><p class="text-xs text-muted-foreground">{item().filename}</p></Show>
      <Show when={item().attempts !== null}><p class="text-xs text-muted-foreground">尝试 {item().attempts} 次</p></Show>
    </div>
    <div class="col-start-2 row-start-1 flex flex-col items-end gap-1 @min-[34rem]:col-start-3 @min-[34rem]:flex-row @min-[34rem]:items-center @min-[34rem]:gap-2">
      <span class={item().status === "failed" ? badgeDestructive : badgeSecondary}>{itemStatuses[item().status]}</span>
      <Show when={item().retryable}>
        <Button class={`${btnOutline} ${compactTaskButton}`} aria-label={`重试 ${item().title || item().filename || item().imageId}`} onClick={() => props.onRetry(item().imageId)}>重试</Button>
      </Show>
    </div>
    <Show when={item().remainingResources !== null}>
      <ul class="col-span-full grid gap-1 text-xs text-muted-foreground @min-[34rem]:col-span-1 @min-[34rem]:col-start-2 @min-[34rem]:row-start-1">
        <For each={item().requestedResources}>{(kind) => <li>{resourceLabels[kind]}：{resourceStatus(kind)}</li>}</For>
      </ul>
    </Show>
    <Show when={item().error}>
      <p class={`col-span-full text-xs [overflow-wrap:anywhere] ${item().status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{item().error}</p>
    </Show>
  </li>;
}

type BatchList = { data: PhotoTaskBatch[]; hasNext: boolean; activeFull: boolean; compressionAvailable: boolean };
type Confirmation = { action: "start"; kind: TaskKind } | { action: "cancel"; batch: PhotoTaskBatch };

export function TasksView() {
  const viewport = window.matchMedia("(min-width: 64rem)");
  const [splitView, setSplitView] = createSignal(viewport.matches);
  const [page, setPage] = createSignal(1);
  const [list, setList] = createSignal<BatchList>();
  const [error, setError] = createSignal(false);
  const [selected, setSelected] = createSignal<PhotoTaskBatch | null>(null);
  const [dialogOpen, setDialogOpen] = createSignal(false);
  const [detailPage, setDetailPage] = createSignal(1);
  const [detail, setDetail] = createSignal<PhotoTaskBatchDetail>();
  const [detailError, setDetailError] = createSignal(false);
  const [confirmation, setConfirmation] = createSignal<Confirmation | null>(null);
  const [busy, setBusy] = createSignal(false);
  const activeBatch = () => {
    const selection = selected();
    if (!splitView()) return dialogOpen() ? selection : null;
    const batches = list()?.data;
    return batches?.find(({ id }) => id === selection?.id) ?? batches?.[0];
  };
  const activeId = createMemo(() => activeBatch()?.id);
  const currentBatch = () => detail()?.batch.id === activeId() ? detail()?.batch ?? activeBatch() : activeBatch();
  const cannotStart = () => !list() || !!list()?.activeFull || busy();
  const confirmationDescription = () => {
    const action = confirmation();
    if (!action) return "";
    if (action.action === "cancel") return "将停止处理剩余图片，已发布的结果会保留。";
    const operation = action.kind === "exif" ? "更新 EXIF" : "生成两档 AVIF 压缩图";
    return `将对整个图库（含私有图片）${operation}。会跳过视频、不可用原图和已有进行中任务的图片。`;
  };
  let listRequest = 0;
  let detailRequest = 0;
  let listPending = false;
  let detailPending = false;

  async function refreshList(requestedPage: number, reset = false) {
    const request = ++listRequest;
    listPending = true;
    if (reset) setList(undefined);
    try {
      const result = await getJson<BatchList>(`${endpoint}?page=${requestedPage}`);
      if (request === listRequest) { setList(result); setError(false); }
    } catch {
      if (request === listRequest) setError(true);
    } finally {
      if (request === listRequest) listPending = false;
    }
  }

  async function refreshDetail(id: string, requestedPage: number, reset = false) {
    const request = ++detailRequest;
    detailPending = true;
    if (reset) { setDetail(undefined); setDetailError(false); }
    try {
      const result = await getJson<{ data: PhotoTaskBatchDetail }>(`${endpoint}/${encodeURIComponent(id)}?page=${requestedPage}`);
      if (request === detailRequest) { setDetail(result.data); setDetailError(false); }
    } catch {
      if (request === detailRequest) setDetailError(true);
    } finally {
      if (request === detailRequest) detailPending = false;
    }
  }

  function openDetail(batch: PhotoTaskBatch) {
    if (activeId() !== batch.id) setDetailPage(1);
    setSelected(batch);
    if (!splitView()) setDialogOpen(true);
  }

  function changePage(nextPage: number) {
    setSelected(null);
    setDetailPage(1);
    setPage(nextPage);
  }

  createEffect(page, (nextPage) => { void refreshList(nextPage, true); });
  createEffect(() => ({ id: activeId(), page: detailPage() }), ({ id, page: nextPage }) => {
    if (id) void refreshDetail(id, nextPage, true);
    else { detailRequest += 1; detailPending = false; setDetail(undefined); }
  });

  function autoRefresh() {
    if (document.hidden) return;
    if (!listPending) void refreshList(page());
    const id = activeId();
    if (id && !detailPending) void refreshDetail(id, detailPage());
  }

  function updateViewport(event: MediaQueryListEvent) {
    setDialogOpen(false);
    setSplitView(event.matches);
  }

  const timer = window.setInterval(autoRefresh, 5000);
  viewport.addEventListener("change", updateViewport);
  document.addEventListener("visibilitychange", autoRefresh);
  onCleanup(() => {
    window.clearInterval(timer);
    viewport.removeEventListener("change", updateViewport);
    document.removeEventListener("visibilitychange", autoRefresh);
    listRequest += 1;
    detailRequest += 1;
  });

  async function mutate(path: string, fallback: string, body?: object) {
    const response = await fetch(path, { method: "POST", ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    if (!response.ok) {
      const errorBody = await response.json().catch(() => null) as { message?: string } | null;
      throw new Error(errorBody?.message ?? fallback);
    }
  }

  function refreshAfterMutation() {
    void refreshList(page());
    const id = activeId();
    if (id) void refreshDetail(id, detailPage());
  }

  async function confirm(action: Confirmation) {
    setBusy(true);
    try {
      if (action.action === "start") {
        await mutate(endpoint, "提交全量任务失败", { kind: action.kind });
        toast.success("已提交全量任务");
        if (page() !== 1) changePage(1);
      } else {
        await mutate(`${endpoint}/${encodeURIComponent(action.batch.id)}/cancel`, "取消任务失败");
        toast.success("已取消任务");
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "任务操作失败");
    } finally {
      setBusy(false);
      refreshAfterMutation();
    }
  }

  async function retry(imageId: string) {
    const id = activeId();
    if (!id) return;
    try {
      await mutate(`${endpoint}/${encodeURIComponent(id)}/items/${encodeURIComponent(imageId)}/retry`, "重试失败");
      toast.success("已重新加入队列");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "重试失败");
    } finally {
      refreshAfterMutation();
    }
  }

  function CancelButton(props: { batch: PhotoTaskBatch; class: string }) {
    return <Show when={isActive(props.batch)}>
      <Button class={`${btnDanger} ${props.class}`} disabled={busy()} onClick={() => setConfirmation({ action: "cancel", batch: props.batch })}>取消任务</Button>
    </Show>;
  }

  function DetailContent(props: { modal?: boolean }) {
    return <>
      <header class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 sm:px-5 sm:py-4">
        {props.modal ? <DialogTitle class="text-base font-semibold text-foreground">任务详情</DialogTitle> : <h2 class="text-base font-semibold text-foreground">任务详情</h2>}
        <Show when={!props.modal && currentBatch()}>{(batch) => <CancelButton batch={batch()} class={compactTaskButton} />}</Show>
      </header>
      <div class="flex min-h-0 flex-auto flex-col gap-4 px-4 py-4 sm:px-5">
        <Show when={currentBatch()} fallback={<p class="text-sm text-muted-foreground">暂无任务详情。</p>}>{(batch) => <>
          <div class="grid shrink-0 gap-4">
            <dl class="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
              <div class="flex gap-2"><dt>提交时间</dt><dd>{dateFormat.format(new Date(batch().createdAt))}</dd></div>
              <Show when={batch().cancelledAt}>{(timestamp) => <div class="flex gap-2"><dt>取消时间</dt><dd>{dateFormat.format(new Date(timestamp()))}</dd></div>}</Show>
            </dl>
            <BatchProgress batch={batch()} />
          </div>
          <section aria-label="逐图处理结果" class="@container flex min-h-0 flex-auto flex-col gap-2">
            <h3 class="shrink-0 text-sm font-semibold text-foreground">逐图处理结果</h3>
            <Show when={detailError()}><p role="status" class="shrink-0 text-xs text-muted-foreground">暂时无法更新详情，页面将自动重试。</p></Show>
            <Show when={detail()?.batch.id === batch().id && detail()} fallback={<Show when={!detailError()}><LoadingState /></Show>}>{(data) => <>
              <Show when={data().items.length > 0} fallback={<p class="text-sm text-muted-foreground">此任务没有图片。</p>}>
                <ul tabindex={0} aria-label="图片处理结果列表" class="no-scrollbar min-h-0 divide-y divide-border overflow-y-auto overscroll-contain border-y border-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <For each={data().items.map(({ imageId }) => imageId)}>{(id) => <PhotoItem item={data().items.find((item) => item.imageId === id)!} onRetry={retry} />}</For>
                </ul>
              </Show>
              <Pagination label="图片结果分页" page={detailPage()} hasNext={data().hasNext} onChange={setDetailPage} />
            </>}</Show>
          </section>
        </>}</Show>
      </div>
      <Show when={props.modal}>
        <div class={`${dialogFooterCls} max-sm:px-4 max-sm:pt-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]`}>
          <Show when={currentBatch()}>{(batch) => <CancelButton batch={batch()} class={dialogTaskButton} />}</Show>
          <DialogClose class={`${btnOutline} ${dialogTaskButton}`}>关闭</DialogClose>
        </div>
      </Show>
    </>;
  }

  return <div class="mx-auto min-w-0 max-w-6xl pt-1 sm:pt-2 lg:h-full lg:max-w-[90rem]">
    <div class="grid min-w-0 gap-4 lg:h-full lg:grid-cols-[minmax(18rem,1fr)_minmax(0,1.8fr)] lg:grid-rows-[minmax(0,1fr)] lg:gap-5">
    <section aria-label="任务列表" class={`${cardCls} @container flex min-h-0 min-w-0 flex-col gap-3 px-4 pt-2 pb-1 sm:gap-4 sm:p-5`}>
      <div class="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @min-[40rem]:grid-cols-[minmax(0,1fr)_auto_auto]">
        <h2 class="text-sm font-semibold text-foreground">任务列表</h2>
        <Button class={`${btnOutline} ${compactTaskButton}`} onClick={() => refreshList(page())}><RefreshCw size={15} aria-hidden="true" /> 刷新</Button>
        <div class="col-span-full flex flex-wrap gap-2 @min-[40rem]:col-span-1">
          <Button class={`${btnOutline} ${compactTaskButton}`} disabled={cannotStart()} onClick={() => setConfirmation({ action: "start", kind: "exif" })}>全量更新 EXIF</Button>
          <Button class={`${btnOutline} ${compactTaskButton}`} disabled={cannotStart() || !list()?.compressionAvailable} onClick={() => setConfirmation({ action: "start", kind: "compression" })}>全量更新压缩图</Button>
        </div>
      </div>
      <Show when={list()?.compressionAvailable === false}>
        <p class="text-xs text-muted-foreground">当前部署未配置图片压缩服务，仍可更新 EXIF。</p>
      </Show>
      <Show when={error()}><p role="status" class="text-sm text-muted-foreground">暂时无法加载任务列表，页面将自动重试。</p></Show>
      <Show when={list()} fallback={<Show when={!error()}><LoadingState /></Show>}>{(data) => <>
        <Show when={data().data.length > 0} fallback={<EmptyState title="暂无任务" detail="在此发起全量任务，或在图片管理中选图提交。" />}>
          <ul class="no-scrollbar min-h-0 divide-y divide-border border-t border-border @min-[40rem]:border-b lg:overflow-y-auto lg:overscroll-contain lg:border-b">
            <For each={data().data.map(({ id }) => id)}>{(id) => {
              const batch = () => data().data.find((item) => item.id === id)!;
              const isSelected = () => splitView() && activeId() === id;
              return <li class={`relative grid min-w-0 gap-2.5 py-3 @min-[40rem]:max-lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.2fr)_auto] @min-[40rem]:max-lg:items-center @min-[40rem]:max-lg:gap-4 @min-[40rem]:max-lg:py-4 lg:px-3 lg:pr-9 lg:hover:bg-muted/60 lg:has-focus-visible:bg-muted/60 ${isSelected() ? "lg:bg-muted" : ""}`}>
                <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @min-[40rem]:max-lg:grid-cols-1">
                  <h3 class="text-sm font-semibold text-foreground">{taskLabels[batch().kind]}</h3>
                  <span class={`${batch().failed && !isActive(batch()) && !batch().cancelledAt ? badgeDestructive : badgeSecondary} col-start-2 row-start-1 w-fit justify-self-end @min-[40rem]:max-lg:col-start-1 @min-[40rem]:max-lg:row-start-3 @min-[40rem]:max-lg:justify-self-start`}>{batchStatus(batch())}</span>
                  <p class="col-span-full text-xs text-muted-foreground">{scopeLabels[batch().scope]} · <time datetime={batch().createdAt}>{dateFormat.format(new Date(batch().createdAt))}</time></p>
                </div>
                <BatchProgress batch={batch()} compact />
                <Show when={splitView()} fallback={<div class="flex flex-wrap items-center justify-end gap-2">
                  <CancelButton batch={batch()} class={compactTaskButton} />
                  <Button class={`${btnOutline} ${compactTaskButton}`} onClick={() => openDetail(batch())}>查看详情</Button>
                </div>}>
                  <button type="button" class={`absolute inset-0 flex cursor-pointer items-center justify-end pr-3 -outline-offset-2 ${focusRing}`} aria-label={`查看详情：${taskLabels[batch().kind]}，${dateFormat.format(new Date(batch().createdAt))}`} aria-controls="task-detail" aria-current={isSelected() ? "true" : undefined} onClick={() => openDetail(batch())}>
                    <ChevronRight size={16} class={isSelected() ? "text-foreground" : "text-muted-foreground"} aria-hidden="true" />
                  </button>
                </Show>
              </li>;
            }}</For>
          </ul>
        </Show>
        <Pagination label="任务列表分页" page={page()} hasNext={data().hasNext} onChange={changePage} />
      </>}</Show>
    </section>

    <Show when={splitView()} fallback={<Dialog open={dialogOpen()} onOpenChange={setDialogOpen}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={`${dialogContentCls} task-detail-dialog sm:max-w-[calc(100%-24px)]`}>
        <DetailContent modal />
      </DialogContent>
    </Dialog>}>
      <section id="task-detail" aria-label="任务详情" class={`${cardCls} flex min-h-0 min-w-0 flex-col overflow-hidden`}>
        <DetailContent />
      </section>
    </Show>
    </div>

    <AlertDialog open={confirmation() !== null} onOpenChange={(open, details) => {
      if (open) return;
      const action = confirmation();
      setConfirmation(null);
      if (action && details.returnValue === "confirm") void confirm(action);
    }}>
      <AlertDialogBackdrop class={dialogBackdropCls} />
      <AlertDialogContent class={dialogContentNarrowCls}>
        <div class="grid gap-2 p-5">
          <AlertDialogTitle class="text-base font-semibold text-foreground">{confirmation()?.action === "cancel" ? "取消任务？" : "全量执行任务？"}</AlertDialogTitle>
          <AlertDialogDescription class="text-sm text-muted-foreground">{confirmationDescription()}</AlertDialogDescription>
        </div>
        <div class={dialogFooterCls}>
          <AlertDialogClose class={`${btnOutline} ${dialogTaskButton}`} value="back">返回</AlertDialogClose>
          <AlertDialogClose class={`${confirmation()?.action === "cancel" ? btnDanger : btnPrimary} ${dialogTaskButton}`} value="confirm">{confirmation()?.action === "cancel" ? "确认取消" : "确认全量执行"}</AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}

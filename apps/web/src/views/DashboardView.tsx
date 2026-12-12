import { Button } from "@ui-sdk/solid/button";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/solid/segmented-control";
import { For, Show, createMemo, createSignal } from "solid-js";

import { EmptyState, btnOutline, cardCls, metaCls, segmentedItemCls, segmentedTrackCls } from "../admin/shared";
import { BlurhashImage } from "../components/BlurhashImage";
import { mergeProcessing, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import type { Dashboard, PublicImage } from "../types";

const uploadsGrid = "grid grid-cols-3 gap-2.5 max-[760px]:grid-cols-2";
const statsPanel = "no-scrollbar overflow-y-auto focus-visible:outline-2 focus-visible:outline-ring";
const statsItem = `${segmentedItemCls} font-semibold!`;

export function DashboardView(props: {
  dashboard: Dashboard | null;
  failed: boolean;
  onRetry: () => void;
  onOpenPhoto: (id: string) => void;
}) {
  const [processedUploads, setProcessedUploads] = createSignal<{ source: Dashboard | null; photos: PublicImage[] }>();
  const recentUploads = () => {
    const source = props.dashboard;
    const processed = processedUploads();
    return processed && processed.source === source ? processed.photos : source?.recentUploads ?? [];
  };
  useProcessingPolling(recentUploads, false, (patches) => {
    if (patches.size) setProcessedUploads({
      source: props.dashboard,
      photos: recentUploads().map((photo) => mergeProcessing(photo, patches)),
    });
  });

  return (
    <section class="grid gap-5">
      <div class="grid grid-cols-4 gap-2.5 max-[760px]:grid-cols-2">
        <DashboardMetric label="照片总数" value={props.dashboard?.summary.totalImages} />
        <DashboardMetric label="公开照片" value={props.dashboard?.summary.publicImages} />
        <DashboardMetric label="标签" value={props.dashboard?.summary.totalTags} />
        <DashboardMetric label="相册" value={props.dashboard?.summary.totalAlbums} />
      </div>

      <div class="grid grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)] gap-5 max-[1100px]:grid-cols-1">
        <section class={`${cardCls} p-5`}>
          <DashboardHeading title="最近上传" detail="按上传时间排序的最新内容" />
          <Show
            when={props.dashboard && recentUploads().length > 0}
            fallback={props.dashboard
              ? <EmptyState title="还没有上传" detail="从照片管理中上传第一张图片。" />
              : <UploadPlaceholders failed={props.failed} />}
          >
            <div class={uploadsGrid}>
              <For each={recentUploads()}>
                {(photo) => (
                  <Button
                    type="button"
                    class="group grid h-auto min-w-0 cursor-pointer grid-cols-1 content-start items-start justify-stretch gap-2 border-0 bg-transparent p-0 text-left text-[0.8rem] text-foreground hover:bg-transparent focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    aria-label={`在图片管理中查看 ${photo.title || photo.image_name || "未命名照片"}`}
                    onClick={() => props.onOpenPhoto(photo.id)}
                  >
                    <div class="relative aspect-video w-full">
                      <BlurhashImage
                        class="block size-full rounded-md bg-secondary"
                        hoverZoom
                        src={photoPreviewSource(photo)}
                        originalSrc={photo.url}
                        blurhash={photo.blurhash}
                        alt={photo.title ?? photo.image_name ?? ""}
                        loading="lazy"
                      />
                      <Show when={!photoPreviewSource(photo) && photoProcessingLabel(photo.processing_status)}>
                        {(label) => <span class="absolute inset-x-2 bottom-2 text-center text-xs text-muted-foreground">{label()}</span>}
                      </Show>
                    </div>
                    <span class="truncate leading-5">{photo.title || photo.image_name || "未命名照片"}</span>
                  </Button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <DashboardStats dashboard={props.dashboard} failed={props.failed} onRetry={props.onRetry} />
      </div>
    </section>
  );
}

function UploadPlaceholders(props: { failed: boolean }) {
  return (
    <div class="relative">
      <div class={`${uploadsGrid}${props.failed ? " invisible" : ""}`} aria-hidden="true">
        <For each={[0, 1, 2, 3, 4, 5]}>
          {() => (
            <div class="grid gap-2">
              <div class="aspect-video rounded-md bg-secondary" />
              <div class="h-5 w-2/5 rounded bg-muted" />
            </div>
          )}
        </For>
      </div>
      <Show when={props.failed}>
        <p class={`absolute inset-0 grid place-items-center ${metaCls}`}>暂时无法加载最近上传</p>
      </Show>
    </div>
  );
}

function DashboardStats(props: { dashboard: Dashboard | null; failed: boolean; onRetry: () => void }) {
  const [view, setView] = createSignal<"coverage" | "equipment">("coverage");
  const maxEquipmentCount = createMemo(() => Math.max(0, ...(props.dashboard?.equipmentBreakdown ?? []).map((item) => item.count)));
  const imagePercent = (count: number) => {
    const total = props.dashboard?.summary.totalImages;
    return total ? (count / total) * 100 : 0;
  };

  return (
    <section class={`${cardCls} grid min-w-0 grid-rows-[auto_minmax(0,1fr)] gap-4 p-5 max-[1100px]:h-80 min-[1100px]:[contain:size]`}>
      <SegmentedControl
        class={`${segmentedTrackCls} justify-self-start`}
        aria-label="概览统计视图"
        value={view()}
        onValueChange={(next) => { if (next) setView(next); }}
      >
        <SegmentedControlIndicator />
        <SegmentedControlItem class={statsItem} value="coverage">内容覆盖</SegmentedControlItem>
        <SegmentedControlItem class={statsItem} value="equipment">器材统计</SegmentedControlItem>
      </SegmentedControl>

      <Show when={props.dashboard} fallback={
        <div class={statsPanel}>
          <Show
            when={props.failed}
            fallback={
              <div class="grid gap-5" role="status">
                <span class="sr-only">正在加载概览统计</span>
                <For each={[0, 1, 2]}>
                  {() => (
                    <div class="grid gap-2" aria-hidden="true">
                      <div class="h-5 w-24 rounded bg-muted" />
                      <div class="h-1 rounded-full bg-muted" />
                    </div>
                  )}
                </For>
              </div>
            }
          >
            <div class="grid justify-items-start gap-3">
              <p class={metaCls} role="status">概览统计加载失败</p>
              <Button type="button" class={btnOutline} onClick={props.onRetry}>重试</Button>
            </div>
          </Show>
        </div>
      }>
        {(dashboard) => (
          <>
            <div class={statsPanel} role="region" aria-label="内容覆盖详情" tabindex={0} hidden={view() !== "coverage"}>
              <div class="grid gap-5">
                <CoverageMetric label="公开比例" value={`${dashboard().coverage.publicRatio}%`} percent={dashboard().coverage.publicRatio} />
                <CoverageMetric label="地理信息" value={dashboard().coverage.geoTaggedImages} percent={imagePercent(dashboard().coverage.geoTaggedImages)} />
                <CoverageMetric label="已加标签" value={dashboard().coverage.taggedImages} percent={imagePercent(dashboard().coverage.taggedImages)} />
              </div>
            </div>
            <div class={statsPanel} role="region" aria-label="器材统计详情" tabindex={0} hidden={view() !== "equipment"}>
              <Show
                when={dashboard().equipmentBreakdown.length > 0}
                fallback={<EmptyState title="还没有器材信息" detail="照片导入 EXIF 后会显示在这里。" />}
              >
                <div class="grid">
                  <For each={dashboard().equipmentBreakdown}>
                    {(item) => (
                      <BarRow
                        title={equipmentLabel(item.camera, "未知相机")}
                        subtitle={equipmentLabel(item.lens, "未知镜头")}
                        percent={maxEquipmentCount() ? (item.count / maxEquipmentCount()) * 100 : 0}
                        count={item.count}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}

function DashboardHeading(props: { title: string; detail: string }) {
  return (
    <div class="mb-4.5 flex items-end justify-between gap-4">
      <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
      <span class={metaCls}>{props.detail}</span>
    </div>
  );
}

function DashboardMetric(props: { label: string; value?: number }) {
  return (
    <div class={`${cardCls} grid gap-2 p-5`}>
      <span class={metaCls}>{props.label}</span>
      <strong class="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
        {props.value ?? "—"}
      </strong>
    </div>
  );
}

function CoverageMetric(props: { label: string; value: number | string; percent: number }) {
  return (
    <div class="grid gap-2">
      <div class="flex items-center justify-between gap-3">
        <span class={metaCls}>{props.label}</span>
        <strong class="text-[0.95rem] font-medium text-foreground">{props.value}</strong>
      </div>
      <div class="h-1 overflow-hidden rounded-full bg-muted">
        <span
          class="block h-full rounded-full bg-primary"
          style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }}
        />
      </div>
    </div>
  );
}

function BarRow(props: { title: string; subtitle: string; percent: number; count: number }) {
  return (
    <div class="grid gap-2 border-t border-border py-3">
      <div class="flex items-center justify-between gap-3">
        <div class="grid min-w-0 gap-1 wrap-anywhere">
          <strong class="text-[0.87rem] font-medium text-foreground">{props.title}</strong>
          <span class={metaCls}>{props.subtitle}</span>
        </div>
        <small class={`${metaCls} tabular-nums`}>{props.count}</small>
      </div>
      <div class="h-1 overflow-hidden rounded-full bg-muted">
        <span
          class="block h-full rounded-full bg-primary"
          style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }}
        />
      </div>
    </div>
  );
}

function equipmentLabel(value: string, fallback: string) {
  return value === "Unknown" ? fallback : value;
}

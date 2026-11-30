import { For, Show, createEffect, createSignal } from "solid-js";

import { EmptyState, LoadingState, cardCls, metaCls } from "../admin/shared";
import { BlurhashImage } from "../components/BlurhashImage";
import { mergeProcessing, photoPreviewSource, photoProcessingLabel, useProcessingPolling } from "../media-client";
import type { Dashboard, PublicImage } from "../types";

export function DashboardView(props: { dashboard: Dashboard | null; onOpenPhoto: (id: string) => void }) {
  const [recentUploads, setRecentUploads] = createSignal<PublicImage[]>([]);
  createEffect(() => props.dashboard?.recentUploads, (photos) => { setRecentUploads(photos ?? []); });
  useProcessingPolling(recentUploads, false, (patches) => {
    if (patches.size) setRecentUploads((photos) => photos.map((photo) => mergeProcessing(photo, patches)));
  });

  return (
    <Show when={props.dashboard} fallback={<LoadingState />}>
      {(dashboard) => (
        <section class="grid gap-5">
          <div class="grid grid-cols-4 gap-2.5 max-[760px]:grid-cols-2">
            <DashboardMetric label="照片总数" value={dashboard().summary.totalImages} />
            <DashboardMetric label="公开照片" value={dashboard().summary.publicImages} />
            <DashboardMetric label="标签" value={dashboard().summary.totalTags} />
            <DashboardMetric label="相册" value={dashboard().summary.totalAlbums} />
          </div>

          <div class="grid grid-cols-[minmax(0,1.4fr)_minmax(300px,0.8fr)] gap-5 max-[1100px]:grid-cols-1">
            <section class={`${cardCls} p-5`}>
              <DashboardHeading title="最近上传" detail="按上传时间排序的最新内容" />
              <Show
                when={recentUploads().length > 0}
                fallback={<EmptyState title="还没有上传" detail="从照片管理中上传第一张图片。" />}
              >
                <div class="grid grid-cols-3 gap-2.5 max-[760px]:grid-cols-2">
                  <For each={recentUploads()}>
                    {(photo) => (
                      <button
                        type="button"
                        class="group grid cursor-pointer gap-2 border-0 bg-transparent p-0 text-left text-[0.8rem] text-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        aria-label={`在图片管理中查看 ${photo.title || photo.image_name || "未命名照片"}`}
                        onClick={() => props.onOpenPhoto(photo.id)}
                      >
                        <div class="relative">
                          <BlurhashImage
                            class="block aspect-video w-full bg-secondary"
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
                        <span class="truncate">{photo.title || photo.image_name || "未命名照片"}</span>
                      </button>
                    )}
                  </For>
                </div>
              </Show>
            </section>

            <section class={`${cardCls} p-5`}>
              <DashboardHeading title="内容覆盖" detail="公开内容的当前状态" />
              <div class="grid gap-5">
                <CoverageMetric
                  label="公开比例"
                  value={`${dashboard().coverage.publicRatio}%`}
                  percent={dashboard().coverage.publicRatio}
                />
                <CoverageMetric
                  label="地理信息"
                  value={dashboard().coverage.geoTaggedImages}
                  percent={dashboard().summary.totalImages
                    ? (dashboard().coverage.geoTaggedImages / dashboard().summary.totalImages) * 100
                    : 0}
                />
                <CoverageMetric
                  label="已加标签"
                  value={dashboard().coverage.taggedImages}
                  percent={dashboard().summary.totalImages
                    ? (dashboard().coverage.taggedImages / dashboard().summary.totalImages) * 100
                    : 0}
                />
              </div>
            </section>
          </div>

          <div class="grid grid-cols-2 gap-5 max-[1100px]:grid-cols-1">
            <section class={`${cardCls} p-5`}>
              <DashboardHeading title="相册分布" detail="每个相册的图片与公开数量" />
              <Show
                when={dashboard().albumBreakdown.length > 0}
                fallback={<EmptyState title="还没有相册数据" detail="为照片绑定相册后会显示在这里。" />}
              >
                <div class="grid">
                  <For each={dashboard().albumBreakdown}>
                    {(album) => (
                      <BarRow
                        title={album.name}
                        subtitle={album.album_value}
                        percent={album.total ? (album.publicCount / album.total) * 100 : 0}
                        label={`${album.publicCount} / ${album.total}`}
                      />
                    )}
                  </For>
                </div>
              </Show>
            </section>

            <section class={`${cardCls} p-5`}>
              <DashboardHeading
                title="标签分布"
                detail={
                  dashboard().summary.totalTags
                    ? `最常用的标签 · 共 ${dashboard().summary.totalTags} 个`
                    : "最常用的标签"
                }
              />
              <Show
                when={dashboard().tagBreakdown.length > 0}
                fallback={<EmptyState title="还没有标签" detail="在照片详情中添加标签后会显示在这里。" />}
              >
                <div class="grid">
                  <For each={dashboard().tagBreakdown}>
                    {(tag) => {
                      const max = dashboard().tagBreakdown[0]?.count ?? 0;
                      return (
                        <BarRow
                          title={tag.label}
                          percent={max ? (tag.count / max) * 100 : 0}
                          label={String(tag.count)}
                        />
                      );
                    }}
                  </For>
                </div>
              </Show>
            </section>
          </div>

          <section class={`${cardCls} p-5`}>
            <DashboardHeading title="器材统计" detail="按相机与镜头组合汇总" />
            <Show
              when={dashboard().equipmentBreakdown.length > 0}
              fallback={<EmptyState title="还没有器材信息" detail="照片导入 EXIF 后会显示在这里。" />}
            >
              <div class="grid">
                <For each={dashboard().equipmentBreakdown}>
                  {(item) => {
                    const max = Math.max(0, ...dashboard().equipmentBreakdown.map((entry) => entry.count));
                    return (
                      <BarRow
                        title={equipmentLabel(item.camera, "未知相机")}
                        subtitle={equipmentLabel(item.lens, "未知镜头")}
                        percent={max ? (item.count / max) * 100 : 0}
                        label={String(item.count)}
                      />
                    );
                  }}
                </For>
              </div>
            </Show>
          </section>
        </section>
      )}
    </Show>
  );
}

function DashboardHeading(props: { title: string; detail: string }) {
  return (
    <div class="mb-4.5 flex items-end justify-between gap-4">
      <div>
        <div class={`mb-1.5 ${metaCls}`}>ADMIN / OVERVIEW</div>
        <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">{props.title}</h2>
      </div>
      <span class={metaCls}>{props.detail}</span>
    </div>
  );
}

function DashboardMetric(props: { label: string; value: number }) {
  return (
    <div class={`${cardCls} grid gap-2 p-5`}>
      <span class={metaCls}>{props.label}</span>
      <strong class="text-3xl font-semibold tracking-tight text-foreground tabular-nums">
        {props.value}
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

function BarRow(props: { title: string; subtitle?: string; percent: number; label: string }) {
  return (
    <div class="grid grid-cols-[minmax(130px,0.8fr)_minmax(100px,1fr)_auto] items-center gap-4 border-t border-border py-3.5 max-[760px]:grid-cols-[1fr_auto] max-[760px]:[&>[data-bar]]:col-span-full max-[760px]:[&>[data-bar]]:row-start-2">
      <div class="grid gap-1">
        <strong class="truncate text-[0.87rem] font-medium text-foreground">{props.title}</strong>
        <Show when={props.subtitle}>
          <span class={metaCls}>{props.subtitle}</span>
        </Show>
      </div>
      <div class="h-1 overflow-hidden rounded-full bg-muted" data-bar>
        <span
          class="block h-full rounded-full bg-primary"
          style={{ width: `${Math.min(100, Math.max(0, props.percent))}%` }}
        />
      </div>
      <small class={metaCls}>{props.label}</small>
    </div>
  );
}

function equipmentLabel(value: string, fallback: string) {
  return value === "Unknown" ? fallback : value;
}

import { Aperture, ArrowLeft, CalendarDays, Camera, Images, Tags } from "@lucide/solid";
import { Button } from "@ui-sdk/solid/button";
import { For, Show, createEffect, createSignal } from "solid-js";

import { BlurhashImage } from "../components/BlurhashImage";
import { libraryDimensions, libraryHref, libraryPath, type LibraryCover, type LibraryDimension, type LibraryGroup, type LibraryOverview } from "../library";
import { PublicHome } from "./HomeView";
import "./library.css";

const dimensions = {
  year: { label: "年份", icon: CalendarDays },
  camera: { label: "相机", icon: Camera },
  lens: { label: "镜头", icon: Aperture },
  album: { label: "相册", icon: Images },
  tag: { label: "标签", icon: Tags },
};
const countFormat = new Intl.NumberFormat("zh-CN");

function FolderShape() {
  return (
    <svg class="library-folder-shape" viewBox="0 0 143 98" aria-hidden="true">
      <path d="M14.5 1H47A9 9 0 0 1 56 8.5H127.5A9 9 0 0 1 136.5 17.5V86A9 9 0 0 1 127.5 95H14.5A9 9 0 0 1 5.5 86V10A9 9 0 0 1 14.5 1Z" vector-effect="non-scaling-stroke" />
    </svg>
  );
}

function FolderPhoto(props: { photo: LibraryCover; eager?: boolean }) {
  return (
    <div class="library-cover-tile">
      <Images class="library-cover-icon" size={16} strokeWidth={1.4} />
      <BlurhashImage class="size-full" src={props.photo.preview_url} blurhash={props.photo.blurhash}
        loading={props.eager ? "eager" : "lazy"} />
    </div>
  );
}

function LibraryFolder(props: { item: LibraryGroup; dimension: LibraryDimension; index: number }) {
  const collage = () => props.item.covers.slice(0, 3);
  const fan = () => [...props.item.covers.slice(3), ...collage()].slice(0, 4);
  const count = () => countFormat.format(props.item.count);

  return (
    <a class="library-group" href={libraryHref(props.dimension, props.item.value)}
      aria-label={`${props.item.label}，${count()} 张`} data-tone={props.index % 5}>
      <div class="library-cover" aria-hidden="true">
        <FolderShape />
        <div class="library-folder-fan" data-photos={fan().length}>
          <For each={fan()}>
            {(photo) => <div class="library-folder-print"><FolderPhoto photo={photo} /></div>}
          </For>
        </div>
        <div class="library-folder-face">
          <div class="library-collage" data-tiles={collage().length}>
            <For each={collage()}>
              {(photo) => <FolderPhoto photo={photo} eager={props.index < 5} />}
            </For>
          </div>
        </div>
      </div>
      <div class="library-group-caption" aria-hidden="true">
        <span class="library-folder-label"><span>{props.item.label}</span></span>
        <span class="library-folder-count"><span>× {count()}</span></span>
      </div>
    </a>
  );
}

function LibrarySection(props: { dimension: LibraryDimension; groups: LibraryGroup[] }) {
  const { label, icon: Icon } = dimensions[props.dimension];
  const headingId = `library-${props.dimension}`;

  return (
    <section class="library-section" aria-labelledby={headingId}>
      <div class="library-section-heading">
        <h2 id={headingId}><Icon size={17} aria-hidden="true" />{label}</h2>
        <span class="library-count">{countFormat.format(props.groups.length)} 组</span>
      </div>
      <Show when={props.groups.length > 0} fallback={<p class="library-section-empty">暂无{label}分组</p>}>
        <ul class="library-grid">
          <For each={props.groups}>
            {(item, index) => <li><LibraryFolder item={item} dimension={props.dimension} index={index()} /></li>}
          </For>
        </ul>
      </Show>
    </section>
  );
}

export function PublicLibrary(props: { dimension: LibraryDimension; value?: string }) {
  const [overview, setOverview] = createSignal<LibraryOverview>();
  const [failed, setFailed] = createSignal(false);
  const [attempt, setAttempt] = createSignal(0);
  const group = () => overview()?.[props.dimension].find((item) => item.value === props.value);

  createEffect(attempt, () => {
    const controller = new AbortController();
    setFailed(false);
    void fetch("/api/public/library/overview", { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json() as Promise<{ data: LibraryOverview }>;
      })
      .then(({ data }) => {
        if (!controller.signal.aborted) setOverview(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  });

  return (
    <>
      <div class="library-index">
        <header class="library-header">
          <h1 class="sr-only">照片档案</h1>
          <Show when={!props.value}><p>按拍摄时间、器材或主题浏览照片。</p></Show>
        </header>
        <Show when={props.value} fallback={
          <main id="main-content" class="library-body" aria-busy={!overview() && !failed() ? "true" : undefined}>
            <Show when={!failed()} fallback={
              <div class="library-message" role="status">
                <p>档案加载失败</p>
                <Button class="action-outline" onClick={() => setAttempt((current) => current + 1)}>重试</Button>
              </div>
            }>
              <Show when={overview()} fallback={
                <div class="library-grid" aria-hidden="true">
                  <For each={[0, 1, 2, 3]}>
                    {() => <div class="library-cover library-skeleton"><FolderShape /></div>}
                  </For>
                </div>
              }>
                {(data) => <For each={libraryDimensions}>
                  {(dimension) => <LibrarySection dimension={dimension} groups={data()[dimension]} />}
                </For>}
              </Show>
            </Show>
          </main>
        }>
          {(value) => (
            <div class="library-body library-detail">
              <a class="library-back" href={libraryPath}>
                <ArrowLeft size={15} aria-hidden="true" /> 返回档案
              </a>
              <div class="library-section-heading">
                <h2>{group()?.label ?? value()}</h2>
                <Show when={group()}>
                  {(item) => <span class="library-count">{countFormat.format(item().count)} 张</span>}
                </Show>
              </div>
            </div>
          )}
        </Show>
      </div>
      <Show when={props.value}>
        {(value) => <PublicHome library={{ dimension: props.dimension, value: value() }} />}
      </Show>
    </>
  );
}

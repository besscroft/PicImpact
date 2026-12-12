import { Aperture, Camera, Images } from "@lucide/solid";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@ui-sdk/solid/hover-card";
import { For, Show, createSignal } from "solid-js";
import { BlurhashImage } from "../components/BlurhashImage";
import { libraryHref, type LibraryGroup } from "../library";

const icons = { camera: Camera, lens: Aperture, tag: Images };

export function PreviewInfoPopover(props: { dimension: "camera" | "lens" | "tag"; value: string; children: string }) {
  const [group, setGroup] = createSignal<LibraryGroup>();
  const [requested, setRequested] = createSignal(false);
  const Icon = icons[props.dimension];

  function load() {
    if (requested()) return;
    setRequested(true);
    const query = new URLSearchParams({ dimension: props.dimension, value: props.value });
    void fetch(`/api/public/library?${query}`)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result = await response.json() as { data: LibraryGroup[] };
        setGroup(result.data.find((item) => item.value === props.value));
      })
      .catch(() => setRequested(false));
  }

  const covers = () => group()?.covers.slice(0, 4) ?? [];

  return (
    <HoverCard delay={250} closeDelay={120}>
      <HoverCardTrigger class="preview-info-link" href={libraryHref(props.dimension, props.value)}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") load(); }} onFocus={load}>
        <span class="preview-info-label"><Icon aria-hidden="true" /><span>{props.children}</span></span>
      </HoverCardTrigger>
      <HoverCardContent class="preview-info-card" side="top" align="center" sideOffset={12} collisionPadding={12}>
        <span class="preview-info-collage" data-tiles={covers().length}>
          <For each={covers()}>{(cover) => (
            <BlurhashImage class="preview-info-cover" src={cover.preview_url} blurhash={cover.blurhash} loading="eager" />
          )}</For>
        </span>
        <span class="preview-info-caption">
          <strong>{props.children}</strong>
          <Show when={group()}>{(data) => <span>{data().count} 张照片</span>}</Show>
        </span>
      </HoverCardContent>
    </HoverCard>
  );
}

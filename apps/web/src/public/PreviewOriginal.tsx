import { Show, createEffect, createSignal } from "solid-js";
import { BlurhashImage } from "../components/BlurhashImage";
import { readBlobWithProgress } from "../transfer-progress";
import { PreviewProgress } from "./PreviewProgress";

export function PreviewOriginal(props: {
  source: string;
  fallback?: string | null;
  blurhash?: string | null;
  alt: string;
  onPreviewLoad: (image: HTMLImageElement) => void;
  onLoad: (source: string, isOriginal: boolean, image: HTMLImageElement) => void;
  onError: () => void;
}) {
  const [original, setOriginal] = createSignal<string>();
  const [progress, setProgress] = createSignal<number | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [useFallback, setUseFallback] = createSignal(false);
  const [fallbackLoaded, setFallbackLoaded] = createSignal<{ url: string; image: HTMLImageElement }>();
  const [fallbackFailed, setFallbackFailed] = createSignal(false);
  const [originalLoaded, setOriginalLoaded] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const fallback = () => props.fallback !== props.source ? props.fallback : undefined;

  function originalFailed() {
    setLoading(false);
    if (!fallback() || fallbackFailed()) { fail(); return; }
    setUseFallback(true);
    const loaded = fallbackLoaded();
    if (loaded) props.onLoad(loaded.url, false, loaded.image);
  }

  function fail() {
    setFailed(true);
    props.onError();
  }

  createEffect(() => props.source, (url) => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    void (async () => {
      let response: Response;
      try {
        response = await fetch(url, { signal: controller.signal });
      } catch {
        if (!controller.signal.aborted) setOriginal(url);
        return;
      }

      try {
        const blob = await readBlobWithProgress(response, (value) => {
          if (!controller.signal.aborted) setProgress(value);
        });
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setOriginal(objectUrl);
      } catch {
        if (!controller.signal.aborted) originalFailed();
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  });

  return (
    <>
      <div class="preview-image-frame preview-media">
        <div class="preview-original-base preview-media" data-ready={originalLoaded() ? "true" : undefined}>
          <Show when={loading() && !props.blurhash && !fallbackLoaded()}>
            <div class="preview-image-placeholder" aria-hidden="true" />
          </Show>
          <BlurhashImage class="preview-media" src={fallback()} blurhash={props.blurhash}
            alt={originalLoaded() ? "" : props.alt} fit="contain" loading="eager" fadeIn={false} onLoad={(url, image) => {
              setFallbackLoaded({ url, image });
              if (useFallback()) props.onLoad(url, false, image);
              else if (!originalLoaded()) props.onPreviewLoad(image);
            }} onError={() => {
              setFallbackFailed(true);
              if (useFallback()) fail();
            }} />
        </div>
        <Show when={!useFallback() && !failed() && original()} keyed>
          {(url) => <BlurhashImage class="preview-media" src={url} alt={originalLoaded() ? props.alt : ""}
            fit="contain" loading="eager" fadeIn={Boolean(fallbackLoaded())} onLoad={(loadedUrl, image) => {
              setOriginalLoaded(true);
              setLoading(false);
              props.onLoad(loadedUrl, true, image);
            }} onError={originalFailed} />}
        </Show>
      </div>
      <Show when={loading()}>
        <PreviewProgress class="preview-original-progress" value={progress()}
          label={progress() === 100 ? "正在解码原图…" : "正在加载原图…"} />
      </Show>
      <Show when={useFallback() && !failed()}>
        <span class="preview-original-progress" role="status">{fallbackLoaded() ? "原图无法显示，已切换到预览图" : "原图无法显示，正在加载预览图…"}</span>
      </Show>
    </>
  );
}

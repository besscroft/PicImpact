import { Show, createEffect, createSignal } from "solid-js";
import { BlurhashImage } from "../components/BlurhashImage";
import { readBlobWithProgress } from "../transfer-progress";
import { PreviewProgress } from "./PreviewProgress";

export function PreviewOriginal(props: {
  source: string;
  fallback?: string | null;
  blurhash?: string | null;
  alt: string;
  onLoad: (source: string, isOriginal: boolean) => void;
  onError: () => void;
}) {
  const [original, setOriginal] = createSignal<string>();
  const [progress, setProgress] = createSignal<number | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [useFallback, setUseFallback] = createSignal(false);
  const [fallbackLoaded, setFallbackLoaded] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const source = () => failed() ? undefined : useFallback() ? props.fallback : original();

  function originalFailed() {
    setLoading(false);
    if (props.fallback && props.fallback !== props.source) setUseFallback(true);
    else fail();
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
      <Show when={source()} keyed fallback={<BlurhashImage class="preview-media" blurhash={props.blurhash} fit="contain" />}>
        {(url) => <BlurhashImage class="preview-media" src={url} blurhash={props.blurhash} alt={props.alt}
          fit="contain" loading="eager" onLoad={(loadedUrl) => {
            setLoading(false);
            if (useFallback()) setFallbackLoaded(true);
            props.onLoad(loadedUrl, !useFallback());
          }} onError={() => { if (useFallback()) fail(); else originalFailed(); }} />}
      </Show>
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

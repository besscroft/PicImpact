import { For, Show, createEffect, createSignal } from "solid-js";
import { analyzePhoto, loadPhotoImage } from "./photo-analysis";

type Result = NonNullable<ReturnType<typeof analyzePhoto>>;
const cache = new Map<string, Result>();
const channelColors = ["#ff6961", "#34c759", "#409cff", "#e7e7e7"];
const toneFields = [["tone", "影调"], ["brightness", "亮度"], ["contrast", "对比度"], ["shadows", "暗部"], ["highlights", "高光"]] as const;
const histogramGrid = "M0 25H127 M0 50H127 M0 75H127 M31.75 0V100 M63.5 0V100 M95.25 0V100";

export function PreviewAnalysis(props: { source: string | null; mediaError: boolean }) {
  const [result, setResult] = createSignal<{ source: string; data?: Result; crossOrigin?: boolean }>();
  const current = () => result()?.source === props.source ? result() : undefined;
  const unavailable = () => props.mediaError || Boolean(current() && !current()?.data);
  const pending = () => !current() && !props.mediaError;

  createEffect(() => props.source, (source) => {
    if (!source) return;
    const cached = cache.get(source);
    if (cached) {
      cache.delete(source);
      cache.set(source, cached);
      setResult({ source, data: cached });
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const image = await loadPhotoImage(source, controller.signal);
        if (controller.signal.aborted) return;
        const canvas = document.createElement("canvas");
        const scale = Math.min(1, 300 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("Canvas unavailable");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const data = analyzePhoto(context.getImageData(0, 0, canvas.width, canvas.height).data);
        if (data) {
          cache.set(source, data);
          if (cache.size > 64) cache.delete(cache.keys().next().value!);
        }
        setResult({ source, data: data ?? undefined });
      } catch {
        if (!controller.signal.aborted) setResult({ source, crossOrigin: new URL(source, location.href).origin !== location.origin });
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  });

  const paths = () => {
    const channels = current()?.data?.channels;
    if (!channels) return [];
    const peak = Math.max(1, ...channels.flatMap((channel) => [...channel]));
    return channels.map((channel) => `M0,100 ${Array.from(channel, (value, index) =>
      `L${index},${100 - Math.round(value * 96 / peak)}`).join(" ")} L127,100 Z`);
  };

  return (
    <>
      <section aria-busy={pending() ? "true" : undefined}>
        <h2 class="preview-section-title">色调分析</h2>
        <Show when={!unavailable()} fallback={
          <p class="preview-tone-placeholder">{current()?.crossOrigin ? "无法读取跨域图片的像素，请检查存储的 CORS 配置。" : "无法读取这张照片的像素"}</p>
        }>
          <dl class="preview-tone">
            <For each={toneFields}>{([key, label]) => (
              <div><dt>{label}</dt><dd>
                <Show when={current()?.data} fallback={<span class="preview-tone-skeleton" aria-hidden="true" />}>
                  {(data) => key === "tone" ? data().tone : `${data()[key]}%`}
                </Show>
              </dd></div>
            )}</For>
          </dl>
        </Show>
      </section>
      <section aria-busy={pending() ? "true" : undefined}>
        <h2 class="preview-section-title">直方图</h2>
        <div class="preview-histogram">
          <Show when={paths().length > 0} fallback={pending()
            ? <>
              <svg class="preview-histogram-skeleton" viewBox="0 0 127 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={histogramGrid} stroke="#ffffff14" stroke-width=".5" />
              </svg>
              <span class="preview-histogram-status">{props.source ? "正在分析…" : "等待图像加载…"}</span>
            </>
            : <span>直方图不可用</span>}>
            <svg viewBox="0 0 127 100" preserveAspectRatio="none" role="img" aria-label="从左到右为暗部至高光，显示 RGB 和亮度分布">
              <path d={histogramGrid} stroke="#ffffff14" stroke-width=".5" />
              <For each={paths()}>{(path, index) => (
                <path d={path} fill={channelColors[index()]} fill-opacity=".25" stroke={channelColors[index()]} stroke-opacity=".75" stroke-width=".35" />
              )}</For>
            </svg>
          </Show>
        </div>
      </section>
    </>
  );
}

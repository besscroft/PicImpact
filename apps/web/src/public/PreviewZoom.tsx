import { Minus, Plus } from "@lucide/solid";
import { XIcon } from "@picimpact/utils/icons";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@ui-sdk/solid/dialog";
import { Show, createEffect, createSignal } from "solid-js";
import { IconButton, IconTooltip } from "../components/IconTooltip";
import { loadPhotoImage } from "./photo-analysis";
import type { createPreviewRenderer } from "./preview-webgl";
import "./preview-zoom.css";

type Point = { x: number; y: number };

export function PreviewZoom(props: { title: string; source: string; fallback?: string | null; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <PreviewZoomContent title={props.title} source={props.source} fallback={props.fallback} />
    </Dialog>
  );
}

export function PreviewZoomContent(props: { title: string; source: string; fallback?: string | null }) {
  const [stage, setStage] = createSignal<HTMLDivElement>();
  const [canvas, setCanvas] = createSignal<HTMLCanvasElement>();
  const [imageSize, setImageSize] = createSignal({ width: 0, height: 0 });
  const [viewSize, setViewSize] = createSignal({ width: 0, height: 0 });
  const [view, setView] = createSignal({ scale: 1, x: 0, y: 0 });
  const [usingFallback, setUsingFallback] = createSignal(false);
  const source = () => (usingFallback() && props.fallback) || props.source;
  const [failed, setFailed] = createSignal(false);
  const [renderer, setRenderer] = createSignal<ReturnType<typeof createPreviewRenderer>>();
  const pointers = new Map<number, Point>();
  const fit = () => {
    const { width, height } = imageSize();
    const box = viewSize();
    const scale = width && height ? Math.min(box.width / width, box.height / height) : 0;
    return { width: width * scale, height: height * scale };
  };
  const update = (scale: number, x: number, y: number) => {
    const box = viewSize();
    const image = fit();
    const maxX = Math.max(0, (image.width * scale - box.width) / 2);
    const maxY = Math.max(0, (image.height * scale - box.height) / 2);
    setView({ scale, x: Math.max(-maxX, Math.min(maxX, x)), y: Math.max(-maxY, Math.min(maxY, y)) });
  };
  const zoom = (factor: number, anchor = { x: 0, y: 0 }, move = { x: 0, y: 0 }) => {
    if (!imageSize().width) return;
    const previous = view();
    const scale = Math.max(1, Math.min(16, previous.scale * factor));
    const ratio = scale / previous.scale;
    update(scale, anchor.x + (previous.x - anchor.x) * ratio + move.x,
      anchor.y + (previous.y - anchor.y) * ratio + move.y);
  };
  const reset = () => update(1, 0, 0);
  const local = (point: Point) => {
    const bounds = stage()!.getBoundingClientRect();
    return { x: point.x - bounds.left - bounds.width / 2, y: point.y - bounds.top - bounds.height / 2 };
  };

  createEffect(stage, (element) => {
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setViewSize({ width: element.clientWidth, height: element.clientHeight });
      const current = view();
      update(current.scale, current.x, current.y);
    });
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoom(Math.exp(-Math.sign(event.deltaY) * Math.min(120, Math.abs(event.deltaY) * (event.deltaMode ? 20 : 1)) * 0.004),
        local({ x: event.clientX, y: event.clientY }));
    };
    observer.observe(element);
    element.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); element.removeEventListener("wheel", wheel); };
  });

  createEffect(() => [canvas(), source()] as const, ([element, url]) => {
    if (!element) return;
    const controller = new AbortController();
    let active: ReturnType<typeof createPreviewRenderer> | undefined;
    setRenderer(undefined);
    element.addEventListener("webglcontextlost", lose);
    function lose() { setRenderer(undefined); }
    void Promise.all([import("./preview-webgl"), loadPhotoImage(url, controller.signal)])
      .then(([module, image]) => {
        if (controller.signal.aborted) return;
        setImageSize({ width: image.naturalWidth, height: image.naturalHeight });
        active = module.createPreviewRenderer(element, image);
        setRenderer(active);
      }).catch(() => {});
    return () => {
      controller.abort();
      element.removeEventListener("webglcontextlost", lose);
      active?.dispose();
    };
  });

  createEffect(() => ({ renderer: renderer(), box: viewSize(), image: fit(), view: view() }), (state) => {
    if (!state.box.width || !state.box.height) return;
    const { scale, x, y } = state.view;
    state.renderer?.draw(state.box.width, state.box.height, state.image.width * scale, state.image.height * scale, x, y);
  });

  function movePointer(event: PointerEvent) {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const current = { x: event.clientX, y: event.clientY };
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, current);
    const delta = { x: current.x - previous.x, y: current.y - previous.y };
    if (!other) { zoom(1, undefined, delta); return; }
    const distance = Math.hypot(previous.x - other.x, previous.y - other.y);
    if (!distance) return;
    zoom(Math.hypot(current.x - other.x, current.y - other.y) / distance,
      local({ x: (previous.x + other.x) / 2, y: (previous.y + other.y) / 2 }), { x: delta.x / 2, y: delta.y / 2 });
  }

  return (
      <DialogContent class="preview-zoom" onKeyDown={(event) => {
        if (event.key === "+" || event.key === "=") zoom(1.5);
        else if (event.key === "-") zoom(1 / 1.5);
        else if (event.key === "0") reset();
        else return;
        event.preventDefault();
      }}>
        <header class="preview-zoom-bar">
          <DialogTitle>{props.title}</DialogTitle>
          <div class="preview-zoom-controls">
            <IconButton type="button" aria-label="缩小" onClick={() => zoom(1 / 1.5)}><Minus class="mx-auto size-5" aria-hidden="true" /></IconButton>
            <button type="button" aria-label="重置缩放" onClick={reset}>{Math.round(view().scale * 100)}%</button>
            <IconButton type="button" aria-label="放大" onClick={() => zoom(1.5)}><Plus class="mx-auto size-5" aria-hidden="true" /></IconButton>
            <IconTooltip label="退出全屏" side="bottom" render={(trigger) => (
              <DialogClose {...trigger} data-animated-icon-trigger="" aria-label="退出全屏"><XIcon class="mx-auto size-5" strokeWidth={2} /></DialogClose>
            )} />
          </div>
        </header>
        <div class="preview-zoom-stage" ref={setStage}
          onPointerDown={(event) => {
            if (event.button !== 0 || pointers.size >= 2) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
          }} onPointerMove={movePointer}
          onLostPointerCapture={(event) => { pointers.delete(event.pointerId); }}
          onDblClick={(event) => { if (view().scale > 1) reset(); else zoom(2, local({ x: event.clientX, y: event.clientY })); }}>
          <Show when={!failed()} fallback={<p role="status">无法预览这张照片。</p>}>
            <img src={source()} alt={props.title} draggable={false} hidden={Boolean(renderer())}
              style={{ transform: `translate(${view().x}px, ${view().y}px) scale(${view().scale})` }}
              onLoad={(event) => setImageSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => {
                if (props.fallback && props.fallback !== source()) setUsingFallback(true);
                else setFailed(true);
              }} />
            <Show when={source()} keyed>
              {(url) => <canvas class="preview-zoom-canvas" data-source={url} ref={setCanvas} hidden={!renderer()} aria-hidden="true" />}
            </Show>
            <Show when={!imageSize().width}>
              <p class="preview-zoom-status" role="status">正在加载照片…</p>
            </Show>
          </Show>
        </div>
      </DialogContent>
  );
}

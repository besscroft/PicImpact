import { Check, Folder, FolderMinus, LoaderCircle, Search } from "@lucide/solid";
import { Button } from "@ui-sdk/solid/button";
import {
  Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle,
} from "@ui-sdk/solid/dialog";
import { Input } from "@ui-sdk/solid/input";
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/solid/radio";
import { createMemo, createSignal, For, Show } from "solid-js";
import {
  btnOutline, btnPrimary, dialogBackdropCls, dialogContentNarrowCls, dialogFooterCls,
  focusRing, inputCls,
} from "../admin/shared";
import { toast } from "../notifications";
import type { Album } from "../types";

const unlinkValue = "";
const optionCls = `flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-colors hover:bg-muted has-data-checked:border-border has-data-checked:bg-muted has-data-disabled:cursor-default has-data-disabled:opacity-60`;
const radioCls = `ml-auto grid size-4 shrink-0 place-items-center rounded-full border border-muted-foreground/60 data-checked:border-foreground data-checked:bg-foreground data-checked:text-background ${focusRing}`;

export function BatchAlbumDialog(props: {
  ids: string[];
  albums: Album[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [query, setQuery] = createSignal("");
  const [destination, setDestination] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal(false);
  const album = () => props.albums.find((item) => item.album_value === destination());
  const filtered = createMemo(() => {
    const term = query().trim().toLowerCase();
    return props.albums.filter((item) =>
      item.name.toLowerCase().includes(term) || item.album_value.toLowerCase().includes(term),
    );
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const target = album();
    const unlinking = destination() === unlinkValue;
    if (pending() || (!unlinking && !target)) return;
    setPending(true);
    try {
      const response = await fetch("/api/photos/batch-album", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: props.ids, album_value: unlinking ? null : target?.album_value }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(response.status === 400 && error?.message ? error.message : "相册修改失败，请重试");
      }
      const { data: { updated } } = await response.json() as { data: { updated: number } };
      props.onSaved();
      if (updated === 0) {
        toast.warning("所选图片已不存在，未修改任何相册");
      } else {
        const message = unlinking ? `已解除 ${updated} 张图片的相册绑定` : `已将 ${updated} 张图片移至「${target?.name}」`;
        const skipped = props.ids.length - updated;
        if (skipped > 0) toast.warning(`${message}，另有 ${skipped} 张图片已不存在`);
        else toast.success(message);
      }
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "相册修改失败，请重试");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog defaultOpen onOpenChange={(open, details) => {
      if (open) return;
      if (pending()) details.cancel();
      else props.onClose();
    }}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={`${dialogContentNarrowCls} max-w-[calc(100%-24px)]`} initialFocus="content">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class="flex-none border-b border-border px-5 pt-5 pb-4">
            <DialogTitle class="m-0 text-base font-semibold text-foreground">修改相册</DialogTitle>
            <DialogDescription class="mt-1.5 mb-0 text-sm leading-relaxed text-muted-foreground">
              将替换所选 <strong class="font-semibold text-foreground tabular-nums">{props.ids.length}</strong> 张图片的相册归属，不会删除图片。
            </DialogDescription>
          </header>
          <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
            <Show when={props.albums.length > 0}>
              <div class="relative">
                <Search class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  class={`${inputCls} pl-9`}
                  type="search"
                  aria-label="搜索相册"
                  placeholder="搜索相册名称或路径"
                  value={query()}
                  onValueChange={setQuery}
                  disabled={pending()}
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.isComposing) event.preventDefault(); }}
                />
              </div>
            </Show>
            <RadioGroup class="grid gap-1" aria-label="目标相册" value={destination()} onValueChange={setDestination} disabled={pending()}>
              <Show when={filtered().length > 0} fallback={
                <p class="m-0 px-2.5 py-3 text-sm text-muted-foreground" role="status">
                  {props.albums.length ? "没有找到匹配的相册。" : "还没有可选相册。"}
                </p>
              }>
                <For each={filtered()}>
                  {(item) => (
                    <label class={optionCls}>
                      <Folder class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span class="grid min-w-0 flex-1 gap-0.5">
                        <span class="break-words font-medium">{item.name}</span>
                        <span class="break-all text-xs text-muted-foreground">{item.album_value}</span>
                      </span>
                      <Show when={item.show !== 0}>
                        <span class="shrink-0 text-xs text-muted-foreground">私有</span>
                      </Show>
                      <Radio class={radioCls} value={item.album_value}>
                        <RadioIndicator><Check class="size-3" aria-hidden="true" /></RadioIndicator>
                      </Radio>
                    </label>
                  )}
                </For>
              </Show>
              <div class="mt-1 border-t border-border pt-2">
                <label class={optionCls}>
                  <FolderMinus class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span class="min-w-0 flex-1 font-medium">解除相册绑定</span>
                  <Radio class={radioCls} value={unlinkValue}>
                    <RadioIndicator><Check class="size-3" aria-hidden="true" /></RadioIndicator>
                  </Radio>
                </label>
              </div>
            </RadioGroup>
          </div>
          <footer class={`${dialogFooterCls} flex-wrap items-center`}>
            <Show when={album()}>
              {(target) => <span class="mr-auto min-w-0 flex-1 truncate text-xs text-muted-foreground" title={target().name}>移至：{target().name}</span>}
            </Show>
            <DialogClose class={btnOutline} disabled={pending()}>取消</DialogClose>
            <Button class={btnPrimary} type="submit" disabled={pending() || (destination() !== unlinkValue && !album())}>
              <Show when={pending()}>
                <LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" />
              </Show>
              {pending() ? "保存中…" : destination() === unlinkValue ? "确认解绑" : "保存修改"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

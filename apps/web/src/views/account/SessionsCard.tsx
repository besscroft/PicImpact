import { Monitor, Smartphone } from "@lucide/solid";
import { Button } from "@ui-sdk/solid/button";
import { For, Show, createEffect, createSignal } from "solid-js";

import { badgeSecondary, btnOutline, cardCls, metaCls, rowAction } from "../../admin/shared";
import { type AuthSessionInfo, sessions } from "../../auth-client";
import { toast } from "../../notifications";
import { SecurityConfirm } from "./SecurityConfirm";

export function SessionsCard(props: {
  version: number;
  headingRef: (element: HTMLHeadingElement) => void;
}) {
  const [items, setItems] = createSignal<AuthSessionInfo[]>();
  const [error, setError] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  const [target, setTarget] = createSignal<AuthSessionInfo | "others">();
  let requestVersion = 0;

  async function refresh() {
    const version = ++requestVersion;
    setItems(undefined);
    setError(undefined);
    const result = await sessions.list();
    if (version !== requestVersion) return;
    if (result.error) setError(result.error.message);
    else setItems(result.data.sort((left, right) => Number(right.isCurrent) - Number(left.isCurrent)));
  }

  async function revoke(selection: AuthSessionInfo | "others") {
    setBusy(true);
    const others = selection === "others";
    const result = others ? await sessions.revokeOthers() : await sessions.revoke(selection.token);
    if (result.error || !result.data.status) {
      toast.error(result.error?.message || "撤销会话失败，请重试");
    } else {
      toast.success(others ? "其他登录会话已撤销" : "登录会话已撤销");
      await refresh();
    }
    setBusy(false);
  }

  createEffect(() => props.version, () => void refresh());

  return (
    <section class={`${cardCls} p-5`} aria-labelledby="account-sessions-title">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="account-sessions-title" ref={props.headingRef} tabindex={-1} class="m-0 text-lg font-semibold tracking-tight text-foreground">
          登录会话
        </h2>
        <Button
          class={btnOutline}
          disabled={busy() || !items()?.some((item) => !item.isCurrent)}
          onClick={() => setTarget("others")}
        >
          撤销其他会话
        </Button>
      </div>
      <Show when={error()}>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p class={`m-0 ${metaCls}`} role="status">无法读取登录会话：{error()}</p>
          <Button class={btnOutline} onClick={refresh}>重试</Button>
        </div>
      </Show>
      <Show when={!error() && !items()}>
        <p class={`m-0 border-t border-border pt-3 ${metaCls}`} role="status">正在读取登录会话…</p>
      </Show>
      <ul class="m-0 list-none p-0">
        <For each={items()}>
          {(item) => (
            <li class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 border-t border-border py-3 last:pb-0">
              <span class="grid size-8 place-items-center rounded-lg bg-muted text-foreground" aria-hidden="true">
                <Show when={/iPhone|iPad|iOS|Android/i.test(item.userAgent ?? "")} fallback={<Monitor class="size-4" />}>
                  <Smartphone class="size-4" />
                </Show>
              </span>
              <div class="grid min-w-0 gap-0.5">
                <span class="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                  {describeDevice(item.userAgent)}
                  <Show when={item.isCurrent}><span class={badgeSecondary}>本会话</span></Show>
                </span>
                <span class={`wrap-anywhere tabular-nums ${metaCls}`}>{item.ipAddress || "IP 未知"}</span>
                <Show when={item.createdAt}>
                  {(value) => <span class={`tabular-nums ${metaCls}`}>登录于 {formatDate(value())}</span>}
                </Show>
                <span class={`tabular-nums ${metaCls}`}>过期于 {formatDate(item.expiresAt)}</span>
              </div>
              <Show when={!item.isCurrent}>
                <Button class={rowAction} disabled={busy()} aria-label={`撤销${describeDevice(item.userAgent)}的会话`} onClick={() => setTarget(item)}>
                  撤销
                </Button>
              </Show>
            </li>
          )}
        </For>
      </ul>
      <Show when={target()} keyed>
        {(selection) => (
          <SecurityConfirm
            title={selection === "others" ? "撤销其他会话？" : "撤销登录会话？"}
            description={selection === "others" ? "其他设备需要重新登录，当前浏览器不会退出。" : `「${describeDevice(selection.userAgent)}」需要重新登录。`}
            action="撤销"
            onConfirm={() => void revoke(selection)}
            onClose={() => setTarget(undefined)}
          />
        )}
      </Show>
    </section>
  );
}

function describeDevice(userAgent?: string | null) {
  if (!userAgent) return "未知设备";
  if (/iPhone|iPad|iOS/i.test(userAgent)) return "iOS 设备";
  if (/Android/i.test(userAgent)) return "Android 设备";
  if (/Macintosh|Mac OS/i.test(userAgent)) return "macOS 设备";
  if (/Windows/i.test(userAgent)) return "Windows 设备";
  if (/Linux/i.test(userAgent)) return "Linux 设备";
  return "其他设备";
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

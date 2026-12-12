import { KeyRound } from "@lucide/solid";
import { DeleteIcon, FilePenLineIcon } from "@picimpact/utils/icons";
import { Button } from "@ui-sdk/solid/button";
import { Input } from "@ui-sdk/solid/input";
import { toast } from "../../notifications";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/solid/dialog";
import { For, Show, createSignal } from "solid-js";

import {
  btnOutline,
  btnPrimary,
  cardCls,
  dialogBackdropCls,
  dialogContentNarrowCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  fieldCls,
  inputCls,
  labelCls,
  metaCls,
  rowAction,
} from "../../admin/shared";
import { type PasskeyInfo, passkey } from "../../auth-client";
import { SecurityConfirm } from "./SecurityConfirm";

export function PasskeyCard(props: {
  items: PasskeyInfo[] | undefined;
  error: string | undefined;
  onRefresh: () => Promise<void>;
  headingRef: (element: HTMLHeadingElement) => void;
}) {
  const [registerOpen, setRegisterOpen] = createSignal(false);
  const [pendingDelete, setPendingDelete] = createSignal<PasskeyInfo>();
  const [pendingRename, setPendingRename] = createSignal<PasskeyInfo>();
  const [deleting, setDeleting] = createSignal(false);

  async function removeTarget(target: PasskeyInfo) {
    setDeleting(true);
    const result = await passkey.remove(target.id);
    if (result.error || !result.data.status) {
      toast.error(result.error?.message || "删除 Passkey 失败，请重试");
    } else {
      toast.success("Passkey 已删除");
      await props.onRefresh();
    }
    setDeleting(false);
  }

  return (
    <section class={`${cardCls} p-5`} aria-labelledby="account-passkeys-title">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="account-passkeys-title" ref={props.headingRef} tabindex={-1} class="m-0 text-lg font-semibold tracking-tight text-foreground">
          Passkey 管理
        </h2>
        <Button class={btnPrimary} disabled={deleting()} onClick={() => setRegisterOpen(true)}>
          注册新 Passkey
        </Button>
      </div>
      <Show when={props.error}>
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <p class={`m-0 ${metaCls}`} role="status">无法读取 Passkey：{props.error}</p>
          <Button class={btnOutline} disabled={deleting()} onClick={props.onRefresh}>重试</Button>
        </div>
      </Show>
      <Show when={!props.error}>
        <Show when={props.items} fallback={<p class={`m-0 border-t border-border pt-3 ${metaCls}`} role="status">正在读取 Passkey…</p>}>
          {(items) => (
            <Show when={items().length} fallback={<p class={`m-0 border-t border-border pt-3 ${metaCls}`}>还没有注册 Passkey。注册后即可用它登录，无需输入密码。</p>}>
              <ul class="m-0 list-none p-0">
                <For each={items()}>
                  {(item) => (
                    <li class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2.5 border-t border-border py-3 last:pb-0">
                      <span class="grid size-8 place-items-center rounded-lg bg-muted text-foreground" aria-hidden="true">
                        <KeyRound class="size-4" />
                      </span>
                      <div class="grid min-w-0 gap-0.5">
                        <span class="wrap-anywhere text-sm font-medium text-foreground">{displayName(item)}</span>
                        <span class={metaCls}>
                          {item.deviceType === "multiDevice" ? "可跨设备同步" : "仅限注册设备"}
                        </span>
                        <Show when={item.createdAt}>
                          {(value) => <span class={`tabular-nums ${metaCls}`}>注册于 {formatDate(value())}</span>}
                        </Show>
                      </div>
                      <div class="flex flex-wrap justify-end">
                        <Button class={`${rowAction} gap-1.5`} disabled={deleting()} aria-label={`重命名 ${displayName(item)}`} data-animated-icon-trigger="" onClick={() => setPendingRename(item)}>
                          <FilePenLineIcon size={16} class="shrink-0" />
                          <span>重命名</span>
                        </Button>
                        <Button class={`${rowAction} gap-1.5`} disabled={deleting()} aria-label={`删除 ${displayName(item)}`} data-animated-icon-trigger="" onClick={() => setPendingDelete(item)}>
                          <DeleteIcon size={16} class="shrink-0" />
                          <span>删除</span>
                        </Button>
                      </div>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          )}
        </Show>
      </Show>
      <Show when={registerOpen()}>
        <RegisterPasskeyDialog
          onClose={() => setRegisterOpen(false)}
          onRegistered={() => {
            setRegisterOpen(false);
            void props.onRefresh();
          }}
        />
      </Show>
      <Show when={pendingRename()} keyed>
        {(target) => (
          <RenamePasskeyDialog
            item={target}
            onClose={() => setPendingRename(undefined)}
            onRenamed={props.onRefresh}
          />
        )}
      </Show>
      <Show when={pendingDelete()} keyed>
        {(target) => (
          <SecurityConfirm
            title="删除 Passkey？"
            description={`「${displayName(target)}」删除后将无法再用它登录。`}
            action="删除"
            actionIcon={<DeleteIcon size={16} class="shrink-0" />}
            onConfirm={() => void removeTarget(target)}
            onClose={() => setPendingDelete(undefined)}
          />
        )}
      </Show>
    </section>
  );
}

function RenamePasskeyDialog(props: {
  item: PasskeyInfo;
  onClose: () => void;
  onRenamed: () => Promise<void>;
}) {
  const [name, setName] = createSignal(props.item.name ?? "");
  const [saving, setSaving] = createSignal(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (saving() || !name().trim()) return;
    setSaving(true);
    const result = await passkey.rename(props.item.id, name().trim());
    if (result.error) {
      toast.error(result.error.message);
      setSaving(false);
      return;
    }
    toast.success("Passkey 已重命名");
    await props.onRenamed();
    props.onClose();
  }

  return (
    <Dialog defaultOpen onOpenChange={(open, details) => {
      if (open) return;
      if (saving()) details.cancel();
      else props.onClose();
    }}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} initialFocus="#passkey-name">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class={dialogHeadingCls}>
            <DialogTitle class={dialogTitleCls}>重命名 Passkey</DialogTitle>
          </header>
          <div class="px-5 py-5">
            <label class={`${fieldCls} ${labelCls}`}>
              Passkey 名称
              <Input id="passkey-name" class={inputCls} value={name()} onValueChange={setName} required />
            </label>
          </div>
          <footer class={dialogFooterCls}>
            <DialogClose class={btnOutline} disabled={saving()}>取消</DialogClose>
            <Button class={btnPrimary} type="submit" disabled={saving() || !name().trim()}>
              {saving() ? "保存中…" : "保存名称"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RegisterPasskeyDialog(props: { onClose: () => void; onRegistered: () => void }) {
  const [name, setName] = createSignal("");
  const [pending, setPending] = createSignal(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
    const result = await passkey.add(name().trim() || undefined);
    setPending(false);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success("Passkey 已注册");
    props.onRegistered();
  }

  return (
    <Dialog defaultOpen onOpenChange={(next) => !next && props.onClose()}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} aria-labelledby="passkey-register-title">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class={dialogHeadingCls}>
            <DialogTitle id="passkey-register-title" class={dialogTitleCls}>
              注册新 Passkey
            </DialogTitle>
            <DialogClose class={rowAction} aria-label="关闭">
              关闭
            </DialogClose>
          </header>
          <div class="grid gap-4 px-5 py-5">
            <label class={`${fieldCls} ${labelCls}`}>
              名称（可选）
              <Input
                class={inputCls}
                type="text"
                value={name()}
                onValueChange={setName}
                placeholder="例如：MacBook 指纹、YubiKey"
              />
            </label>
            <p class={`m-0 ${metaCls}`}>
              点击「开始注册」后，浏览器会弹出 Passkey 创建窗口。
            </p>
          </div>
          <footer class={dialogFooterCls}>
            <DialogClose class={btnOutline} disabled={pending()}>
              取消
            </DialogClose>
            <Button class={btnPrimary} type="submit" disabled={pending()}>
              {pending() ? "等待浏览器…" : "开始注册"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function displayName(item: PasskeyInfo) {
  return item.name || "未命名 Passkey";
}

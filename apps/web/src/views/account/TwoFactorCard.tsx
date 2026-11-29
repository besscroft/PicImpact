import { Button } from "@ui-sdk/solid/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/solid/dialog";
import { renderSVG } from "uqr";
import { For, Show, createSignal } from "solid-js";

import {
  SettingRow,
  btnOutline,
  btnPrimary,
  dialogBackdropCls,
  dialogContentNarrowCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  errorBanner,
  fieldCls,
  focusRing,
  inputCls,
  labelCls,
  rowAction,
} from "../../admin/shared";
import { twoFactor } from "../../auth-client";

const btnDangerOutline = `inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-50 border border-destructive/40 bg-transparent text-destructive hover:bg-destructive/10 ${focusRing}`;

/* 双因素验证设置行：标题 + 状态徽标 + 开关操作；流程弹窗见下方 */
export function TwoFactorCard(props: {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
}) {
  const [flow, setFlow] = createSignal<"idle" | "enable" | "disable">("idle");
  const [backupCodes, setBackupCodes] = createSignal<string[]>([]);

  function handleEnabled(codes: string[]) {
    setBackupCodes(codes);
    props.onEnabledChange(true);
    setFlow("idle");
  }

  function handleDisabled() {
    props.onEnabledChange(false);
    setFlow("idle");
  }

  return (
    <>
      <div class="border-b border-border py-3.5">
        <SettingRow
          icon={<ShieldIcon />}
          title="双因素验证"
          badge={
            props.enabled ? { label: "已开启", tone: "primary" } : { label: "未开启", tone: "neutral" }
          }
          description="使用验证器 App（如 Google Authenticator、1Password）生成一次性验证码，登录时需要额外输入。"
          action={
            <Button
              class={props.enabled ? btnDangerOutline : btnPrimary}
              type="button"
              onClick={() => setFlow(props.enabled ? "disable" : "enable")}
            >
              {props.enabled ? "关闭双因素验证" : "开启双因素验证"}
            </Button>
          }
        />
      </div>
      <Show when={flow() === "enable"}>
        <EnableFlow onClose={() => setFlow("idle")} onEnabled={handleEnabled} />
      </Show>
      <Show when={flow() === "disable"}>
        <DisableFlow onClose={() => setFlow("idle")} onDisabled={handleDisabled} />
      </Show>
      <Show when={flow() === "idle" && backupCodes().length > 0}>
        <BackupCodesDialog
          codes={backupCodes()}
          onClose={() => setBackupCodes([])}
        />
      </Show>
    </>
  );
}

function ShieldIcon() {
  return (
    <svg
      class="size-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
    </svg>
  );
}

/** 第一步：密码 → totpURI 二维码；第二步：输入 6 位验证码完成绑定 */
function EnableFlow(props: { onClose: () => void; onEnabled: (backupCodes: string[]) => void }) {
  const [step, setStep] = createSignal<"password" | "scan">("password");
  const [password, setPassword] = createSignal("");
  const [totpURI, setTotpURI] = createSignal("");
  const [backupCodes, setBackupCodes] = createSignal<string[]>([]);
  const [code, setCode] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal(false);

  async function start() {
    setPending(true);
    setError(null);
    const result = await twoFactor.enable(password());
    setPending(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setTotpURI(result.data.totpURI);
    setBackupCodes(result.data.backupCodes ?? []);
    setStep("scan");
  }

  async function verify() {
    setPending(true);
    setError(null);
    const result = await twoFactor.verifyTotp(code());
    setPending(false);
    if (result.error) {
      setError("验证码不正确，请重试");
      return;
    }
    props.onEnabled(backupCodes());
  }

  return (
    <Dialog defaultOpen onOpenChange={(next) => !next && props.onClose()}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} aria-labelledby="twofactor-enable-title">
        <header class={dialogHeadingCls}>
          <DialogTitle id="twofactor-enable-title" class={dialogTitleCls}>
            开启双因素验证
          </DialogTitle>
          <DialogClose class={rowAction} aria-label="关闭">
            关闭
          </DialogClose>
        </header>
        <Show
          when={step() === "scan"}
          fallback={
            <form
              class="grid gap-4 px-5 py-5"
              onSubmit={(event) => {
                event.preventDefault();
                void start();
              }}
            >
              <label class={`${fieldCls} ${labelCls}`}>
                当前密码
                <input
                  class={inputCls}
                  type="password"
                  autocomplete="current-password"
                  required
                  value={password()}
                  onInput={(event) => setPassword(event.currentTarget.value)}
                  placeholder="确认身份后生成绑定二维码"
                />
              </label>
              <Show when={error()}>
                <div class={errorBanner} role="alert">
                  {error()}
                </div>
              </Show>
            </form>
          }
        >
          <div class="grid gap-4 px-5 py-5">
            <p class="m-0 text-sm leading-relaxed text-muted-foreground">
              用验证器 App 扫描下方二维码，然后输入 6 位验证码确认绑定。
            </p>
            <div
              class="mx-auto w-[200px] rounded-xl bg-white p-3.5 [&>svg]:h-full [&>svg]:w-full"
              // totpURI 由 better-auth 生成，uqr 输出的 SVG 仅包含二维码形状
              innerHTML={renderSVG(totpURI())}
              aria-label="TOTP 绑定二维码"
            />
            <label class={`${fieldCls} ${labelCls}`}>
              验证码
              <input
                class={`${inputCls} tracking-[0.5em]`}
                inputmode="numeric"
                autocomplete="one-time-code"
                maxlength={6}
                placeholder="000000"
                value={code()}
                onInput={(event) => setCode(event.currentTarget.value.replace(/\D/g, ""))}
              />
            </label>
            <Show when={error()}>
              <div class={errorBanner} role="alert">
                {error()}
              </div>
            </Show>
          </div>
        </Show>
        <footer class={dialogFooterCls}>
          <DialogClose class={btnOutline} disabled={pending()}>
            取消
          </DialogClose>
          <Show
            when={step() === "scan"}
            fallback={
              <Button
                class={btnPrimary}
                type="button"
                disabled={pending() || !password()}
                onClick={() => void start()}
              >
                {pending() ? "生成中…" : "下一步"}
              </Button>
            }
          >
            <Button
              class={btnPrimary}
              type="button"
              disabled={pending() || !/^\d{6}$/.test(code())}
              onClick={() => void verify()}
            >
              {pending() ? "验证中…" : "验证并开启"}
            </Button>
          </Show>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

function DisableFlow(props: { onClose: () => void; onDisabled: () => void }) {
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const result = await twoFactor.disable(password());
    setPending(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    props.onDisabled();
  }

  return (
    <Dialog defaultOpen onOpenChange={(next) => !next && props.onClose()}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} aria-labelledby="twofactor-disable-title">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class={dialogHeadingCls}>
            <DialogTitle id="twofactor-disable-title" class={dialogTitleCls}>
              关闭双因素验证
            </DialogTitle>
            <DialogClose class={rowAction} aria-label="关闭">
              关闭
            </DialogClose>
          </header>
          <div class="grid gap-4 px-5 py-5">
            <label class={`${fieldCls} ${labelCls}`}>
              当前密码
              <input
                class={inputCls}
                type="password"
                autocomplete="current-password"
                required
                value={password()}
                onInput={(event) => setPassword(event.currentTarget.value)}
              />
            </label>
            <Show when={error()}>
              <div class={errorBanner} role="alert">
                {error()}
              </div>
            </Show>
          </div>
          <footer class={dialogFooterCls}>
            <DialogClose class={btnOutline} disabled={pending()}>
              取消
            </DialogClose>
            <Button class={btnPrimary} type="submit" disabled={pending() || !password()}>
              {pending() ? "处理中…" : "确认关闭"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BackupCodesDialog(props: { codes: string[]; onClose: () => void }) {
  return (
    <Dialog defaultOpen onOpenChange={(next) => !next && props.onClose()}>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} aria-labelledby="twofactor-backup-title">
        <header class={dialogHeadingCls}>
          <DialogTitle id="twofactor-backup-title" class={dialogTitleCls}>
            双因素验证已开启
          </DialogTitle>
          <DialogClose class={rowAction} aria-label="关闭">
            关闭
          </DialogClose>
        </header>
        <div class="grid gap-3.5 px-5 py-5">
          <p class="m-0 text-sm leading-relaxed text-muted-foreground">
            请把备份码保存在安全的地方。验证器不可用时，可用备份码作为第二因素登录，每个备份码只能使用一次。
          </p>
          <div class="grid grid-cols-2 gap-2 rounded-lg bg-muted px-4 py-3.5 font-mono text-sm text-foreground max-[560px]:grid-cols-1">
            <For each={props.codes}>{(code) => <span>{code}</span>}</For>
          </div>
        </div>
        <footer class={dialogFooterCls}>
          <DialogClose class={btnPrimary}>我已保存备份码</DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

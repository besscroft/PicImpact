import { KeyRound, Lock, Monitor } from "@lucide/solid";
import { Button } from "@ui-sdk/solid/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/solid/dialog";
import { Input } from "@ui-sdk/solid/input";
import { toast } from "../notifications";
import { Show, createEffect, createMemo, createSignal } from "solid-js";

import {
  SaveButton,
  SettingRow,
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
} from "../admin/shared";
import {
  type AuthUser,
  type PasskeyInfo,
  changePassword,
  getSession,
  passkey,
  updateUser,
} from "../auth-client";
import { PasskeyCard } from "./account/PasskeyCard";
import { SessionsCard } from "./account/SessionsCard";
import { TwoFactorCard } from "./account/TwoFactorCard";

type SecurityPanel = "passkeys" | "sessions";

export function AccountView(props: {
  user: AuthUser | null;
  onUserNameChange: (name: string) => void;
}) {
  const [profile, setProfile] = createSignal<AuthUser | null>(props.user);
  const [name, setName] = createSignal(props.user?.name ?? "");
  const [twoFactorEnabled, setTwoFactorEnabled] = createSignal(
    Boolean(props.user?.twoFactorEnabled),
  );
  const [panel, setPanel] = createSignal<SecurityPanel>();
  const [passkeys, setPasskeys] = createSignal<PasskeyInfo[]>();
  const [passkeysError, setPasskeysError] = createSignal<string>();
  const [sessionVersion, setSessionVersion] = createSignal(0);
  let panelHeading: HTMLHeadingElement | undefined;
  const passkeyStatus = createMemo(() => {
    if (passkeysError()) return "读取失败";
    const count = passkeys()?.length;
    if (count === undefined) return "读取中…";
    return count ? `已注册 ${count} 个` : "未注册";
  });

  async function loadPasskeys() {
    setPasskeysError(undefined);
    const result = await passkey.list();
    if (result.error) setPasskeysError(result.error.message);
    else setPasskeys(result.data);
  }

  createEffect(() => true, () => void loadPasskeys());

  function openPanel(next: SecurityPanel) {
    setPanel(next);
    queueMicrotask(() => panelHeading?.focus());
  }

  async function reloadProfile() {
    const result = await getSession();
    if (result.error || !result.data.user) return;
    setProfile(result.data.user);
    setName(result.data.user.name);
    setTwoFactorEnabled(Boolean(result.data.user.twoFactorEnabled));
  }

  return (
    <section class="@container">
      <div class="grid items-start gap-5 @min-[860px]:grid-cols-[minmax(0,3fr)_minmax(320px,2fr)]">
        <div class="grid min-w-0 gap-5">
          <ProfileCard
            profile={profile()}
            name={name()}
            onNameChange={setName}
            onSaved={(savedName) => {
              props.onUserNameChange(savedName);
              void reloadProfile();
            }}
          />
          <section class={`${cardCls} p-5`}>
            <div class="mb-3 flex items-baseline justify-between gap-3">
              <h2 class="m-0 shrink-0 text-lg font-semibold tracking-tight text-foreground">安全</h2>
              <p class={`m-0 text-right ${metaCls}`}>管理登录方式和已登录的设备。</p>
            </div>
            <div class="grid">
              <PasswordRow onChanged={() => setSessionVersion((version) => version + 1)} />
              <TwoFactorCard enabled={twoFactorEnabled()} onEnabledChange={setTwoFactorEnabled} />
              <div class="border-b border-border py-3.5">
                <SettingRow
                  icon={<KeyRound class="size-4" aria-hidden="true" />}
                  title="Passkey"
                  badge={{ label: passkeyStatus() }}
                  action={
                    <Button
                      class={panel() === "passkeys" ? btnPrimary : btnOutline}
                      aria-expanded={panel() === "passkeys" ? "true" : "false"}
                      aria-controls="account-passkeys"
                      onClick={() => openPanel("passkeys")}
                    >
                      管理 Passkey
                    </Button>
                  }
                />
              </div>
              <div class="pt-3.5">
                <SettingRow
                  icon={<Monitor class="size-4" aria-hidden="true" />}
                  title="登录会话"
                  action={
                    <Button
                      class={panel() === "sessions" ? btnPrimary : btnOutline}
                      aria-expanded={panel() === "sessions" ? "true" : "false"}
                      aria-controls="account-sessions"
                      onClick={() => openPanel("sessions")}
                    >
                      管理会话
                    </Button>
                  }
                />
              </div>
            </div>
          </section>
        </div>
        <div class="min-w-0" hidden={panel() === undefined}>
          <div id="account-passkeys" hidden={panel() !== "passkeys"}>
            <Show when={panel() === "passkeys"}>
              <PasskeyCard
                items={passkeys()}
                error={passkeysError()}
                onRefresh={loadPasskeys}
                headingRef={(element) => (panelHeading = element)}
              />
            </Show>
          </div>
          <div id="account-sessions" hidden={panel() !== "sessions"}>
            <Show when={panel() === "sessions"}>
              <SessionsCard
                version={sessionVersion()}
                headingRef={(element) => (panelHeading = element)}
              />
            </Show>
          </div>
        </div>
      </div>
    </section>
  );
}

function ProfileCard(props: {
  profile: AuthUser | null;
  name: string;
  onNameChange: (name: string) => void;
  onSaved: (name: string) => void;
}) {
  const [saving, setSaving] = createSignal(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const nextName = props.name.trim();
    if (!nextName) {
      toast.error("显示名称不能为空");
      return;
    }
    setSaving(true);
    const result = await updateUser({ name: nextName });
    setSaving(false);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success("显示名称已保存");
    props.onSaved(nextName);
  }

  const displayName = () => props.profile?.name || props.profile?.username || "未命名用户";
  const initial = () => displayName().trim().charAt(0).toUpperCase() || "?";

  return (
    <section class={`${cardCls} p-5`}>
      <div class="flex items-center gap-3.5">
        <span
          class="grid size-12 flex-none place-items-center rounded-full bg-muted text-lg font-semibold text-foreground"
          aria-hidden="true"
        >
          {initial()}
        </span>
        <span class="min-w-0 truncate text-base font-semibold tracking-tight text-foreground">
          {displayName()}
        </span>
        <SaveButton class="ml-auto self-start" form="account-profile-form" pending={saving()} />
      </div>
      <form
        id="account-profile-form"
        class="mt-4 border-t border-border pt-4 min-[560px]:max-w-[620px]"
        onSubmit={submit}
      >
        <div class="grid gap-3.5 min-[560px]:grid-cols-2">
          <label class={`${fieldCls} ${labelCls}`}>
            用户名
            <Input class={inputCls} type="text" value={props.profile?.username ?? ""} disabled />
          </label>
          <label class={`${fieldCls} ${labelCls}`}>
            显示名称
            <Input
              class={inputCls}
              type="text"
              value={props.name}
              onValueChange={props.onNameChange}
              placeholder="用于侧栏与界面展示"
            />
          </label>
        </div>
      </form>
    </section>
  );
}

function PasswordRow(props: { onChanged: () => void }) {
  const [open, setOpen] = createSignal(false);
  const [currentPassword, setCurrentPassword] = createSignal("");
  const [newPassword, setNewPassword] = createSignal("");
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [saving, setSaving] = createSignal(false);

  function close() {
    setOpen(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (saving()) return;
    if (newPassword().length < 8) {
      toast.error("新密码不能少于 8 位");
      return;
    }
    if (newPassword() !== confirmPassword()) {
      toast.error("两次输入的新密码不一致");
      return;
    }
    setSaving(true);
    const result = await changePassword({
      currentPassword: currentPassword(),
      newPassword: newPassword(),
    });
    setSaving(false);
    if (result.error) {
      toast.error(result.error.message || "修改失败");
      return;
    }
    close();
    props.onChanged();
    toast.success("密码已修改，其他设备的登录会话已撤销");
  }

  return (
    <Dialog
      open={open()}
      dismissible={!saving()}
      onOpenChange={(next) => {
        if (next) setOpen(true);
        else close();
      }}
    >
      <div class="border-b border-border pb-3.5">
        <SettingRow
          icon={<Lock class="size-4" aria-hidden="true" />}
          title="密码"
          action={<DialogTrigger class={btnOutline}>修改密码</DialogTrigger>}
        />
      </div>
      <DialogBackdrop class={dialogBackdropCls} />
      <DialogContent class={dialogContentNarrowCls} initialFocus="#account-current-password">
        <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <header class={dialogHeadingCls}>
            <DialogTitle class={dialogTitleCls}>修改密码</DialogTitle>
          </header>
          <div class="grid min-h-0 gap-3.5 overflow-y-auto px-5 py-5">
            <DialogDescription class={`m-0 ${metaCls}`}>
              修改后，其他设备需要重新登录，当前浏览器不会退出。
            </DialogDescription>
            <label class={`${fieldCls} ${labelCls}`}>
              当前密码
              <Input
                id="account-current-password"
                class={inputCls}
                type="password"
                autocomplete="current-password"
                required
                value={currentPassword()}
                onValueChange={setCurrentPassword}
              />
            </label>
            <label class={`${fieldCls} ${labelCls}`}>
              新密码
              <Input
                class={inputCls}
                type="password"
                autocomplete="new-password"
                required
                minlength={8}
                value={newPassword()}
              onValueChange={setNewPassword}
                placeholder="至少 8 个字符"
              />
            </label>
            <label class={`${fieldCls} ${labelCls}`}>
              确认新密码
              <Input
                class={inputCls}
                type="password"
                autocomplete="new-password"
                required
                value={confirmPassword()}
              onValueChange={setConfirmPassword}
              />
            </label>
          </div>
          <footer class={dialogFooterCls}>
            <DialogClose class={btnOutline} disabled={saving()}>取消</DialogClose>
            <Button class={btnPrimary} type="submit" disabled={saving()}>
              {saving() ? "提交中…" : "保存新密码"}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

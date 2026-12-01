import { Button } from "@ui-sdk/solid/button";
import { Input } from "@ui-sdk/solid/input";
import { toast } from "@ui-sdk/solid/toast";
import { For, Show, createEffect, createSignal } from "solid-js";

import {
  SettingRow,
  badgeSecondary,
  btnOutline,
  btnPrimary,
  cardCls,
  fieldCls,
  inputCls,
  labelCls,
  metaCls,
  rowAction,
} from "../admin/shared";
import {
  type AuthSessionInfo,
  type AuthUser,
  changePassword,
  getSession,
  sessions,
  updateUser,
} from "../auth-client";
import { PasskeyCard } from "./account/PasskeyCard";
import { TwoFactorCard } from "./account/TwoFactorCard";

/** 账户设置：身份与基本信息、安全（密码/双因素/Passkey）、登录会话。 */
export function AccountView(props: {
  user: AuthUser | null;
  onUserNameChange: (name: string) => void;
}) {
  const [profile, setProfile] = createSignal<AuthUser | null>(props.user);
  const [name, setName] = createSignal(props.user?.name ?? "");
  const [twoFactorEnabled, setTwoFactorEnabled] = createSignal(
    Boolean(props.user?.twoFactorEnabled),
  );

  async function reloadProfile() {
    const result = await getSession();
    if (result.error) return;
    setProfile(result.data.user);
    setName(result.data.user.name);
    setTwoFactorEnabled(Boolean(result.data.user.twoFactorEnabled));
  }

  return (
    <section class="grid max-w-[900px] gap-5">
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
        <div class="mb-3 grid gap-1">
          <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">安全</h2>
          <p class={`m-0 ${metaCls}`}>管理登录密码、双因素验证与 Passkey。</p>
        </div>
        <div class="grid">
          <PasswordRow />
          <TwoFactorCard enabled={twoFactorEnabled()} onEnabledChange={setTwoFactorEnabled} />
          <PasskeyCard />
        </div>
      </section>
      <SessionsCard />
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
  const identityMeta = () => {
    const parts: string[] = [];
    if (props.profile?.username) parts.push(`@${props.profile.username}`);
    if (props.profile?.email) parts.push(props.profile.email);
    return parts.join(" · ");
  };

  return (
    <section class={`${cardCls} p-5`}>
      <div class="flex items-center gap-3.5">
        <span
          class="grid size-12 flex-none place-items-center rounded-full bg-muted text-lg font-semibold text-foreground"
          aria-hidden="true"
        >
          {initial()}
        </span>
        <span class="grid min-w-0 gap-0.5">
          <span class="truncate text-base font-semibold tracking-tight text-foreground">
            {displayName()}
          </span>
          <span class={`truncate ${metaCls}`}>{identityMeta()}</span>
        </span>
      </div>
      <form
        class="mt-4 grid gap-3.5 border-t border-border pt-4 min-[560px]:max-w-[620px]"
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
        <div>
          <Button class={btnPrimary} type="submit" disabled={saving()}>
            {saving() ? "保存中…" : "保存"}
          </Button>
        </div>
      </form>
    </section>
  );
}

/* 密码设置行：默认收起，点「修改密码」内联展开表单 */
function PasswordRow() {
  const [open, setOpen] = createSignal(false);
  const [currentPassword, setCurrentPassword] = createSignal("");
  const [newPassword, setNewPassword] = createSignal("");
  const [confirmPassword, setConfirmPassword] = createSignal("");
  const [saving, setSaving] = createSignal(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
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
    // revokeOtherSessions: true 后当前会话已换成新 token
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    toast.success("密码已修改，其他设备的登录会话已撤销");
  }

  return (
    <div class="grid gap-3.5 border-b border-border pb-3.5">
      <SettingRow
        icon={<LockIcon />}
        title="密码"
        description="用于登录账号，修改后会自动撤销其他设备的登录会话。"
        action={
          <Button
            class={btnOutline}
            type="button"
            onClick={() => setOpen(!open())}
          >
            {open() ? "收起" : "修改密码"}
          </Button>
        }
      />
      <Show when={open()}>
        <form class="grid gap-3.5 rounded-lg border border-input bg-muted/30 p-4" onSubmit={submit}>
          <label class={`${fieldCls} ${labelCls}`}>
            当前密码
            <Input
              class={inputCls}
              type="password"
              autocomplete="current-password"
              required
              value={currentPassword()}
              onValueChange={setCurrentPassword}
            />
          </label>
          <div class="grid gap-3.5 min-[560px]:grid-cols-2">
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
          <div class="flex gap-2.5">
            <Button
              class={btnOutline}
              type="button"
              disabled={saving()}
              onClick={() => setOpen(false)}
            >
              取消
            </Button>
            <Button class={btnPrimary} type="submit" disabled={saving()}>
              {saving() ? "提交中…" : "保存新密码"}
            </Button>
          </div>
        </form>
      </Show>
    </div>
  );
}

function SessionsCard() {
  const [items, setItems] = createSignal<AuthSessionInfo[]>([]);
  const [loaded, setLoaded] = createSignal(false);

  async function refresh() {
    const result = await sessions.list();
    setLoaded(true);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    setItems(result.data ?? []);
  }

  async function revoke(id: string) {
    const result = await sessions.revoke(id);
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success("登录会话已撤销");
    await refresh();
  }

  async function revokeOthers() {
    const result = await sessions.revokeOthers();
    if (result.error) {
      toast.error(result.error.message);
      return;
    }
    toast.success("其他登录会话已撤销");
    await refresh();
  }

  createEffect(
    () => true,
    () => void refresh(),
  );

  return (
    <section class={`${cardCls} p-5`}>
      <div class="mb-3 grid gap-1">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">登录会话</h2>
          <Button class={btnOutline} type="button" onClick={() => void revokeOthers()}>
            撤销其他会话
          </Button>
        </div>
        <p class={`m-0 ${metaCls}`}>当前浏览器会话用「本会话」标记。</p>
      </div>
      <Show
        when={loaded() && items().length === 0}
        fallback={
          <Show when={items().length > 0}>
            <div class="grid">
              <For each={items()}>
                {(item) => (
                  <div class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b border-border py-3 last:border-b-0 max-[560px]:gap-2.5">
                    <DeviceIcon userAgent={item.userAgent} />
                    <div class="grid min-w-0 gap-0.5">
                      <span class="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                        <span class="truncate">{describeDevice(item.userAgent)}</span>
                        {isCurrentSession(item, items()) ? (
                          <span class={badgeSecondary}>本会话</span>
                        ) : null}
                      </span>
                      <span class={`truncate ${metaCls}`}>
                        {item.ipAddress || "IP 未知"}
                        {item.createdAt ? ` · 登录于 ${formatDate(item.createdAt)}` : ""}
                        {` · 过期于 ${formatDate(item.expiresAt)}`}
                      </span>
                    </div>
                    <Show when={!isCurrentSession(item, items())}>
                      <Button class={rowAction} type="button" onClick={() => void revoke(item.id)}>
                        撤销
                      </Button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        }
      >
        <div class="rounded-xl border border-dashed border-input px-5 py-8 text-center">
          <p class="m-0 text-sm text-muted-foreground">没有可显示的会话。</p>
        </div>
      </Show>
    </section>
  );
}

function DeviceIcon(props: { userAgent?: string | null }) {
  const mobile = /iPhone|iPad|iOS|Android/i.test(props.userAgent ?? "");
  return (
    <span
      class="grid size-8 flex-none place-items-center rounded-lg bg-muted text-foreground"
      aria-hidden="true"
    >
      <svg
        class="size-4"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <Show
          when={mobile}
          fallback={
            <>
              <rect width="20" height="14" x="2" y="3" rx="2" />
              <path d="M8 21h8" />
              <path d="M12 17v4" />
            </>
          }
        >
          <rect width="14" height="20" x="5" y="2" rx="2" />
          <path d="M12 18h.01" />
        </Show>
      </svg>
    </span>
  );
}

function LockIcon() {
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
      <rect width="18" height="11" x="3" y="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function isCurrentSession(item: AuthSessionInfo, items: AuthSessionInfo[]) {
  // better-auth list-sessions 把当前会话放在第一位，且未提供 isCurrent 标记；
  // 这里用浏览器下无法精确判断的现实约定：第一项即当前会话。
  return items[0]?.id === item.id;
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

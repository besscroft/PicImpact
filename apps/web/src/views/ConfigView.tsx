import { Button } from "@ui-sdk/solid/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/solid/dialog";
import { For, Show, createEffect, createSignal } from "solid-js";

import {
  STORAGE_PROVIDERS,
  type StorageProvider,
} from "../storage-provider";
import { getJson } from "../api";
import { applySiteConfig } from "../site";
import {
  LoadingState,
  btnOutline,
  btnPrimary,
  cardCls,
  dialogBackdropCls,
  dialogBodyCls,
  dialogContentCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  errorBanner,
  fieldCls,
  focusRing,
  inputCls,
  labelCls,
  metaCls,
  rowAction,
  SwitchRow,
} from "../admin/shared";
import type { Config } from "../types";

/* 各存储驱动的必填字段全集：全部填写 = 已配置，部分填写 = 未完成 */
type ProviderStatus = "ready" | "partial" | "empty";

export function StorageConfigView(props: {
  configs: Config[];
  onSaveStorage: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [provider, setProvider] = createSignal<StorageProvider>("s3");
  const activeFields = () => (provider() === "s3" ? S3_STORAGE_FIELDS : R2_STORAGE_FIELDS);
  const activeTitle = () => (provider() === "s3" ? "S3 存储配置" : "R2 存储配置");

  return (
    <section class="grid max-w-[900px] gap-5">
      <div class="grid grid-cols-1 gap-2.5 min-[560px]:grid-cols-2" aria-label="存储类型">
        <For each={STORAGE_PROVIDERS}>
          {(item) => (
            <ProviderCard
              name={item.label}
              description={PROVIDER_META[item.value].description}
              status={providerStatus(props.configs, item.value)}
              active={provider() === item.value}
              onSelect={() => setProvider(item.value)}
            />
          )}
        </For>
      </div>
      <StorageConfigPanel
        title={activeTitle()}
        fields={activeFields()}
        configs={props.configs}
        onSave={props.onSaveStorage}
      />
    </section>
  );
}

const PROVIDER_META: Record<StorageProvider, { description: string }> = {
  s3: { description: "阿里 OSS、AWS S3 及各类兼容 S3 协议的对象存储" },
  r2: { description: "Cloudflare R2 存储，经 S3 兼容端点接入" },
};

const STATUS_META: Record<ProviderStatus, { label: string; dotCls: string }> = {
  ready: { label: "已配置", dotCls: "bg-primary" },
  partial: { label: "未完成", dotCls: "bg-foreground/30" },
  empty: { label: "未配置", dotCls: "bg-border" },
};

function providerStatus(configs: Config[], provider: StorageProvider): ProviderStatus {
  const fields = provider === "s3" ? S3_STORAGE_FIELDS : R2_STORAGE_FIELDS;
  const required = fields.filter((field) => field.required);
  const missing = required.filter((field) => !storageValue(configs, field.key));
  if (missing.length === 0) return "ready";
  return missing.length === required.length ? "empty" : "partial";
}

function storageValue(configs: Config[], key: string) {
  return configs.find((config) => config.config_key === key)?.config_value ?? "";
}

/* 存储驱动选择卡片：状态点 + 描述，选中态以实色描边区分 */
function ProviderCard(props: {
  name: string;
  description: string;
  status: ProviderStatus;
  active: boolean;
  onSelect: () => void;
}) {
  const status = () => STATUS_META[props.status];
  return (
    <button
      type="button"
      aria-pressed={props.active ? "true" : "false"}
      onClick={props.onSelect}
      class={`grid cursor-pointer gap-1.5 rounded-xl p-4 text-left ring-1 transition-colors ${focusRing} ${
        props.active
          ? "bg-muted/40 ring-foreground"
          : "bg-card ring-foreground/10 hover:ring-foreground/30"
      }`}
    >
      <span class="flex min-w-0 items-center justify-between gap-2">
        <span class="truncate text-sm font-semibold text-foreground">{props.name}</span>
        <span class="inline-flex flex-none items-center gap-1.5 text-[0.7rem] text-muted-foreground">
          <span class={`size-1.5 rounded-full ${status().dotCls}`} aria-hidden="true" />
          {status().label}
        </span>
      </span>
      <span class="text-xs leading-relaxed text-muted-foreground">{props.description}</span>
    </button>
  );
}

export function ConfigView() {
  return (
    <section class="grid max-w-[900px] gap-5">
      <SiteConfigPanel />
      <BackupPanel />
    </section>
  );
}

type SiteConfigDraft = {
  title: string;
  faviconUrl: string;
  author: string;
  umamiHost: string;
  umamiAnalytics: string;
};

/* 站点配置字段按「基本 / 统计」分组展示；wide = 在两列网格里独占整行 */
const SITE_CONFIG_GROUPS: Array<{
  label: string;
  fields: Array<{
    key: keyof SiteConfigDraft;
    label: string;
    hint: string;
    placeholder: string;
    wide?: boolean;
  }>;
}> = [
  {
    label: "基本",
    fields: [
      { key: "title", label: "网站标题", hint: "浏览器标签页与公开端展示的标题", placeholder: "PicImpact" },
      { key: "author", label: "网站归属者", hint: "展示在页面元信息中，可选", placeholder: "" },
      { key: "faviconUrl", label: "Favicon 地址", hint: "图片 URL，留空使用内置图标", placeholder: "https://example.com/favicon.ico", wide: true },
    ],
  },
  {
    label: "统计",
    fields: [
      { key: "umamiHost", label: "Umami 脚本地址", hint: "script.js 的完整 URL，留空不启用统计", placeholder: "https://cloud.umami.is/script.js", wide: true },
      { key: "umamiAnalytics", label: "Umami Website ID", hint: "Umami 站点 ID，与脚本地址配合使用", placeholder: "" },
    ],
  },
];

function SiteConfigPanel() {
  const [draft, setDraft] = createSignal<SiteConfigDraft>({
    title: "",
    faviconUrl: "",
    author: "",
    umamiHost: "",
    umamiAnalytics: "",
  });
  const [loading, setLoading] = createSignal(true);
  const [pending, setPending] = createSignal(false);
  const [message, setMessage] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  createEffect(
    () => true,
    () => {
      void (async () => {
        try {
          const response = await getJson<{ data: SiteConfigDraft }>("/api/site");
          setDraft(response.data);
        } catch {
          setError("站点配置加载失败");
        } finally {
          setLoading(false);
        }
      })();
    },
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/site", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft()),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: SiteConfigDraft;
        message?: string;
      } | null;
      if (!response.ok) {
        setError(body?.message ?? "站点配置保存失败");
        return;
      }
      if (body?.data) {
        setDraft(body.data);
        // 立即让当前页面生效：标题 / favicon / Umami
        applySiteConfig(body.data);
      }
      setMessage("站点配置已保存");
    } catch {
      setError("站点配置保存失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <section class={`${cardCls} p-5`}>
      <div class="mb-3 grid gap-1">
        <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">站点信息</h2>
        <p class={`m-0 ${metaCls}`}>
          网站标题与 favicon 会应用到公开端和管理端，Umami 配置完成后自动注入统计脚本。
        </p>
      </div>
      <Show when={!loading()} fallback={<LoadingState />}>
        <form class="grid gap-4" onSubmit={submit}>
          <For each={SITE_CONFIG_GROUPS}>
            {(group) => (
              <div class="grid gap-2.5">
                <span class="text-xs font-medium text-muted-foreground">{group.label}</span>
                <div class="grid gap-3.5 min-[560px]:grid-cols-2">
                  <For each={group.fields}>
                    {(field) => (
                      <label
                        class={`${fieldCls} ${labelCls} ${
                          field.wide ? "min-[560px]:col-span-2" : ""
                        }`}
                      >
                        {field.label}
                        <input
                          class={inputCls}
                          type={field.key === "faviconUrl" || field.key === "umamiHost" ? "url" : "text"}
                          value={draft()[field.key]}
                          placeholder={field.placeholder}
                          onInput={(event) =>
                            setDraft({ ...draft(), [field.key]: event.currentTarget.value })
                          }
                        />
                        <span class={metaCls}>{field.hint}</span>
                      </label>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
          <Show when={message()}>
            <span class="text-sm text-foreground" role="status">
              {message()}
            </span>
          </Show>
          <Show when={error()}>
            <div class={errorBanner} role="alert">
              {error()}
            </div>
          </Show>
          <div>
            <Button class={btnPrimary} type="submit" disabled={pending()}>
              {pending() ? "保存中…" : "保存"}
            </Button>
          </div>
        </form>
      </Show>
    </section>
  );
}

type ImportPreview = {
  counts: Record<string, number>;
  warnings: string[];
  issues: { path: string; message: string }[];
};

function BackupPanel() {
  const [importPreview, setImportPreview] = createSignal<ImportPreview | null>(null);
  const [importPayload, setImportPayload] = createSignal<unknown>(null);
  const [fileName, setFileName] = createSignal<string | null>(null);
  const [message, setMessage] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  async function previewBackup(file: File) {
    setError(null);
    setMessage(null);
    setFileName(file.name);
    const payload = JSON.parse(await file.text()) as unknown;
    const response = await fetch("/api/backup/import/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await response.json()) as {
      data?: ImportPreview;
      details?: ImportPreview;
    };
    if (!response.ok) {
      const preview = body.details;
      if (preview) setImportPreview(preview);
      setError("备份校验未通过");
      return;
    }
    setImportPayload(payload);
    setImportPreview(body.data ?? null);
    setMessage("备份已解析，可确认导入");
  }

  async function importBackup() {
    const payload = importPayload();
    if (!payload) return;
    setError(null);
    const response = await fetch("/api/backup/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      setError("备份导入失败");
      return;
    }
    setImportPayload(null);
    setImportPreview(null);
    setFileName(null);
    setMessage("备份已导入");
  }

  return (
    <section class={`${cardCls} grid grid-cols-[1fr_auto] gap-5 p-5 max-[760px]:grid-cols-1`}>
      <div>
        <div class={`mb-1.5 ${metaCls}`}>V3 BACKUP BRIDGE</div>
        <h2 class="m-0 mb-1.5 text-lg font-semibold tracking-tight text-foreground">迁移旧数据</h2>
        <p class="m-0 text-sm leading-relaxed text-muted-foreground">
          支持 `picimpact-backup` v1，导入前先预览数量与校验告警。
        </p>
      </div>
      <div class="grid gap-1.5 justify-items-end max-[760px]:justify-items-start">
        <div class="flex items-end gap-2.5 max-[760px]:items-center">
          <label
            class={`inline-flex min-h-8 cursor-pointer items-center rounded-lg border border-border bg-background px-3.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted ${focusRing}`}
          >
            选择 JSON
            <input
              type="file"
              class="sr-only"
              accept="application/json,.json"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void previewBackup(file);
              }}
            />
          </label>
          <Button class={btnOutline} disabled={!importPayload()} onClick={() => importBackup()}>
            确认导入
          </Button>
        </div>
        <Show when={fileName()}>
          <span class={`max-w-full truncate ${metaCls}`}>{fileName()}</span>
        </Show>
      </div>
      <Show when={message()}>
        <span class="col-span-2 max-[760px]:col-span-1 text-sm text-foreground" role="status">
          {message()}
        </span>
      </Show>
      <Show when={error()}>
        <div class={`${errorBanner} col-span-2 max-[760px]:col-span-1`} role="alert">
          {error()}
        </div>
      </Show>
      <Show when={importPreview()}>
        {(preview) => (
          <div class="col-span-2 max-[760px]:col-span-1 grid grid-cols-4 gap-2.5 border-t border-border pt-4 max-[760px]:grid-cols-2">
            <PreviewMetric label="Photos" value={preview().counts.images ?? 0} />
            <PreviewMetric label="Albums" value={preview().counts.albums ?? 0} />
            <PreviewMetric label="Config" value={preview().counts.configs ?? 0} />
            <PreviewMetric
              label="Relations"
              value={preview().counts.imageAlbumRelations ?? 0}
            />
          </div>
        )}
      </Show>
    </section>
  );
}

function PreviewMetric(props: { label: string; value: number }) {
  return (
    <div class="grid gap-1">
      <span class={metaCls}>{props.label}</span>
      <strong class="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
        {props.value}
      </strong>
    </div>
  );
}

type StorageField = {
  key: string;
  label: string;
  hint: string;
  placeholder?: string;
  secret?: boolean;
  toggle?: boolean;
  required?: boolean;
};

/* S3 字段与顺序对齐 v3；键名也与 v3 一致，备份导入后无需重填即可生效 */
const S3_STORAGE_FIELDS: StorageField[] = [
  { key: "accesskey_id", label: "Access Key ID", hint: "阿里 OSS / AWS S3 的 AccessKey_ID", required: true },
  {
    key: "accesskey_secret",
    label: "Access Key Secret",
    hint: "阿里 OSS / AWS S3 的 AccessKey_Secret",
    secret: true,
    required: true,
  },
  { key: "region", label: "Region", hint: "地域，如 oss-cn-hongkong", placeholder: "oss-cn-hongkong" },
  {
    key: "endpoint",
    label: "Endpoint",
    hint: "地域节点，如 oss-cn-hongkong.aliyuncs.com，AWS S3 可留空",
    placeholder: "oss-cn-hongkong.aliyuncs.com",
  },
  { key: "bucket", label: "Bucket", hint: "存储桶名称，如 picimpact", placeholder: "picimpact", required: true },
  {
    key: "storage_folder",
    label: "存储文件夹",
    hint: "如 picimpact 或 picimpact/images，填 / 或留空为根路径",
    placeholder: "picimpact",
  },
  {
    key: "force_path_style",
    label: "路径式寻址",
    hint: "开启后以 endpoint/bucket 路径式访问桶，关闭为 bucket.endpoint 虚拟主机式",
    toggle: true,
  },
  {
    key: "s3_cdn",
    label: "CDN 模式",
    hint: "开启后图片地址返回 CDN 域名，需配合 CDN 地址使用",
    toggle: true,
  },
  { key: "s3_cdn_url", label: "CDN 地址", hint: "CDN / 自定义加速域名，如 https://cdn.example.com", placeholder: "https://cdn.example.com" },
  { key: "s3_direct_download", label: "直链下载", hint: "开启后下载原图走对象存储预签名直链，关闭则由服务端代理", toggle: true },
];

const R2_STORAGE_FIELDS: StorageField[] = [
  { key: "storage.r2.account_id", label: "Account ID", hint: "Cloudflare 账户 ID", required: true },
  { key: "storage.r2.access_key_id", label: "Access Key ID", hint: "R2 API 访问密钥 ID", required: true },
  {
    key: "storage.r2.secret_access_key",
    label: "Secret Access Key",
    hint: "R2 API 访问密钥 Secret",
    secret: true,
    required: true,
  },
  { key: "storage.r2.bucket", label: "Bucket", hint: "R2 存储桶名称", placeholder: "picimpact", required: true },
  {
    key: "storage.r2.storage_folder",
    label: "存储文件夹",
    hint: "如 picimpact 或 picimpact/images，/ 或空为根路径",
    placeholder: "picimpact",
  },
  { key: "storage.r2.public_url", label: "Public URL", hint: "R2 公共访问域名，可选", placeholder: "https://img.example.com" },
  { key: "storage.r2.direct_download", label: "直链下载", hint: "开启后下载原图走 R2 预签名直链，关闭则由服务端代理", toggle: true },
];

function StorageConfigPanel(props: {
  title: string;
  fields: StorageField[];
  configs: Config[];
  onSave: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [open, setOpen] = createSignal(false);
  const [draft, setDraft] = createSignal<Record<string, string>>({});
  const [pending, setPending] = createSignal(false);

  const configValue = (key: string) => storageValue(props.configs, key);
  const configuredCount = () => props.fields.filter((field) => configValue(field.key)).length;

  /* 未填写的字段在概览里显示为「未设置」，开关显示当前语义值 */
  const displayValue = (field: StorageField) => {
    const value = configValue(field.key);
    if (field.toggle) return value === "true" ? "开启" : "关闭";
    if (!value) return null;
    if (field.secret) {
      return value.length > 4 ? `${"•".repeat(10)}${value.slice(-4)}` : "••••••";
    }
    return value;
  };

  function openDialog() {
    setDraft(Object.fromEntries(props.fields.map((field) => [field.key, configValue(field.key)])));
    setOpen(true);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
    try {
      const saved = await props.onSave(draft());
      if (saved) setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <div class={cardCls}>
        <header class="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4.5 py-3.5">
          <div class="grid gap-0.5">
            <h2 class="m-0 text-sm font-semibold tracking-tight text-foreground">{props.title}</h2>
            <p class={`m-0 ${metaCls}`}>
              已填写 {configuredCount()} / {props.fields.length} 项
            </p>
          </div>
          <Button class={btnOutline} type="button" onClick={openDialog}>
            编辑
          </Button>
        </header>
        <Show
          when={configuredCount() > 0}
          fallback={
            <div class="grid place-items-center gap-1.5 px-4.5 py-12 text-center">
              <span class="text-sm font-medium text-foreground">尚未配置</span>
              <span class={metaCls}>点击右上角「编辑」，填写连接信息后即可上传图片。</span>
            </div>
          }
        >
          <div class="grid">
            <For each={props.fields}>
              {(field) => {
                const value = displayValue(field);
                return (
                  <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-6 gap-y-1 border-b border-border px-4.5 py-3 last:border-b-0 max-[760px]:grid-cols-1">
                    <div class="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                      <span class="text-sm font-medium text-foreground">{field.label}</span>
                      <code class="text-[0.7rem] leading-none text-muted-foreground/80">
                        {field.key}
                      </code>
                    </div>
                    <Show
                      when={value !== null}
                      fallback={<span class={`text-right text-sm text-muted-foreground/70 max-[760px]:text-left`}>未设置</span>}
                    >
                      <span class="min-w-0 break-all text-right font-mono text-[0.8rem] leading-relaxed text-foreground max-[760px]:text-left">
                        {value}
                      </span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
      <Show when={open()}>
        <Dialog
          defaultOpen
          onOpenChange={(next) => {
            if (!next) setOpen(false);
          }}
        >
          <DialogBackdrop class={dialogBackdropCls} />
          {/* @container：让 dialogBodyCls 的 @max-[760px] 断点按弹层自身宽度折叠为单列 */}
          <DialogContent class={`${dialogContentCls} @container`} aria-label={`编辑 ${props.title}`}>
            <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
              <header class={dialogHeadingCls}>
                <DialogTitle class={dialogTitleCls}>编辑 {props.title}</DialogTitle>
                <DialogClose class={rowAction} aria-label="关闭">
                  关闭
                </DialogClose>
              </header>
              <div class={dialogBodyCls}>
                <For each={props.fields}>
                  {(field) =>
                    field.toggle ? (
                      <SwitchRow
                        label={field.label}
                        detail={field.hint}
                        checked={draft()[field.key] === "true"}
                        onChange={(checked) =>
                          setDraft({ ...draft(), [field.key]: checked ? "true" : "false" })
                        }
                      />
                    ) : (
                      <label class={`${fieldCls} ${labelCls}`}>
                        {field.label}
                        <input
                          class={inputCls}
                          type={field.secret ? "password" : "text"}
                          value={draft()[field.key] ?? ""}
                          placeholder={field.placeholder}
                          title={field.hint}
                          onInput={(event) =>
                            setDraft({ ...draft(), [field.key]: event.currentTarget.value })
                          }
                        />
                      </label>
                    )
                  }
                </For>
              </div>
              <footer class={dialogFooterCls}>
                <DialogClose class={btnOutline} disabled={pending()}>
                  取消
                </DialogClose>
                <Button class={btnPrimary} type="submit" disabled={pending()}>
                  保存
                </Button>
              </footer>
            </form>
          </DialogContent>
        </Dialog>
      </Show>
    </>
  );
}

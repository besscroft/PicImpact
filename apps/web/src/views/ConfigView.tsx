import { ChevronRight, Database, Download, FolderInput, Plus, Upload } from "@lucide/solid";
import { FilePenLineIcon } from "@picimpact/utils/icons";
import { Button } from "@ui-sdk/solid/button";
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/solid/field";
import { FileInput, FileInputTrigger } from "@ui-sdk/solid/file-input";
import { Input } from "@ui-sdk/solid/input";
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { toast } from "../notifications";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/solid/dialog";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";

import {
  isNamedStorage,
  isStorageProvider,
  STORAGE_PROVIDERS,
  type StorageProfile,
  type StorageProvider,
} from "../storage-provider";
import { getJson } from "../api";
import { applySiteConfig } from "../site";
import type { BackupImportMode, BackupPreviewData } from "../server/backup/types";
import {
  SaveButton,
  ChoiceSelect,
  btnOutline,
  btnPrimary,
  cardCls,
  dialogBackdropCls,
  dialogBodyCls,
  dialogContentCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  fieldCls,
  focusRing,
  inputCls,
  labelCls,
  metaCls,
  rowAction,
  switchCls,
  switchThumbCls,
  SwitchRow,
} from "../admin/shared";

const storageLabel = (provider: StorageProvider) => STORAGE_PROVIDERS.find((item) => item.value === provider)!.label;
const storageBucket = (profile: StorageProfile) => profile.values.bucket || profile.values["storage.r2.bucket"];

const skeletonFill = "bg-secondary";
const storageRowGrid = "grid grid-cols-[minmax(0,1fr)_auto] items-stretch";
const storageRowBody = "grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 py-3 pl-4 pr-2 sm:gap-3 sm:pl-5";
const storageRowToggle = "mr-3 grid min-h-11 w-11 place-items-center self-center sm:mr-4";

function StorageListSkeleton() {
  return (
    <>
      <span class="sr-only" role="status">正在加载存储列表…</span>
      <div class="divide-y divide-border motion-safe:animate-pulse" aria-hidden="true">
        <For each={[1, 2, 3]}>
          {() => (
            <div class={storageRowGrid}>
              <div class={storageRowBody}>
                <span class={`size-4 rounded-sm ${skeletonFill}`} />
                <div class="grid min-w-0 gap-0.5">
                  <span class="flex h-5 items-center"><span class={`h-2.5 w-24 max-w-full rounded-full ${skeletonFill}`} /></span>
                  <span class="flex h-4 items-center"><span class={`h-2 w-32 max-w-full rounded-full ${skeletonFill}`} /></span>
                </div>
                <span class={`size-4 rounded-sm ${skeletonFill}`} />
              </div>
              <div class={storageRowToggle}>
                <span class={`h-5 w-9 rounded-full ${skeletonFill}`} />
              </div>
            </div>
          )}
        </For>
      </div>
    </>
  );
}

export function StorageConfigView() {
  const [profiles, setProfiles] = createSignal<StorageProfile[]>([]);
  const [selectedId, setSelectedId] = createSignal<string>();
  const [loading, setLoading] = createSignal(true);
  const [failed, setFailed] = createSignal(false);
  const [editor, setEditor] = createSignal<{ profile?: StorageProfile }>();
  const [toggling, setToggling] = createSignal<string>();
  const selected = createMemo(() => {
    if (loading() || failed()) return undefined;
    const items = profiles();
    const id = selectedId();
    return (id ? items.find((profile) => profile.id === id) : undefined) ?? items[0];
  });
  let detailsPanel: HTMLElement | undefined;

  function selectProfile(id: string) {
    setSelectedId(id);
    if (detailsPanel && detailsPanel.getBoundingClientRect().top >= window.innerHeight) {
      detailsPanel.scrollIntoView({ block: "start" });
    }
  }

  async function load() {
    setLoading(true);
    setFailed(false);
    try {
      setProfiles((await getJson<{ data: StorageProfile[] }>("/api/storage-profiles")).data);
    } catch {
      setFailed(true);
      toast.error("无法加载存储列表");
    } finally {
      setLoading(false);
    }
  }

  createEffect(() => true, () => { void load(); });

  async function save(id: string | undefined, input: Record<string, unknown>) {
    try {
      const response = await fetch(id ? `/api/storage-profiles/${id}` : "/api/storage-profiles", {
        method: id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const body = await response.json().catch(() => null) as { data?: StorageProfile; message?: string } | null;
      if (!response.ok || !body?.data) throw new Error(body?.message || "无法保存存储配置");
      const profile = body.data;
      setProfiles((current) => id ? current.map((item) => item.id === id ? profile : item) : [...current, profile]);
      if (!id) setSelectedId(profile.id);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "无法保存存储配置");
      return false;
    }
  }

  async function toggle(profile: StorageProfile, enabled: boolean) {
    if (toggling() || enabled === profile.enabled) return;
    setToggling(profile.id);
    try {
      if (await save(profile.id, { enabled })) {
        toast.success(enabled ? "存储已启用" : "已停用，已有照片不受影响");
      }
    } finally {
      setToggling(undefined);
    }
  }

  return (
    <div class="@container h-full">
      <div class="grid items-start gap-4 @min-[680px]:h-full @min-[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1.16fr)] @min-[680px]:grid-rows-[minmax(0,1fr)] @min-[680px]:items-stretch">
        <section class={`${cardCls} flex min-h-0 min-w-0 flex-col`} aria-labelledby="storage-list-title">
          <header class="flex shrink-0 items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
            <div class="grid min-w-0 gap-1">
              <h2 class="m-0 text-base font-semibold text-foreground" id="storage-list-title">对象存储</h2>
              <p class={`m-0 ${metaCls}`}>可添加多个 S3 或 R2 存储，上传时按名称选择。</p>
            </div>
            <Button class={`${btnPrimary} gap-1.5 max-sm:min-h-11`} disabled={loading() || failed()} onClick={() => setEditor({})}>
              <Plus class="size-4" aria-hidden="true" /> 新增存储
            </Button>
          </header>
          <Show when={!loading()} fallback={<StorageListSkeleton />}>
            <Show when={!failed()} fallback={
              <div class="flex items-center justify-between gap-3 p-5 text-sm">
                <span>无法加载存储列表</span><Button class={btnOutline} onClick={load}>重试</Button>
              </div>
            }>
              <Show when={profiles().length > 0} fallback={
                <div class="grid justify-items-center gap-2 px-5 py-12 text-center">
                  <Database class="mb-1 size-6 text-muted-foreground" aria-hidden="true" />
                  <span class="text-sm font-medium text-foreground">尚未添加存储</span>
                  <span class={metaCls}>点击「新增存储」，选择类型并填写存储桶连接信息。</span>
                </div>
              }>
                <ul class="m-0 min-h-0 list-none divide-y divide-border p-0 @min-[680px]:no-scrollbar @min-[680px]:overflow-y-auto @min-[680px]:overscroll-contain">
                  <For each={profiles()} keyed={(profile) => profile.id}>
                    {(profile) => (
                      <li class={`${storageRowGrid} transition-colors last:rounded-b-md ${selected()?.id === profile().id ? "bg-accent" : "hover:bg-muted"}`}>
                        <Button
                          class={`${storageRowBody} h-auto w-full cursor-pointer rounded-none border-0 bg-transparent text-left whitespace-normal shadow-none ${focusRing} focus-visible:-outline-offset-2`}
                          aria-current={selected()?.id === profile().id ? "true" : undefined}
                          aria-controls="storage-details"
                          onClick={() => selectProfile(profile().id)}
                        >
                          <Database class="size-4 text-muted-foreground" aria-hidden="true" />
                          <span class="grid min-w-0 gap-0.5">
                            <span class="wrap-anywhere text-sm font-medium text-foreground">{profile().name}</span>
                            <span class={`wrap-anywhere ${metaCls}`}>
                              {storageLabel(profile().provider)}
                              {profile().binding ? " · Worker 绑定" : storageBucket(profile()) && ` · ${storageBucket(profile())}`}
                              {profile().enabled && !profile().ready && " · 未配置"}
                            </span>
                          </span>
                          <ChevronRight class="size-4 text-muted-foreground" aria-hidden="true" />
                        </Button>
                        <label class={`${storageRowToggle} cursor-pointer`}>
                          <Switch
                            class={`${switchCls} ${focusRing} data-readonly:cursor-wait`}
                            aria-label={`启用 ${profile().name}`}
                            aria-busy={toggling() === profile().id ? "true" : undefined}
                            checked={profile().enabled}
                            readOnly={Boolean(toggling())}
                            onCheckedChange={(checked) => { void toggle(profile(), checked); }}
                          >
                            <SwitchThumb class={switchThumbCls} />
                          </Switch>
                        </label>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </Show>
          </Show>
        </section>
        <section class={`${cardCls} flex min-h-0 min-w-0 flex-col`} id="storage-details" aria-labelledby="storage-details-title" ref={(element) => { detailsPanel = element; }}>
          <header class="flex shrink-0 items-start justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
            <div class="flex min-w-0 flex-col items-start gap-x-3 gap-y-1 sm:flex-row sm:flex-wrap sm:items-center sm:self-center">
              <h2 class="m-0 min-w-0 wrap-anywhere text-base font-semibold text-foreground" id="storage-details-title">{selected()?.name ?? "存储详情"}</h2>
              <Show when={selected()}>{(profile) => <StorageStatus profile={profile()} />}</Show>
            </div>
            <Show when={selected()}>
              {(profile) => (
                <Button
                  class={`${btnOutline} max-sm:min-h-11 max-sm:min-w-11`}
                  aria-label={`编辑 ${profile().name}`}
                  disabled={Boolean(toggling())}
                  data-animated-icon-trigger=""
                  onClick={() => setEditor({ profile: profile() })}
                >
                  <FilePenLineIcon size={16} class="shrink-0" />
                  <span>编辑</span>
                </Button>
              )}
            </Show>
          </header>
          <Show when={selected()} fallback={
            <p class={`m-0 px-4 py-6 sm:px-5 ${metaCls}`}>
              {loading() ? "正在加载存储…" : failed() ? "无法加载存储详情。" : "添加存储后，可在这里查看详情。"}
            </p>
          }>
            {(profile) => <StorageDetails profile={profile()} />}
          </Show>
        </section>
      </div>
      <Show when={editor()} keyed>
        {(item) => <StorageEditor profile={item.profile} onClose={() => setEditor(undefined)} onSave={save} />}
      </Show>
    </div>
  );
}

function StorageStatus(props: { profile: StorageProfile }) {
  const active = () => props.profile.ready && props.profile.enabled;
  return (
    <span class="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted-foreground">
      <span class={`size-1.5 rounded-full ${active() ? "bg-primary" : "bg-muted-foreground/40"}`} aria-hidden="true" />
      {!props.profile.enabled ? "已停用" : active() ? "已启用" : "未配置"}
    </span>
  );
}

function StorageDetails(props: { profile: StorageProfile }) {
  const fields = () => props.profile.provider === "s3" ? S3_STORAGE_FIELDS : R2_STORAGE_FIELDS;

  function displayValue(field: StorageField) {
    const value = props.profile.values[field.key];
    if (field.toggle) return value === "true" ? "开启" : "关闭";
    if (!value) return "未设置";
    if (field.secret || field.key === "accesskey_id" || field.key === "storage.r2.access_key_id") return "已设置（隐藏）";
    return value;
  }

  return (
    <dl class="m-0 min-h-0 divide-y divide-border px-4 sm:px-5 @min-[680px]:no-scrollbar @min-[680px]:overflow-y-auto @min-[680px]:overscroll-contain">
      <StorageDetailRow label="存储类型" value={storageLabel(props.profile.provider)} />
      <Show when={props.profile.binding}>
        <StorageDetailRow label="接入方式" value="Worker 绑定" />
      </Show>
      <For each={fields()}>{(field) => <StorageDetailRow label={field.label} value={displayValue(field)} />}</For>
    </dl>
  );
}

function StorageDetailRow(props: { label: string; value: string }) {
  return (
    <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-3 py-2.5 text-sm">
      <dt class="min-w-0 wrap-anywhere text-muted-foreground">{props.label}</dt>
      <dd class="m-0 min-w-0 wrap-anywhere text-right text-foreground">{props.value}</dd>
    </div>
  );
}

export function ConfigView(props: { onImported: () => Promise<void> }) {
  const [siteRevision, setSiteRevision] = createSignal(0);
  const onImported = (mode: BackupImportMode) => {
    if (mode === "current") setSiteRevision((revision) => revision + 1);
    return props.onImported();
  };
  return (
    <section class="@container grid min-h-full content-start items-start gap-5 @min-[900px]:grid-cols-[minmax(0,min(900px,66%))_minmax(0,1fr)] @min-[900px]:grid-rows-[auto_1fr]">
      <SiteConfigPanel revision={siteRevision()} />
      <BackupPanel onImported={onImported} />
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
    placeholder: string;
    wide?: boolean;
    description?: string;
  }>;
}> = [
  {
    label: "基本",
    fields: [
      { key: "title", label: "网站标题", placeholder: "PicImpact" },
      { key: "author", label: "网站归属者", placeholder: "" },
      { key: "faviconUrl", label: "Favicon 地址", placeholder: "https://example.com/favicon.ico", wide: true },
    ],
  },
  {
    label: "统计",
    fields: [
      {
        key: "umamiHost",
        label: "Umami 脚本地址（可选）",
        placeholder: "https://cloud.umami.is/script.js",
        description: "留空使用 Umami Cloud；自托管请填写完整脚本地址。",
        wide: true,
      },
      {
        key: "umamiAnalytics",
        label: "Umami Website ID",
        placeholder: "",
        description: "留空则不启用统计，保存后刷新页面生效。",
        wide: true,
      },
    ],
  },
];

const siteGroupGrid = "grid gap-2.5";
const siteFieldGrid = "grid gap-3.5 min-[560px]:grid-cols-2";
const siteFieldClass = (wide?: boolean) => `${fieldCls} ${wide ? "min-[560px]:col-span-2" : ""}`;

function SiteConfigSkeleton() {
  return (
    <>
      <span class="sr-only" role="status">正在加载站点信息…</span>
      <div class="grid gap-4" aria-hidden="true">
        <For each={SITE_CONFIG_GROUPS}>
          {(group) => (
            <div class={siteGroupGrid}>
              <span class="text-xs font-medium text-muted-foreground">{group.label}</span>
              <div class={`${siteFieldGrid} motion-safe:animate-pulse`}>
                <For each={group.fields}>
                  {(field) => (
                    <div class={siteFieldClass(field.wide)}>
                      <span class="flex h-5 items-center"><span class={`h-2.5 w-24 max-w-full rounded-full ${skeletonFill}`} /></span>
                      <span class={`h-(--glass-control-height) rounded-(--glass-field-radius) ${skeletonFill}`} />
                    </div>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
    </>
  );
}

function SiteConfigPanel(props: { revision: number }) {
  const [draft, setDraft] = createSignal<SiteConfigDraft>({
    title: "",
    faviconUrl: "",
    author: "",
    umamiHost: "",
    umamiAnalytics: "",
  });
  const [loading, setLoading] = createSignal(true);
  const [pending, setPending] = createSignal(false);

  createEffect(
    () => props.revision,
    () => {
      void (async () => {
        setLoading(true);
        try {
          const response = await getJson<{ data: SiteConfigDraft }>("/api/site");
          setDraft(response.data);
          applySiteConfig(response.data);
        } catch {
          toast.error("站点配置加载失败");
        } finally {
          setLoading(false);
        }
      })();
    },
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    setPending(true);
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
        toast.error(body?.message ?? "站点配置保存失败");
        return;
      }
      if (body?.data) {
        setDraft(body.data);
        applySiteConfig(body.data);
      }
      toast.success("站点配置已保存");
    } catch {
      toast.error("站点配置保存失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <section class={`${cardCls} p-5`}>
      <header class="mb-3 flex items-center justify-between gap-3">
        <h2 class="m-0 text-lg font-semibold tracking-tight text-foreground">站点信息</h2>
        <Show when={!loading()} fallback={
          <span class={`h-(--glass-control-height) w-14 rounded-(--glass-action-radius) ${skeletonFill} motion-safe:animate-pulse`} aria-hidden="true" />
        }>
          <SaveButton form="site-config-form" pending={pending()} />
        </Show>
      </header>
      <Show when={!loading()} fallback={<SiteConfigSkeleton />}>
        <form id="site-config-form" class="grid gap-4" onSubmit={submit}>
          <For each={SITE_CONFIG_GROUPS}>
            {(group) => (
              <div class={siteGroupGrid}>
                <span class="text-xs font-medium text-muted-foreground">{group.label}</span>
                <div class={siteFieldGrid}>
                  <For each={group.fields}>
                    {(field) => (
                      <Field class={siteFieldClass(field.wide)}>
                        <FieldLabel class={labelCls}>{field.label}</FieldLabel>
                        <Input
                          class={inputCls}
                          type={field.key === "faviconUrl" || field.key === "umamiHost" ? "url" : "text"}
                          value={draft()[field.key]}
                          placeholder={field.placeholder}
                          onValueChange={(value) => setDraft({ ...draft(), [field.key]: value })}
                        />
                        <Show when={field.description}>
                          <FieldDescription class="text-xs text-muted-foreground">{field.description}</FieldDescription>
                        </Show>
                      </Field>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </form>
      </Show>
    </section>
  );
}

const backupImportOptions = [
  { mode: "v3", label: "从v3备份导入", endpoint: "/api/backup/import/v3", icon: FolderInput },
  { mode: "current", label: "导入数据", endpoint: "/api/backup/import", icon: Upload },
] as const;

function BackupPanel(props: { onImported: (mode: BackupImportMode) => Promise<void> }) {
  const [selection, setSelection] = createSignal<{
    option: (typeof backupImportOptions)[number];
    name: string;
    payload?: string;
    preview?: BackupPreviewData;
  }>();
  const [checking, setChecking] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [exporting, setExporting] = createSignal(false);
  const busy = () => checking() || importing() || exporting();

  async function previewBackup(file: File, option: (typeof backupImportOptions)[number]) {
    if (busy()) return;
    setSelection({ option, name: file.name });
    setChecking(true);
    try {
      const payload = await file.text();
      const response = await fetch(`${option.endpoint}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      const body = (await response.json()) as { data?: BackupPreviewData; details?: BackupPreviewData };
      if (!response.ok || !body.data?.valid) {
        setSelection({ option, name: file.name, preview: body.details });
        toast.error("备份校验未通过");
        return;
      }
      setSelection({ option, name: file.name, payload, preview: body.data });
    } catch {
      toast.error("无法读取或校验备份，请检查 JSON 文件后重试");
    } finally {
      setChecking(false);
    }
  }

  async function importBackup() {
    const selected = selection();
    if (!selected?.payload || busy()) return;
    setImporting(true);
    try {
      const response = await fetch(selected.option.endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: selected.payload,
      });
      if (!response.ok) throw new Error();
      setSelection(undefined);
      toast.success("备份已导入");
      await props.onImported(selected.option.mode);
    } catch {
      toast.error("备份导入失败");
    } finally {
      setImporting(false);
    }
  }

  async function downloadBackup() {
    if (busy()) return;
    setExporting(true);
    try {
      const response = await fetch("/api/backup/export");
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "picimpact-backup.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error("备份下载失败");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <section class={`${cardCls} grid gap-4 p-5 @min-[900px]:col-start-1`}>
        <div>
          <h2 class="m-0 mb-1.5 text-lg font-semibold text-foreground">备份与迁移</h2>
          <p class="m-0 text-sm leading-relaxed text-muted-foreground">
            v3 迁移仅保留相册、图片和绑定关系。新版备份另含配置及照片存储索引，不包含图片文件。
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2.5">
          <Button class={btnPrimary} disabled={busy()} onClick={downloadBackup}>
            <Download class="size-4" aria-hidden="true" />备份数据
          </Button>
          <For each={backupImportOptions}>
            {(option) => (
              <FileInput
                class="w-auto"
                accept="application/json,.json"
                value={[]}
                disabled={busy()}
                onReject={() => toast.error("请选择 JSON 备份文件")}
                onValueChange={(_files, details) => {
                  const file = details.added[0];
                  if (file) void previewBackup(file, option);
                }}
              >
                <FileInputTrigger class={btnOutline}>
                  <option.icon class="size-4" aria-hidden="true" />{option.label}
                </FileInputTrigger>
              </FileInput>
            )}
          </For>
        </div>
      </section>
      <Show when={selection()}>
        {(selected) => (
          <aside class={`${cardCls} @container grid min-w-0 content-start gap-4 p-5 @min-[900px]:col-start-2 @min-[900px]:row-start-1 @min-[900px]:row-span-2 @min-[900px]:self-stretch`} aria-label="备份导入预览">
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <strong class="text-sm font-medium">{selected().option.label}</strong>
              <span class="min-w-0 max-w-full wrap-anywhere text-xs text-muted-foreground">{selected().name}</span>
            </div>
            <Show when={checking()}><span class={metaCls} role="status">正在校验备份…</span></Show>
            <Show when={selected().preview}>
              {(preview) => (
                <>
                  <Show when={preview().valid}>
                    <div class="grid grid-cols-2 gap-3 @min-[320px]:grid-cols-4">
                      <PreviewMetric label="相册" value={preview().counts.albums} />
                      <PreviewMetric label="图片" value={preview().counts.images} />
                      <PreviewMetric label="绑定关系" value={preview().counts.imageAlbumRelations} />
                      <Show when={selected().option.mode === "current"}>
                        <PreviewMetric label="配置" value={preview().counts.configs} />
                      </Show>
                    </div>
                    <ul class="m-0 grid gap-1 text-xs text-muted-foreground">
                      <li>同标识记录会被更新，导入图片的相册绑定会被替换。</li>
                      <For each={preview().warnings}>{(warning) => <li>{warning}</li>}</For>
                    </ul>
                  </Show>
                  <Show when={preview().issues.length}>
                    <ul class="m-0 grid gap-1 wrap-anywhere text-xs text-destructive">
                      <For each={preview().issues.slice(0, 5)}>{(issue) => <li>{issue.path}: {issue.message}</li>}</For>
                      <Show when={preview().issues.length > 5}><li>另有 {preview().issues.length - 5} 项问题</li></Show>
                    </ul>
                  </Show>
                </>
              )}
            </Show>
            <Show when={!checking()}>
              <div class="flex flex-wrap gap-2">
                <Show when={selected().payload}>
                  <Button class={btnPrimary} disabled={busy()} onClick={importBackup}>
                    {importing() ? "正在导入…" : "确认导入"}
                  </Button>
                </Show>
                <Button class={btnOutline} disabled={busy()} onClick={() => setSelection(undefined)}>取消</Button>
              </div>
            </Show>
          </aside>
        )}
      </Show>
    </>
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

function StorageEditor(props: {
  profile?: StorageProfile;
  onClose: () => void;
  onSave: (id: string | undefined, input: Record<string, unknown>) => Promise<boolean>;
}) {
  const profile = props.profile;
  const [provider, setProvider] = createSignal<StorageProvider>(profile?.provider ?? "s3");
  const [name, setName] = createSignal(profile?.name ?? "");
  const [draft, setDraft] = createSignal<Record<string, string>>(profile?.values ?? {});
  const [pending, setPending] = createSignal(false);
  const title = profile ? `编辑 ${profile.name}` : "新增存储";
  const fields = () => provider() === "s3" ? S3_STORAGE_FIELDS : R2_STORAGE_FIELDS;
  const locked = (key: string) => Boolean(profile && isNamedStorage(profile.id) &&
    ["bucket", "endpoint", "region", "force_path_style", "storage.r2.account_id", "storage.r2.bucket"].includes(key));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending()) return;
    if (!name().trim()) {
      toast.error("请输入存储名称");
      return;
    }
    const values = draft();
    const changed = !profile || fields().some(({ key }) => (values[key] ?? "") !== (profile.values[key] ?? ""));
    if (changed && fields().some((field) => field.required && !values[field.key]?.trim())) {
      toast.error("请填写必填的存储桶连接信息");
      return;
    }
    setPending(true);
    try {
      if (await props.onSave(profile?.id, { provider: provider(), name: name().trim(), ...(changed ? { values } : {}) })) {
        toast.success(profile ? "存储已更新" : "存储已添加");
        props.onClose();
      }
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
          <DialogContent class={`${dialogContentCls} @container`}>
            <form class="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
              <header class={dialogHeadingCls}>
                <DialogTitle class={dialogTitleCls}>{title}</DialogTitle>
                <DialogClose class={rowAction} disabled={pending()} aria-label="关闭">
                  关闭
                </DialogClose>
              </header>
              <div class={dialogBodyCls}>
                <DialogDescription class={`col-span-full m-0 ${metaCls}`}>
                  {profile && isNamedStorage(profile.id)
                    ? "已有照片仍使用此存储。要换桶或连接位置，请新增一条存储。"
                    : "名称会显示在上传页的存储位置列表中。"}
                </DialogDescription>
                <label class={`${fieldCls} ${labelCls}`}>
                  存储名称 <Input class={inputCls} value={name()} maxlength={80} disabled={pending()} placeholder="例如：日常图库" onValueChange={setName} />
                </label>
                <Show when={!profile} fallback={<div class={`${fieldCls} ${labelCls}`}><span>存储类型</span><span class="text-sm font-normal">{storageLabel(provider())}</span></div>}>
                  <ChoiceSelect label="存储类型" placeholder="选择存储类型" options={[...STORAGE_PROVIDERS]} value={provider()} disabled={pending()} onChange={(value) => {
                    if (isStorageProvider(value)) setProvider(value);
                  }} />
                </Show>
                <For each={fields()}>
                  {(field) =>
                    field.toggle ? (
                      <SwitchRow
                        label={field.label}
                        detail={field.hint}
                        checked={draft()[field.key] === "true"}
                        disabled={locked(field.key) || pending()}
                        onChange={(checked) =>
                          setDraft({ ...draft(), [field.key]: checked ? "true" : "false" })
                        }
                      />
                    ) : (
                      <label class={`${fieldCls} ${labelCls}`}>
                        <span>{field.label}{field.required ? <span aria-hidden="true"> *</span> : ""}</span>
                        <Input
                          class={inputCls}
                          type={field.secret ? "password" : "text"}
                          value={draft()[field.key] ?? ""}
                          placeholder={field.placeholder}
                          title={field.hint}
                          readonly={locked(field.key)}
                          disabled={pending()}
                          onValueChange={(value) => setDraft({ ...draft(), [field.key]: value })}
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
                  {pending() ? "保存中…" : profile ? "保存" : "添加存储"}
                </Button>
              </footer>
            </form>
          </DialogContent>
        </Dialog>
  );
}

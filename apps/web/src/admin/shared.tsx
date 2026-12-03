import { Check, ChevronDown, Database, Folder, House, Image, LayoutDashboard, LoaderCircle, PanelLeft, Settings, Upload, UserRound, X } from "@lucide/solid";
import { Dynamic, type JSX } from "@solidjs/web";
import { Button } from "@ui-sdk/solid/button";
import { Field, FieldLabel } from "@ui-sdk/solid/field";
import { Input } from "@ui-sdk/solid/input";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/solid/select";
import { Switch, SwitchThumb } from "@ui-sdk/solid/switch";
import { For, Show, createSignal } from "solid-js";
import { IconButton } from "../components/IconTooltip";
import type { View } from "../types";

// 图片管理无限滚动每批拉取的数量
export const PHOTO_PAGE_SIZE = 24;

export const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

const btnBase = `inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors active:translate-y-px disabled:pointer-events-none disabled:opacity-50 ${focusRing}`;

export const btnPrimary = `${btnBase} action-primary`;
export const btnOutline = `${btnBase} action-outline`;
export const btnGhost = `${btnBase} h-(--glass-control-height) border border-transparent text-foreground hover:bg-muted`;
export const btnDanger = `${btnBase} action-danger border-0 bg-destructive/10 text-destructive hover:bg-destructive/20`;

export function SaveButton(props: { form: string; pending: boolean; class?: string }) {
  return (
    <Button
      class={`${btnPrimary} ${props.class ?? ""}`}
      type="submit"
      form={props.form}
      disabled={props.pending}
      aria-busy={props.pending ? "true" : undefined}
    >
      <span class="grid place-items-center">
        <span class={`col-start-1 row-start-1 ${props.pending ? "opacity-0" : ""}`}>保存</span>
        <Show when={props.pending}>
          <LoaderCircle class="col-start-1 row-start-1 size-4 motion-safe:animate-spin" aria-hidden="true" />
        </Show>
      </span>
    </Button>
  );
}

export const cardCls = "admin-panel";
const inputBase = `cursor-text rounded-lg border border-input bg-transparent px-2.5 text-sm transition-colors placeholder:text-muted-foreground disabled:bg-input/50 disabled:opacity-60 ${focusRing}`;
export const inputCls = `w-full ${inputBase}`;
export const labelCls = "text-sm font-medium text-foreground";
export const fieldCls = "grid min-w-0 gap-1.5 text-left";
export const metaCls = "text-xs text-muted-foreground";
export const badgeCls = "inline-flex h-5 items-center rounded-full px-2 text-xs font-medium";
export const badgeSecondary = `${badgeCls} max-w-full bg-secondary text-secondary-foreground`;
export const badgeDestructive = `${badgeCls} bg-danger-soft text-destructive`;

export const rowAction = `inline-flex min-h-(--glass-control-height) cursor-pointer items-center border-0 bg-transparent px-2 py-1 text-sm text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 ${focusRing}`;

/* SegmentedControl —— 轨道无边框，选中态白底滑块由 styles.css 的指示器规则绘制 */
export const segmentedTrackCls =
  "relative inline-flex isolate gap-0.5 rounded-lg bg-muted data-disabled:opacity-[0.62]";
export const segmentedItemCls = `cursor-pointer rounded-md border-0 bg-transparent px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground data-checked:text-foreground ${focusRing}`;

export const dialogBackdropCls =
  "fixed inset-0 z-50 bg-black/10 supports-[backdrop-filter]:backdrop-blur-[4px]";
/* ui-sdk 组件层以 inset:0 + margin:auto 居中弹层；这里不能再写 top/left/translate，
   否则弹层过高时 auto margin 被算成负值，会把弹层顶出视口上沿 */
export const dialogContentCls = "fixed z-50 flex max-h-[min(88dvh,820px)] w-[min(860px,100%)] flex-col overflow-hidden p-0";
/* 窄弹层：单字段/二维码类表单用，避免 860px 宽弹窗装一个输入框 */
export const dialogContentNarrowCls = "fixed z-50 flex max-h-[min(88dvh,820px)] w-[min(440px,100%)] flex-col overflow-hidden p-0";
export const dialogFooterCls =
  "flex flex-none justify-end gap-2.5 border-t border-border bg-muted/50 px-5 py-3.5";
export const dialogBodyCls =
  "grid flex-1 grid-cols-2 content-start gap-3.5 overflow-y-auto px-5 py-5 @max-[760px]:grid-cols-1";
export const dialogHeadingCls =
  "flex flex-none items-center justify-between border-b border-border px-5 py-3";
export const dialogTitleCls = "text-sm font-medium text-foreground";

export const switchCls =
  "inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent bg-input p-0.5 transition-colors data-checked:bg-primary disabled:cursor-default disabled:opacity-50";
export const switchThumbCls =
  // ml-0 必须保留：ui-sdk 组件层会给 data-checked 滑块加 margin-inline-start:auto，
  // 缺少它时 auto margin + translate 会把滑块推出轨道之外。
  "ml-0 size-4 rounded-full bg-card shadow-sm transition-[translate] duration-150 data-checked:translate-x-3.5";

export const exifTableCls = "w-full border-collapse text-sm";
export const exifCellCls = "border border-border px-2.5 py-1.5 text-left";

/* ===== 逻辑工具 ===== */

export const EXIF_ROWS: Array<{ key: string; label: string }> = [
  { key: "make", label: "相机品牌" },
  { key: "model", label: "相机型号" },
  { key: "bits", label: "bit 位数" },
  { key: "dateTime", label: "拍摄时间" },
  { key: "exposure_time", label: "快门时间" },
  { key: "f_number", label: "光圈" },
  { key: "exposure_program", label: "曝光程序" },
  { key: "iso_speed_rating", label: "ISO" },
  { key: "focal_length", label: "焦距" },
  { key: "lens_specification", label: "镜头规格" },
  { key: "lens_model", label: "镜头型号" },
  { key: "exposure_mode", label: "曝光模式" },
  { key: "cfa_pattern", label: "CFA 模式" },
  { key: "color_space", label: "色彩空间" },
  { key: "white_balance", label: "白平衡" },
];

export function exifValue(exif: Record<string, unknown> | null | undefined, key: string) {
  if (!exif || typeof exif !== "object") return "";
  const value = exif[key];
  return typeof value === "string" ? value : "";
}

export function formatExifDateTime(value: string) {
  const match = /^(\d{4}):(\d{2}):(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[1]}-${match[2]}-${match[3]}${value.slice(10)}`;
}

export function exifField(photo: { exif?: Record<string, unknown> | null }, ...keys: string[]) {
  const exif = photo.exif;
  if (!exif || typeof exif !== "object") return null;
  for (const key of keys) {
    const value = exif[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number") return String(value);
  }
  return null;
}

export function exifSummary(photo: { exif?: Record<string, unknown> | null }) {
  return [
    exifField(photo, "make", "model"),
    exifField(photo, "f_number"),
    exifField(photo, "focal_length"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function labelsOf(photo: { labels?: string[] | null }) {
  return Array.isArray(photo.labels)
    ? photo.labels.filter((label): label is string => typeof label === "string")
    : [];
}

export function albumHref(albumValue: string) {
  return albumValue === "/" ? "/" : `/${albumValue.replace(/^\/+/, "")}`;
}

export const navIconCls = "size-[18px] flex-none";

const navIcons = {
  dashboard: LayoutDashboard,
  upload: Upload,
  photos: Image,
  albums: Folder,
  storage: Database,
  config: Settings,
  account: UserRound,
  home: House,
};

export function NavIcon(props: { view: View | "home" }) {
  return <Dynamic component={navIcons[props.view]} class={navIconCls} aria-hidden="true" />;
}

export function ToolbarIcon() {
  return <PanelLeft class={navIconCls} aria-hidden="true" />;
}

export function LoadingState() {
  return (
    <div class="grid gap-3 p-12" aria-live="polite">
      <div class="h-3 w-[42%] rounded-full bg-black/10 motion-safe:animate-pulse" />
      <div class="h-3 w-[24%] rounded-full bg-black/10 motion-safe:animate-pulse" />
      <div class="h-[220px] rounded-lg bg-black/10 motion-safe:animate-pulse" />
    </div>
  );
}

export function EmptyState(props: { title: string; detail: string }) {
  return (
    <div class="rounded-xl border border-dashed border-input px-5 py-12 text-center">
      <h3 class="mb-1.5 text-sm font-medium text-foreground">{props.title}</h3>
      <p class="text-sm leading-relaxed text-muted-foreground">{props.detail}</p>
    </div>
  );
}

export function ChoiceSelect(props: {
  value: string;
  label?: string;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
  disabled?: boolean;
  class?: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field class={props.class ?? fieldCls}>
      <FieldLabel class={props.label ? labelCls : "sr-only"}>{props.label ?? props.placeholder}</FieldLabel>
      <Select
        items={props.options}
        value={props.value || null}
        disabled={props.disabled}
        placeholder={props.placeholder}
        onValueChange={(value) => props.onChange(value ?? "")}
      >
        <SelectTrigger class="group w-full min-w-0 text-sm">
          <SelectValue />
          <ChevronDown class="size-4 shrink-0 text-muted-foreground group-data-open:rotate-180" aria-hidden="true" />
        </SelectTrigger>
        <SelectContent sideOffset={4}>
          <For each={props.options}>
            {(option) => (
              <SelectItem value={option.value}>
                {option.label}
                <SelectItemIndicator aria-hidden="true"><Check class="size-4" /></SelectItemIndicator>
              </SelectItem>
            )}
          </For>
        </SelectContent>
      </Select>
    </Field>
  );
}

export function FilterSelect(props: {
  value: string;
  placeholder: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return <ChoiceSelect {...props} options={[{ value: "", label: `全部${props.placeholder}` }, ...props.options]} />;
}

export function TagInput(props: {
  tags: string[];
  placeholder: string;
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = createSignal("");
  function commit() {
    const value = draft().trim();
    if (!value) return;
    if (!props.tags.includes(value)) props.onChange([...props.tags, value]);
    setDraft("");
  }
  return (
    <div
      class={`flex min-h-(--glass-control-height) w-full flex-wrap content-center items-center gap-1 rounded-lg border border-input bg-transparent px-2 py-1 text-sm transition-colors focus-within:border-ring focus-within:outline-none focus-within:ring-3 focus-within:ring-ring/50`}
    >
      <For each={props.tags}>
        {(tag) => (
          <span class={`${badgeSecondary} gap-1 pr-1`}>
            {tag}
            <IconButton
              type="button"
              class="h-auto cursor-pointer border-0 bg-transparent p-0 text-muted-foreground shadow-none hover:bg-transparent hover:text-destructive"
              aria-label={`移除标签 ${tag}`}
              onClick={() => props.onChange(props.tags.filter((item) => item !== tag))}
            >
              <X class="size-3" aria-hidden="true" />
            </IconButton>
          </span>
        )}
      </For>
      <Input
        class="tag-editor h-5 min-w-[110px] flex-1 border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        aria-label="添加标签"
        value={draft()}
        placeholder={props.placeholder}
        onValueChange={setDraft}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            commit();
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}

export function SwitchRow(props: {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  return (
    <label class="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-input bg-transparent px-3 py-2 has-disabled:cursor-default">
      <span class="grid gap-0.5">
        <span class="text-sm font-medium text-foreground">{props.label}</span>
        {props.detail ? <span class="text-xs text-muted-foreground">{props.detail}</span> : null}
      </span>
      <Switch
        class={switchCls}
        aria-label={props.label}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={(checked) => props.onChange?.(checked)}
      >
        <SwitchThumb class={switchThumbCls} />
      </Switch>
    </label>
  );
}

export function SettingRow(props: {
  icon: JSX.Element;
  title: string;
  badge?: { label: string; tone?: "primary" | "neutral" };
  action?: JSX.Element;
}) {
  return (
    <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3.5 max-[760px]:grid-cols-1 max-[760px]:gap-2.5">
      <div class="flex min-w-0 items-center gap-3">
        <span
          class="grid size-8 flex-none place-items-center rounded-lg bg-muted text-foreground"
          aria-hidden="true"
        >
          {props.icon}
        </span>
        <span class="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-foreground">
          {props.title}
          <Show when={props.badge}>
            {(badge) => (
              <span
                class={
                  badge().tone === "primary"
                    ? `${badgeCls} bg-primary/10 text-primary`
                    : badgeSecondary
                }
              >
                {badge().label}
              </span>
            )}
          </Show>
        </span>
      </div>
      <Show when={props.action}>
        <div class="flex flex-none items-center gap-2 max-[760px]:justify-self-start">
          {props.action}
        </div>
      </Show>
    </div>
  );
}

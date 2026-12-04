import type { JSX } from "@solidjs/web";
import "./panel-left-icon.css";

interface PanelLeftIconProps {
  size?: number;
  strokeWidth?: number;
  class?: string;
}

function PanelLeftIcon(props: PanelLeftIconProps & { action: "open" | "close" }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon={`panel-left-${props.action}`}
      aria-hidden="true"
      width={props.size ?? 24}
      height={props.size ?? 24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={props.strokeWidth ?? 2}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect height="18" rx="2" width="18" x="3" y="3" />
      <path d="M9 3v18" />
      <path data-panel-left-arrow="" d={props.action === "close" ? "m16 15-3-3 3-3" : "m14 9 3 3-3 3"} />
    </svg>
  );
}

export function PanelLeftCloseIcon(props: PanelLeftIconProps): JSX.Element {
  return <PanelLeftIcon {...props} action="close" />;
}

export function PanelLeftOpenIcon(props: PanelLeftIconProps): JSX.Element {
  return <PanelLeftIcon {...props} action="open" />;
}

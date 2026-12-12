import type { JSX } from "@solidjs/web";
import "./x-icon.css";

export function XIcon(props: { size?: number; strokeWidth?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon="x"
      aria-hidden="true"
      width={props.size ?? 24}
      height={props.size ?? 24}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={props.strokeWidth ?? 1.7}
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path pathLength="1" d="M18 6 6 18" />
      <path pathLength="1" d="m6 6 12 12" />
    </svg>
  );
}

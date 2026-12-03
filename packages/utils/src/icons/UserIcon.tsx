import type { JSX } from "@solidjs/web";
import "./user-icon.css";

export function UserIcon(props: { size?: number; strokeWidth?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon="user"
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
      <circle cx="12" cy="8" r="5" pathLength="1" />
      <path d="M20 21a8 8 0 0 0-16 0" pathLength="1" />
    </svg>
  );
}

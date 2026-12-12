import type { JSX } from "@solidjs/web";
import "./instagram-icon.css";

export function InstagramIcon(props: { size?: number; strokeWidth?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon="instagram"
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
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" pathLength="1" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" pathLength="1" />
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" pathLength="1" />
    </svg>
  );
}

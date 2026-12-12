import type { JSX } from "@solidjs/web";
import "./search-icon.css";

export function SearchIcon(props: { size?: number; strokeWidth?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon="search"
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
      <g>
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </g>
    </svg>
  );
}

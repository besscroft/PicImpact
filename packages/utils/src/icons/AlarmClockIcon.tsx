import type { JSX } from "@solidjs/web";
import "./alarm-clock-icon.css";

export function AlarmClockIcon(props: { size?: number; strokeWidth?: number; class?: string }): JSX.Element {
  return (
    <svg
      class={props.class}
      data-animated-icon="alarm-clock"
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
      <g data-alarm-body="">
        <path d="M18 20.5L19.5 22" />
        <path d="M6 20.5L4.5 22" />
        <path d="M21 13C21 17.968 16.968 22 12 22C7.032 22 3 17.968 3 13C3 8.032 7.032 4 12 4C16.968 4 21 8.032 21 13Z" />
        <path d="M15.339 15.862L12.549 14.197C12.063 13.909 11.667 13.216 11.667 12.649V8.95898" />
      </g>
      <g data-alarm-bells="">
        <path d="M18 2L21.747 5.31064" />
        <path d="M6 2L2.25304 5.31064" />
      </g>
    </svg>
  );
}

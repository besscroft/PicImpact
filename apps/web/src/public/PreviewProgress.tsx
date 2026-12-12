import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from "@ui-sdk/solid/progress";
import { Show } from "solid-js";

export function PreviewProgress(props: { class: string; label: string; value: number | null }) {
  return (
    <Progress class={`preview-progress ${props.class}`} value={props.value}>
      <div class="preview-progress-label">
        <ProgressLabel>{props.label}</ProgressLabel>
        <Show when={props.value !== null}><ProgressValue /></Show>
      </div>
      <ProgressTrack><ProgressIndicator /></ProgressTrack>
    </Progress>
  );
}

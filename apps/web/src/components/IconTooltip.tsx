import { Button } from "@ui-sdk/solid/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/solid/tooltip";
import type { ComponentProps } from "solid-js";

type TriggerProps = ComponentProps<typeof TooltipTrigger>;

export function IconTooltip(props: {
  label: string;
  render: NonNullable<TriggerProps["render"]>;
  side?: ComponentProps<typeof TooltipContent>["side"];
  disabled?: boolean;
}) {
  return (
    <Tooltip type="label" disabled={props.disabled}>
      <TooltipTrigger render={props.render} />
      <TooltipContent side={props.side}>{props.label}</TooltipContent>
    </Tooltip>
  );
}

export function IconButton(props: Omit<ComponentProps<typeof Button>, "render"> & { "aria-label": string }) {
  return (
    <Tooltip type="label">
      <Button {...props} render={(button) => <TooltipTrigger {...button} />} />
      <TooltipContent>{props["aria-label"]}</TooltipContent>
    </Tooltip>
  );
}

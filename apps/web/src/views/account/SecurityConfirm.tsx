import type { JSX } from "@solidjs/web";
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/solid/alert-dialog";

import {
  btnDanger,
  btnOutline,
  dialogBackdropCls,
  dialogContentNarrowCls,
  dialogFooterCls,
  dialogHeadingCls,
  dialogTitleCls,
  metaCls,
} from "../../admin/shared";

export function SecurityConfirm(props: {
  title: string;
  description: string;
  action: string;
  actionIcon?: JSX.Element;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog
      defaultOpen
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.returnValue === "confirm") props.onConfirm();
        props.onClose();
      }}
    >
      <AlertDialogBackdrop class={dialogBackdropCls} />
      <AlertDialogContent class={dialogContentNarrowCls}>
        <header class={dialogHeadingCls}>
          <AlertDialogTitle class={dialogTitleCls}>{props.title}</AlertDialogTitle>
        </header>
        <AlertDialogDescription class={`m-0 px-5 py-5 ${metaCls}`}>
          {props.description}
        </AlertDialogDescription>
        <footer class={dialogFooterCls}>
          <AlertDialogClose class={btnOutline}>取消</AlertDialogClose>
          <AlertDialogClose class={btnDanger} value="confirm" data-animated-icon-trigger={props.actionIcon ? "" : undefined}>
            {props.actionIcon}
            {props.action}
          </AlertDialogClose>
        </footer>
      </AlertDialogContent>
    </AlertDialog>
  );
}

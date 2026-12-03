import { CircleAlert, CircleCheck, CircleX, Info, LoaderCircle } from "@lucide/solid";
import { Dynamic } from "@solidjs/web";
import { Toast, ToastAction, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/solid/toast";
import { Show, createEffect, createSignal } from "solid-js";

import { toast } from "../notifications";
import "./notifications.css";

const statusIcons = {
  default: Info,
  info: Info,
  success: CircleCheck,
  error: CircleX,
  warning: CircleAlert,
  loading: LoaderCircle,
};

export function Notifications() {
  const [away, setAway] = createSignal(false);

  createEffect(
    () => true,
    () => {
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      const syncAttention = () => setAway(document.hidden || !document.hasFocus());
      document.addEventListener("visibilitychange", syncAttention, options);
      window.addEventListener("blur", syncAttention, options);
      window.addEventListener("focus", syncAttention, options);
      syncAttention();
      return () => listeners.abort();
    },
  );

  return (
    <ToastRegion
      toaster={toast}
      class="picimpact-toasts"
      side="bottom"
      align="end"
      aria-label="通知"
      pendingAnnouncement="正在处理"
      data-away={away() ? "" : undefined}
    >
      {(item) => (
        <Toast class="picimpact-toast">
          <Dynamic component={statusIcons[item.type]} class="toast-icon" aria-hidden="true" />
          <div class="toast-copy">
            <ToastTitle />
            <ToastDescription />
          </div>
          <ToastAction data-variant="solid" />
          <Show
            when={Number.isFinite(item.duration) && item.duration > 0 ? `${item.version}` : undefined}
            keyed
          >
            {(version) => (
              <span
                class="toast-fuse"
                aria-hidden="true"
                data-version={version}
                style={{ "animation-duration": `${item.duration}ms` }}
              />
            )}
          </Show>
        </Toast>
      )}
    </ToastRegion>
  );
}

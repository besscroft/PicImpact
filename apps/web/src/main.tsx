import { render } from "@solidjs/web";

import App from "./App";
import { toast } from "./notifications";
import { applySiteConfig, fetchSiteConfig, injectUmami } from "./site";
import "./styles.css";
import "./glass.css";

const root = document.getElementById("app")!;
root.addEventListener("invalid", (event) => {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
  event.preventDefault();
  if (!field.form || Array.from(field.form.elements).find((element) => element.matches(":is(input, select, textarea):invalid")) !== field) return;
  field.focus();
  toast.error("请检查表单", { description: field.validationMessage });
}, true);
render(() => <App />, root);

// 启动时读取站点配置并应用标题 / favicon / Umami（失败时保留默认值）
void fetchSiteConfig().then((config) => {
  applySiteConfig(config);
  injectUmami(config);
});

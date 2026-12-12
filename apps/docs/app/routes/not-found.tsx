import { HomeLayout } from "fumadocs-ui/layouts/home";
import { baseOptions } from "@/lib/layout.shared";
import { DefaultNotFound } from "fumadocs-ui/layouts/home/not-found";

export function loader() {
  throw new Response("Not found", { status: 404 });
}

export default function NotFound({ lang = "zh-CN" }: { lang?: string }) {
  return (
    <HomeLayout {...baseOptions(lang)}>
      <title>{lang === "en" ? "Page not found | PicImpact" : "找不到页面 | PicImpact"}</title>
      <DefaultNotFound />
    </HomeLayout>
  );
}

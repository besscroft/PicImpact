import { redirect } from "react-router";
import { i18n, isDocsLocale } from "@/lib/i18n";
import { getDocsUrl } from "@/lib/shared";
import type { Route } from "./+types/home";

export function loader({ params }: Route.LoaderArgs) {
  const lang = params.lang ?? i18n.defaultLanguage;
  if (!isDocsLocale(lang)) throw new Response("Not found", { status: 404 });

  return redirect(getDocsUrl([], lang));
}

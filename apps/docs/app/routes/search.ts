import type { Route } from "./+types/search";
import { createFromSource } from "fumadocs-core/search/server";
import { source } from "@/lib/source";

let server: ReturnType<typeof createFromSource> | undefined;

export async function loader({ request }: Route.LoaderArgs) {
  if (server) return server.GET(request);

  const candidate = createFromSource(source, {
    localeMap: { "zh-CN": "multilingual", en: "english" },
  });
  await candidate.export();
  server ??= candidate;
  return candidate.GET(request);
}

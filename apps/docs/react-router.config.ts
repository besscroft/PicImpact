import type { Config } from "@react-router/dev/config";
import { glob } from "node:fs/promises";
import { getSlugs } from "fumadocs-core/source";
import { isDocsLocale } from "./app/lib/i18n";
import { getDocsUrl } from "./app/lib/shared";

export default {
  ssr: true,
  async prerender({ getStaticPaths }) {
    const paths: string[] = [];
    const excluded = ["/", "/api/search"];

    for (const path of getStaticPaths()) {
      if (!excluded.includes(path)) paths.push(path);
    }

    for await (const entry of glob("**/*.{md,mdx}", { cwd: "content/docs" })) {
      const [locale, ...segments] = entry.split(/[/\\]/);
      if (isDocsLocale(locale)) paths.push(getDocsUrl(getSlugs(segments.join("/")), locale));
    }

    return paths;
  },
} satisfies Config;

import type { Config } from "@react-router/dev/config";
import { glob } from "node:fs/promises";
import { getSlugs } from "fumadocs-core/source";
import { i18n, isDocsLocale } from "./app/lib/i18n";
import { getDocsUrl, getHomeUrl } from "./app/lib/shared";

export default {
  ssr: true,
  async prerender({ getStaticPaths }) {
    const paths = new Set(i18n.languages.map(getHomeUrl));

    for (const path of getStaticPaths()) {
      if (path !== "/api/search") paths.add(path);
    }

    for await (const entry of glob("**/*.{md,mdx}", { cwd: "content/docs" })) {
      const [locale, ...segments] = entry.split(/[/\\]/);
      if (isDocsLocale(locale)) paths.add(getDocsUrl(getSlugs(segments.join("/")), locale));
    }

    return [...paths];
  },
} satisfies Config;

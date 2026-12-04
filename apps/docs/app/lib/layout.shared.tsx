import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { appName, getHomeUrl, repositoryUrl } from "./shared";

export function baseOptions(locale: string): BaseLayoutProps {
  return {
    nav: {
      title: (
        <>
          <img src="/favicon.svg" width={24} height={24} alt="" />
          {appName}
        </>
      ),
      url: getHomeUrl(locale),
    },
    githubUrl: repositoryUrl,
  };
}

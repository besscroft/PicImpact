import { createGetUrl } from "fumadocs-core/source";
import { i18n } from "./i18n";

export const appName = "PicImpact";
export const docsRoute = "/docs";
export const getDocsUrl = createGetUrl(docsRoute, i18n);

export const repositoryUrl = "https://github.com/besscroft/PicImpact";

import { route, type RouteConfig } from "@react-router/dev/routes";

export default [
  route(":lang?", "routes/home.tsx"),
  route(":lang?/docs/*", "routes/docs.tsx"),
  route("api/search", "routes/search.ts"),

  route("*", "routes/not-found.tsx"),
  route("llms.txt", "routes/llms.txt.ts"),
  route("llms-full.txt", "routes/llms-full.txt.ts"),
  route("llms.mdx/docs/*", "routes/llms.mdx.ts", { id: "markdown-zh" }),
  route("llms.mdx/en/docs/*", "routes/llms.mdx.ts", { id: "markdown-en" }),
] satisfies RouteConfig;

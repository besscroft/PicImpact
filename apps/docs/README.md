# PicImpact Docs

This workspace is a Fumadocs site built with React Router in server-rendered mode. It does not need the PicImpact web application or its database to run.

From the repository root:

```sh
pnpm install
pnpm run docs:dev
```

Open `http://localhost:5174/docs` for Simplified Chinese or `http://localhost:5174/en/docs` for English. The language selector switches to the equivalent page in the other locale.

Keep matching page filenames in `content/docs/zh-CN/` and `content/docs/en/`, and update both `meta.json` files when adding a page to the sidebar. Use `/docs/...` for internal links in Chinese and `/en/docs/...` in English. Search is served locally at `/api/search` with separate indexes per language.

Run `pnpm run docs:typecheck` to check TypeScript and `pnpm run docs:test` to build and test the search API. For production, run `pnpm run docs:build` and then `pnpm run docs:start`.

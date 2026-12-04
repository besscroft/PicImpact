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

## Deploy the docs site to Cloudflare Workers

Create a separate Worker for the docs site and connect its Git repository in Workers Builds. In **Settings → Build**, use:

| Setting | Value |
| --- | --- |
| Worker name | `picimpact-docs` (must match `name` in `apps/docs/wrangler.toml`) |
| Production branch | `v4`, or another branch containing `apps/docs/wrangler.toml` |
| Root directory | `apps/docs` |
| Build command | `pnpm run build` |
| Deploy command | `pnpm run deploy:cloudflare` |

`docs:build` is a repository-root script, not a script in `apps/docs`. If Cloudflare reports `ERR_PNPM_NO_SCRIPT`, check the root directory and the Git branch and commit shown in the build. The `main` branch used for PicImpact v3 does not have the docs workspace.

For manual deployment from the repository root, run `pnpm run docs:build` and then `pnpm run docs:deploy:cloudflare`.

The docs Worker serves prerendered pages from `build/client` and handles runtime requests such as `/api/search`. It does not use the web application's PostgreSQL database or Hyperdrive binding.

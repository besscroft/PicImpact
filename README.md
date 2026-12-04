# PicImpact Monorepo

This repository is managed as a [Vite+](https://viteplus.dev/) monorepo.

## Applications

- `apps/web/`: the [PicImpact web application](apps/web/README.md).

Future applications should be created under `apps/`, and shared packages under
`packages/`.

## Workspace commands

```shell
pnpm install
pnpm run check
```

The root `vite.config.ts` contains the Vite+ workspace configuration. Use
`vp run` for workspace task orchestration when new applications or packages are
added.

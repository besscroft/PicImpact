# Web app notes

- This app uses Solid 2; use `createEffect(compute, effect)` rather than the Solid 1 `onMount` helper.
- Before changing UI SDK components, read `node_modules/@ui-sdk/solid/docs/llms.txt` and the specific component page.
- Import the shared UI SDK `toast` from `src/notifications.ts` for operation results, warnings, and validation errors. Keep confirmation dialogs, field descriptions, empty states, and progress indicators in context.
- Keep the shared Hono app runtime-neutral. Node-only serving belongs in `src/server/node.ts`; Worker entry belongs in `src/server/worker.ts`.

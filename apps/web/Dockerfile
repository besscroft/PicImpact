FROM node:24-bookworm-slim AS build

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY .npmrc .npmrc
COPY apps/web/package.json apps/web/package.json
COPY packages/utils/package.json packages/utils/package.json
RUN pnpm install --frozen-lockfile --filter @picimpact/web...

COPY . .
RUN pnpm --filter @picimpact/web run build

FROM node:24-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PICIMPACT_PROCESSING_INLINE=true
RUN corepack enable

COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/.npmrc .npmrc
COPY --from=build /app/apps/web/package.json apps/web/package.json
COPY --from=build /app/packages/utils/package.json packages/utils/package.json
RUN pnpm install --prod --frozen-lockfile --filter @picimpact/web...
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/apps/web/drizzle apps/web/drizzle

WORKDIR /app/apps/web
EXPOSE 8787
CMD ["sh", "-c", "node dist/server/migrate.js && exec node dist/server/server.js"]

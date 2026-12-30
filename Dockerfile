# syntax=docker/dockerfile:1

# Two images come out of this file: `api`, which also runs the worker and the database
# commands, and `web`. Neither contains build tools, sources or development packages.

FROM node:24-alpine AS packages
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo
# Downloads again only when the lockfile changes, not with every edit.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .

FROM packages AS build
RUN pnpm install --offline --frozen-lockfile
RUN pnpm --filter @darkstore/api build && STANDALONE=true pnpm --filter @darkstore/web build

# What the bundles import. Hoisted, because they no longer sit in the package that asked for it.
FROM packages AS api-packages
RUN rm -rf node_modules \
  && pnpm install --offline --frozen-lockfile --prod --config.shamefully-hoist=true \
    --filter "@darkstore/api..."

FROM node:24-alpine AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=api-packages /repo/node_modules ./node_modules
COPY --from=build /repo/packages/db/migrations ./migrations
COPY --from=build /repo/apps/api/dist ./dist
USER node
CMD ["node", "--enable-source-maps", "dist/server.js"]

FROM node:24-alpine AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
USER node
CMD ["node", "apps/web/server.js"]

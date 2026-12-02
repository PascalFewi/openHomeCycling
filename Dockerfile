# syntax=docker/dockerfile:1
#
# openHomeCycling server with the web app, for x86-64 and ARM64.
#
#   docker run -d --name openhomecycling -p 3000:3000 -v ohc-data:/data \
#     --restart unless-stopped ghcr.io/pascalfewi/openhomecycling
#
# The build stage runs on the build machine's own architecture: its output is plain
# JavaScript, the same for every platform. The server needs no native add-ons (SQLite and
# Argon2 are built into Node), so the final image is just Node and two folders.

# The road dataset for free riding and route planning, pinned in dataset.json and checked by
# its hash. A stage of its own, so it is downloaded again only when the pinned release changes.
FROM --platform=$BUILDPLATFORM node:26-slim AS roads
WORKDIR /src
COPY tools/swiss-data/dataset.json tools/swiss-data/fetch-dataset.ts tools/swiss-data/
RUN node tools/swiss-data/fetch-dataset.ts /roads

FROM --platform=$BUILDPLATFORM node:26-slim AS build
WORKDIR /src
RUN npm install --global pnpm@12.25.1
COPY . .
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile
RUN pnpm --filter @ohc/web build && pnpm --filter @ohc/server build

FROM node:26-slim
ARG OHC_VERSION=dev
ENV NODE_ENV=production \
    OHC_VERSION=$OHC_VERSION \
    OHC_DATA_DIR=/data \
    OHC_WEB_DIR=/app/web \
    PORT=3000
WORKDIR /app
COPY --from=build /src/apps/server/dist/server.js /src/apps/server/dist/server.js.map ./
COPY --from=build /src/apps/web/dist ./web
COPY --from=roads /roads ./web/roads
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch(`http://localhost:${process.env.PORT}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "--enable-source-maps", "server.js"]

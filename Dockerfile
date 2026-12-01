# syntax=docker/dockerfile:1.7
# Purpose: Multi-arch (linux/amd64, linux/arm64) production image for the dashboard.
# Build:   docker buildx build --platform linux/amd64,linux/arm64 -t calomir .
# Every dependency comes from the public npm registry; no credentials are needed.

FROM node:24-bookworm-slim AS build
# better-sqlite3 compiles from source during npm ci; the toolchain stays in this stage only.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json vite.config.ts vite.widgets.config.ts ./
COPY src ./src
COPY frontend ./frontend
COPY widget-sdk ./widget-sdk
COPY widgets ./widgets
COPY migrations ./migrations
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS runtime
LABEL org.opencontainers.image.source="https://github.com/Shalar/Calomir" \
      org.opencontainers.image.description="Self-hosted dashboard with single sign-on, group permissions, a live menu and sandboxed widgets." \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    WEB_ROOT=/app/dist/web \
    MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 CMD ["node", "dist/server/healthcheck.js"]
CMD ["node", "dist/server/main.js"]

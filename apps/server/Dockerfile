# Build context is the repo root (workspace install needs the root
# manifests). Build from the repo root:
#   docker build -f apps/server/Dockerfile .
# Fly does the same via fly.toml at the repo root.

FROM oven/bun:1.4.5 AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/server/package.json ./apps/server/package.json
COPY packages/shared/package.json ./packages/shared/package.json
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.4.5 AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=8080
COPY --from=deps /app ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/server/src ./apps/server/src
COPY apps/server/drizzle ./apps/server/drizzle
COPY apps/server/drizzle.config.ts ./apps/server/drizzle.config.ts
COPY packages/shared ./packages/shared
WORKDIR /app/apps/server
EXPOSE 8080
USER bun
CMD ["bun", "run", "src/index.ts"]

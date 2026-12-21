# syntax=docker/dockerfile:1
# Offline-ready runtime image for foliover (Bun + Hono + PostgreSQL 17 client tools)
FROM oven/bun:1-debian AS base

WORKDIR /app

# Install postgresql-client-17 (matching pgvector/pgvector:pg17 server major version) & curl for HEALTHCHECK
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      gnupg \
      lsb-release \
    && install -d /usr/share/postgresql-common/pgdg \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg \
    && . /etc/os-release \
    && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.gpg] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM deps AS builder
COPY . .
RUN bun run build

FROM base AS runtime
WORKDIR /app

# 监听端口不在这里写默认值：packages/infrastructure/src/env.ts 的 PORT 已兜底 3000，
# 运行时由编排的 environment.PORT（${PORT:-3000}）注入，健康检查也读同一个变量。
ENV NODE_ENV=production \
    DB_DRIVER=postgres \
    SERVE_STATIC=true \
    EMBEDDED_WORKER=false

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY package.json bun.lock ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts

RUN mkdir -p /data/foliover/artifacts /data/foliover/backups /data/foliover/logs \
    && chown -R bun:bun /data/foliover

USER bun

# EXPOSE 只是镜像元数据，实际监听端口以运行时 PORT 为准（默认 3000）
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/api/v1/healthz" || exit 1

CMD ["bun", "run", "apps/api/src/index.ts"]

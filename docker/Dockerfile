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

ENV NODE_ENV=production \
    PORT=3000 \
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

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/v1/healthz || exit 1

CMD ["bun", "run", "apps/api/src/index.ts"]

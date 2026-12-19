# syntax=docker/dockerfile:1.7
# Team Portal — web (Next.js standalone). Build: docker build -f docker/web.Dockerfile .
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@11.9.0 --activate

FROM base AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM base AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Next copies .env/.env.production into .next/standalone (the runner image) and loads it at
# runtime: refuse to build with any env file in the context (.dockerignore excludes them).
RUN for f in .env .env.production .env.local .env.production.local; do if [ -e "$f" ]; then echo "refusing to build: $f is in the build context" >&2; exit 1; fi; done
# Product name baked into the client bundle (src/config/brand.ts); the server also reads APP_NAME at runtime.
ARG APP_NAME="Team Portal"
ENV NODE_ENV=production APP_NAME=$APP_NAME
RUN pnpm build \
 && for f in .next/standalone/.env .next/standalone/.env.production; do if [ -e "$f" ]; then echo "refusing to ship $f" >&2; exit 1; fi; done

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 KW_PROCESS=web
RUN groupadd --system --gid 1001 portal && useradd --system --uid 1001 --gid portal portal
COPY --from=build --chown=portal:portal /app/.next/standalone ./
COPY --from=build --chown=portal:portal /app/.next/static ./.next/static
COPY --from=build --chown=portal:portal /app/public ./public
USER portal
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

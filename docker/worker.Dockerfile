# syntax=docker/dockerfile:1.7
# Team Portal — worker (pg-boss jobs, outbox dispatcher, Chromium PDF rendering,
# AI calls, vault decryption). Also used for the one-off migrate job (db:migrate + db:roles).
FROM node:24-bookworm-slim
# pnpm is fetched ONCE at build time into a world-readable corepack home, so the non-root
# runtime user never downloads it (and containers start without registry access).
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_HOME=/opt/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CHROME_PATH=/usr/bin/chromium KW_PROCESS=worker NODE_ENV=production
RUN corepack enable \
 && corepack prepare pnpm@11.9.0 --activate \
 && chmod -R a+rX /opt/corepack \
 && apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-noto-core fonts-noto-color-emoji fontconfig ca-certificates dumb-init \
 && apt-get clean
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
# Secrets never ship in an image (.dockerignore excludes .env*; this is the backstop).
RUN for f in .env .env.production .env.local .env.production.local; do if [ -e "$f" ]; then echo "refusing to build: $f is in the build context" >&2; exit 1; fi; done
# Bundled fonts available to Chromium for PDF rendering.
RUN mkdir -p /usr/share/fonts/portal && cp public/fonts/*.ttf /usr/share/fonts/portal/ && fc-cache -f
RUN groupadd --system --gid 1001 portal && useradd --system --uid 1001 --gid portal --create-home portal && chown -R portal:portal /app
USER portal
ENTRYPOINT ["dumb-init", "--"]
# Run the worker directly with node (no pnpm at runtime); KW_PROCESS=worker is set above.
CMD ["node", "node_modules/tsx/dist/cli.mjs", "--import", "./scripts/node-hooks.mjs", "src/worker/index.ts"]

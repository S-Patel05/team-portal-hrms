# Deployment

**Purpose:** run Team Portal for real users.
**Who uses it:** whoever operates the server.

This guide is the short path. The [deployment reference](../deployment.md) has every detail (database roles, demo hostname, restore drills, upgrades).

## What you are deploying

| Part | What it does |
|---|---|
| **web** | The Next.js standalone server |
| **worker** | A long-running Node process: background jobs, cron, PDF rendering with Chromium, AI calls, vault decryption |
| **PostgreSQL 18** | Two roles: the app role and a separate pricing role |
| **Object storage** | Private S3, Cloudflare R2 or MinIO bucket |

## Option A: one server or VPS with Docker Compose

1. **Create the env file outside the repository.**

   ```bash
   sudo install -d -m 700 /etc/portal
   sudo $EDITOR /etc/portal/portal.env      # chmod 600; never commit it
   ```

   Fill in the variables from the [configuration reference](../configuration.md), including `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `PRICING_DB_PASSWORD` and `MINIO_ROOT_PASSWORD`. Compose sets `NODE_ENV=production` and `STORAGE_DRIVER=s3`.

2. **Build and start.**

   ```bash
   docker compose --env-file /etc/portal/portal.env up -d --build
   ```

   The stack runs `postgres`, `minio` (+ `minio-init`), a one-shot `migrate` job (migrations, triggers and database roles), `web` (bound to `127.0.0.1:3000`) and `worker` (with Chromium and fonts; the only service given `VAULT_PRIVATE_KEYS`).

3. **Set up the organisation once** with the `SETUP_*` variables. See [Production setup](production-setup.md) and the Compose command in the [deployment reference](../deployment.md#3-set-up-the-organisation-once).

4. **Put a reverse proxy in front** for TLS. `docker/Caddyfile.example` is a starting point. The proxy must overwrite `X-Forwarded-For`, must not buffer Server-Sent Events, and `TRUSTED_PROXY_HOPS` must equal the number of proxies (Compose defaults to `1`).

5. **Add the demo hostname.** Point a second DNS name (for example `demos.example.com`) at the same server, add a second proxy site to the same `web` service, and set `DEMO_ORIGIN=https://demos.example.com`. The app refuses to start if `DEMO_ORIGIN` shares a hostname with `APP_URL`.

## Option B: Vercel + Neon (or another managed Postgres) + S3/R2

1. Create the database and run `pnpm db:migrate` and `pnpm db:roles` once from a trusted machine with the owner connection (`APP_DB_PASSWORD` and `PRICING_DB_PASSWORD` set). Use the resulting role connections for `DATABASE_URL` and `PRICING_DATABASE_URL`.
2. Create a private S3 or R2 bucket; set `STORAGE_DRIVER=s3` and the `S3_*` variables.
3. Import the repository into Vercel and set the web app's variables. Give it `VAULT_PUBLIC_KEYS` but **not** `VAULT_PRIVATE_KEYS`.
4. Run the **worker** on a small always-on VM or container (`docker/worker.Dockerfile`), with the same variables plus `VAULT_PRIVATE_KEYS` and `CHROME_PATH`. It cannot run as a serverless function.
5. Run `pnpm db:setup:production` once (owner connection).
6. Add a second domain for `DEMO_ORIGIN` on the same Vercel project.

Limits: realtime needs a direct (non-pooled) connection, otherwise pages poll about every 20 seconds; uploads pass through the web app, so Vercel's 4.5 MB request-body limit caps upload size.

## Backups

Back up three things and keep copies off the host:

1. **Postgres** (schemas `public`, `pricing`, `pgboss`) with a nightly `pg_dump`.
2. **Object storage** (slips, payroll evidence, documents, exports).
3. **Keys**: the env file, above all the `VAULT_*` keys and `BETTER_AUTH_SECRET`. Store them separately from data backups.

Test a restore regularly; the [deployment reference](../deployment.md#backups-and-restore) has the commands.

## Upgrading

Back up, pull the new version, read the [changelog](../../CHANGELOG.md), then `docker compose --env-file /etc/portal/portal.env up -d --build`. The `migrate` job runs before `web` and `worker` start.

# Deployment

Team Portal needs four things in production:

- the **web** app (Next.js standalone server);
- the **worker** (a long-running Node process: background jobs, cron, PDF rendering with Chromium, AI calls, vault decryption);
- **PostgreSQL 18** with two roles (app and pricing);
- **private object storage** (S3, Cloudflare R2 or MinIO).

Host names below (`portal.example.com`, `demos.example.com`) are placeholders: use your own.

## Option A: one server with Docker Compose

`docker-compose.yml` runs:

| Service | What it does |
|---|---|
| `postgres` | PostgreSQL 18 (volume `pgdata`) |
| `minio` + `minio-init` | S3-compatible private storage (volume `miniodata`) and bucket creation |
| `migrate` | One-shot: applies migrations and raw SQL triggers, then creates the app and pricing roles (`pnpm db:roles`) |
| `web` | Next.js standalone, bound to `127.0.0.1:3000` |
| `worker` | Jobs and cron, with Chromium and the bundled fonts; the only service that receives `VAULT_PRIVATE_KEYS` |

### 1. Create the env file outside the repository

```bash
sudo install -d -m 700 /etc/portal
sudo $EDITOR /etc/portal/portal.env      # chmod 600; never commit it, never copy it into the repo
```

Fill in every variable from [configuration.md](configuration.md): at least `APP_URL`, `DEMO_ORIGIN`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_WORKSPACE_DOMAIN`, `VAULT_KEY_ID`, `VAULT_PUBLIC_KEYS`, `VAULT_PRIVATE_KEYS`, the SMTP or Resend settings, `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `PRICING_DB_PASSWORD` and `MINIO_ROOT_PASSWORD`. Compose sets `NODE_ENV=production` and `STORAGE_DRIVER=s3`; leave `DEV_LOGIN` unset.

`.dockerignore` excludes every `.env*` file and both Dockerfiles refuse to build if one is present: Next.js copies `.env` / `.env.production` into its standalone output, so an env file in the build context would ship every secret inside the web image.

### 2. Build and start

```bash
docker compose --env-file /etc/portal/portal.env up -d --build
```

### 3. Set up the organisation once

```bash
docker compose --env-file /etc/portal/portal.env run --rm \
  -e SETUP_ORG_NAME="Example Co" -e SETUP_ORG_DOMAIN=example.com \
  -e SETUP_OWNER_EMAIL=owner@example.com -e SETUP_OWNER_NAME="Alex Rivera" \
  migrate node node_modules/tsx/dist/cli.mjs --import ./scripts/node-hooks.mjs scripts/setup-production.ts
```

(Or put the `SETUP_*` values in the env file.) It runs as the database owner and needs storage up. It is idempotent and refuses a database that contains demo data. Never run `pnpm db:seed` against production.

### 4. First sign-in

Sign in with Google as the Owner, then as each other Super Admin. Then open **Admin → AI & vault** to add AI provider keys, and **Settings** to finish company details, zones, currencies, leave policies and holidays.

### Reverse proxy (TLS, client IPs)

Put Caddy or Traefik in front of `web`; `docker/Caddyfile.example` is a ready starting point.

- The proxy must **overwrite** (or append to) `X-Forwarded-For` with the address it saw, never pass a client-supplied value through. Rate limits (sign-in, share codes) and the audit trail key on it.
- Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the app (compose defaults to `1`).
- Do not buffer Server-Sent Events (`flush_interval -1` in Caddy).
- The app sends a nonce-based Content-Security-Policy and, in production, HSTS. Serve over HTTPS only.

### Separate demo hostname

Interactive demos are served from `DEMO_ORIGIN` so their scripts cannot read the portal's session cookie:

1. Add a DNS record for the demo host (e.g. `demos.example.com`) pointing at the same server.
2. Add a second site block in the proxy that forwards to the same `web` service (see the Caddyfile example).
3. Set `DEMO_ORIGIN=https://demos.example.com`. Set `DEMO_TRUST_FORWARDED_HOST=1` only if the proxy sets `X-Forwarded-Host` itself.

The app refuses to start when `DEMO_ORIGIN` shares a hostname with `APP_URL`.

### Database roles

`migrate` connects as the owner (`POSTGRES_USER`, or `MIGRATE_DATABASE_URL`) and creates:

- `app_rw` (password `APP_DB_PASSWORD`): no rights on schema `pricing`, no `UPDATE`/`DELETE` on the audit log, owns the `pgboss` schema;
- `pricing_rw` (password `PRICING_DB_PASSWORD`): used only by the pricing module.

`web` and `worker` connect as these roles and refuse to start in production when `PRICING_DATABASE_URL` is missing or the app role can use schema `pricing`. Use URL-safe passwords (letters and digits).

## Option B: Vercel + Neon (or another managed Postgres) + S3/R2

1. Create a Postgres database (Neon, Supabase used as plain Postgres, RDS, ...). Create the two roles by running `pnpm db:migrate` and `pnpm db:roles` once from a trusted machine with the owner connection (`APP_DB_PASSWORD` and `PRICING_DB_PASSWORD` set), then use the role connections for `DATABASE_URL` and `PRICING_DATABASE_URL`.
2. Create a private bucket on S3 or R2 and set `STORAGE_DRIVER=s3`, `S3_ENDPOINT` (R2), `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.
3. Import the repository into Vercel and set the environment variables for the web app. Give the web app `VAULT_PUBLIC_KEYS` but **not** `VAULT_PRIVATE_KEYS`.
4. Run the **worker** somewhere it can stay up: a small VM or container service using `docker/worker.Dockerfile`, with the same variables plus `VAULT_PRIVATE_KEYS` and `CHROME_PATH`. The worker cannot run as a serverless function.
5. Run `pnpm db:setup:production` once against the database (owner connection).
6. Add a second domain for `DEMO_ORIGIN` pointing at the same Vercel project.

Notes:

- Realtime uses Postgres `LISTEN/NOTIFY`, which needs a direct (non-pooled) connection. Through a transaction pooler, pages fall back to polling every ~20 seconds. Long-lived SSE responses are also bounded by the platform's function duration; clients reconnect automatically.
- Uploads pass through the web app (`fileFromFormData`), so the platform's request-body limit (4.5 MB on Vercel) caps upload size. Use Option A if you need larger files.

## Backups and restore

Back up three things, keep copies **off the host**, and test a restore regularly.

| What | Where | Why |
|---|---|---|
| Postgres | `pgdata` volume (schemas `public`, `pricing`, `pgboss`) | people, payroll and evidence, ledgers, the audit log, specs, proposals, prices |
| Object storage | `miniodata` volume or your bucket | salary slips, payroll evidence, documents, exports |
| Keys | the env file | `VAULT_*` keys (encrypted provider keys and payout details are unreadable without them), `BETTER_AUTH_SECRET`, role passwords |

Nightly (cron on the host, from the directory holding `docker-compose.yml`):

```bash
docker compose --env-file /etc/portal/portal.env exec -T postgres \
  pg_dump -U "${POSTGRES_USER:-kw}" -Fc "${POSTGRES_DB:-portal}" > "backups/portal-$(date +%F).dump"
docker compose --env-file /etc/portal/portal.env run --rm -v "$PWD/backups/objects:/backup" --entrypoint sh minio-init -c \
  'mc alias set store http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc mirror --overwrite "store/$S3_BUCKET" /backup'
# then copy backups/ off the host (restic, rclone, ...) with your retention policy
```

Keep an offline copy of the env file (above all the vault keys) **separately** from the data backups: a dump without the private vault keys cannot decrypt secrets, and leaking both together exposes everything.

Restore (also the drill, on a scratch host):

1. `docker compose stop web worker` (leave `postgres` and `minio` running).
2. `docker compose exec -T postgres pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner < portal-YYYY-MM-DD.dump`
3. `docker compose run --rm migrate` to re-apply migrations, triggers and role grants.
4. Restore the bucket with the same `minio-init` one-off and `mc mirror --overwrite /backup "store/$S3_BUCKET"`.
5. Restore the env file (same `VAULT_*` keys and `BETTER_AUTH_SECRET`), then `docker compose up -d web worker`.
6. Check: sign in, open a published salary slip and an export, and confirm the audit log shows the last entries before the backup.

## Upgrading

1. Pull the new version and read the release notes.
2. Back up (above).
3. `docker compose --env-file /etc/portal/portal.env up -d --build`: `migrate` runs before `web` and `worker` start.
4. Restart the worker whenever env values change; it reads them only at start.

**Keep your stack's names stable.** Docker volume names are prefixed with the Compose project name (`team-portal` by default), and the stack's defaults are `POSTGRES_DB=portal`, `MINIO_ROOT_USER=portal` and `S3_BUCKET=portal-private`. If your deployment was created with different values, pin them in the env file before upgrading, or Compose will start with new, empty volumes:

```bash
COMPOSE_PROJECT_NAME=<your existing project name>
POSTGRES_DB=<your existing database>
MINIO_ROOT_USER=<your existing MinIO user>
S3_BUCKET=<your existing bucket>
```

Check with `docker volume ls` that the volumes in use are the ones holding your data.

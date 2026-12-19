# Configuration

Team Portal is configured in two places:

1. **Environment variables** for the deployment: URLs, database, sign-in, email, storage, keys. They are validated at start-up in `src/platform/env.ts`; a missing or malformed required value stops the process with a message naming it.
2. **In-app settings** for the organisation: what people see and edit (company name, logo, zones, currencies, policies).

Nothing about a particular company is hard-coded. A deployment for any company works purely through these two layers.

## In-app organisation settings

Edited by Admins and Super Admins under **Settings** (and the **Launch** hub on a new installation):

| Setting | Where | Notes |
|---|---|---|
| Company name, legal name, tagline | Settings → Company | Used in the app shell, emails, PDFs, DOCX, salary slips and share pages |
| Logo and brand kit (mark, signature, seal, letterhead) | Settings → Brand kit | Overrides the neutral default logo in `public/brand/` |
| Proposal "Why choose us" and "How we deliver" text | Admin → Brand kit | Your own words on every proposal; empty uses neutral default text. Document numbers are `DOC-SRS-…`, `DOC-PRP-…` (prefix in `src/config/brand.ts`) |
| Domain, address, contact details | Settings → Company | Shown on documents and slips |
| Time zones | Settings → Company → Work week and time zones | An ordered list you build from every IANA zone (search by city, zone id or UTC offset), each with an optional label such as "London office". At least one; one is the **company default** and each can be shown in the top-bar clock (up to 4 inline, the rest in a "+N" menu). No zone is assumed: until you choose, days count in UTC and the Launch hub asks you to pick them (your browser's zone is offered as a suggestion). See [Time zones](#time-zones). |
| Base currency and optional payout currency | Settings → Payroll | Base (contract) currency defaults to USD and is also the reporting currency of the cash book, costs and dashboards. A payout currency enables the cross-border flow: record what was sent, what arrived and the effective rate, with proof of transfer. Without one, each payroll run needs only a "funds ready" confirmation with proof. |
| Leave types and policies, holiday calendars | Settings → Leave, Holidays | Production setup creates standard leave types marked "review before launch"; holidays are added for your country |
| Shift templates, earning and deduction catalogue, expense categories, chart of accounts | Settings | Created with sensible defaults by production setup |
| Email sender and test | Settings → Company → Email | Verify the connection and send a test to yourself |
| AI providers, models, budgets | Admin → AI & vault | API keys live in the encrypted vault, not in environment variables |

## Time zones

- **Company zones** (Settings): an ordered list of IANA zones with optional labels. Exactly one is the company default: it counts "today" for the books, payroll dates, leave accruals and company-wide scheduled jobs, and new people start in it. Reorder with the arrow buttons; removing the default makes the next zone the default.
- **Top-bar clock**: your own zone first, then every company zone with "Clock" on. Four show inline; more open from a "+N" button.
- **Each person's work zone** (People → edit, or the person's own profile when "Time zone" is self-editable): attendance work dates, late and early checks, EOD reports, leave days and reminders all use it, so a team spread over several zones each counts their own day. Shift templates keep their own anchor zone.
- **DST**: offsets are read from the time zone database at the moment they are used, so a zone with daylight saving moves by an hour against one without it twice a year; stored business days never change afterwards.
- **Upgrading** from a version with a primary and second zone: migration `0026` turns them into the list (primary = default, both on the clock).

## Environment variables

Copy `.env.example` to `.env.local` for development. In production, keep the env file **outside** the repository and outside any Docker build context (for example `/etc/portal/portal.env`, mode `600`).

### Product and URLs

| Variable | Default | Notes |
|---|---|---|
| `APP_NAME` | `Team Portal` | Product name in the browser title, emails and the extension |
| `APP_URL` | `http://localhost:3000` | The exact origin people use |
| `BETTER_AUTH_URL` | `APP_URL` | Set to the same value as `APP_URL` |
| `DEMO_ORIGIN` | `http://demos.localhost:3000` | Origin for sandboxed demos. Its **hostname** must differ from `APP_URL`'s (cookies are shared across ports) |
| `DEMO_TRUST_FORWARDED_HOST` | off | `1` only behind a proxy that sets `X-Forwarded-Host` itself |
| `TRUSTED_PROXY_HOPS` | `0` (`1` in docker-compose) | Number of reverse proxies in front of the app; used to read the client IP from `X-Forwarded-For` |
| `LOG_LEVEL` | `info` | `trace` … `fatal`, or `silent` |

### Database

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | `postgres://kw:kw@localhost:5433/kw_main` | Main app connection. In production, the app role (no rights on schema `pricing`) |
| `PRICING_DATABASE_URL` | — | Pricing role connection. Required in production; may equal `DATABASE_URL` in development |
| `DATABASE_POOL_MAX` | `10` | Pool size per process |
| `TEST_DATABASE_URL` | — | Tests only: the server where throwaway `kw_test_*` databases are created (never port 5432 on localhost) |

### Sign-in

| Variable | Default | Notes |
|---|---|---|
| `BETTER_AUTH_SECRET` | dev-only value | Required in production: `openssl rand -base64 32` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | — | Google OAuth client (see [Google sign-in](guides/google-sign-in.md)) |
| `GOOGLE_WORKSPACE_DOMAIN` | — | Your Google Workspace domain, e.g. `example.com`. Workspace sign-ins must carry this `hd` claim |
| `BOOTSTRAP_SUPER_ADMIN_EMAILS` | — | Fallback for a database set up without `pnpm db:setup:production`: comma-separated Workspace addresses; the first becomes the Owner. Remove after first sign-in |
| `BOOTSTRAP_SUPER_ADMIN_EMAIL` | — | Single-address alias of the above |
| `DEV_LOGIN` | off | `1` lists the seeded people on `/sign-in`. Development only; refused in production |

### Production setup (`pnpm db:setup:production`)

| Variable | Required | Notes |
|---|---|---|
| `SETUP_ORG_NAME` | yes | Company name |
| `SETUP_ORG_DOMAIN` | yes | Company domain |
| `SETUP_OWNER_EMAIL` | yes | The Owner's work email (first Super Admin) |
| `SETUP_OWNER_NAME` | yes | The Owner's display name |
| `SETUP_OWNER_LEGAL_NAME` | no | Legal name for payroll documents; defaults to the display name and is marked "verify" |
| `SETUP_SUPERADMIN_EMAILS` | no | More Super Admins: `Name <email>, Name <email>` |
| `SETUP_OWNER_TITLE` | no | The Owner's job title (default `Owner`) |
| `SETUP_ORG_LEGAL_NAME` | no | Company legal name (default `SETUP_ORG_NAME`) |
| `SETUP_TIME_ZONES` | no | The company's time zones, comma-separated IANA ids, e.g. `Europe/London, America/New_York`. The first is the company default and everyone created by setup starts in it. Unset: UTC, and the Launch hub asks for the zones. `SETUP_TIMEZONE` (one zone) is still read when `SETUP_TIME_ZONES` is unset |
| `SETUP_SECOND_TIMEZONE` | no | Older form: one extra zone appended to the list (prefer `SETUP_TIME_ZONES`) |
| `SETUP_BASE_CURRENCY` | no | Base (contract) currency (default `USD`) |
| `SETUP_PAYOUT_CURRENCY` | no | Payout currency for cross-border payroll; unset = staff are paid in the base currency |
| `SETUP_HOLIDAY_CALENDARS` | no | Sample holiday calendars: `US` (default), `PK`, `US,PK` or `none` |

### Email

| Variable | Default | Notes |
|---|---|---|
| `EMAIL_DRIVER` | `auto` | `auto`, `smtp`, `resend` or `log`. `auto` picks SMTP when a user and password resolve, else Resend, else log. Outside production `auto` always logs |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` | `smtp.gmail.com` / `465` / on for 465 | Port 587 uses STARTTLS |
| `SMTP_USER` (alias `GMAIL_USER`) | — | Sending mailbox. Do not name it `USER` (your shell already sets that) |
| `SMTP_PASS` (alias `GOOGLE_APP_PASS`) | — | Password or app password; spaces are removed |
| `RESEND_API_KEY` | — | Use Resend instead of SMTP |
| `EMAIL_FROM` | the SMTP user | `Name <address>` or a bare address |
| `EMAIL_FROM_NAME` | `APP_NAME` | Display name when `EMAIL_FROM` has none |
| `EMAIL_REPLY_TO` | — | Optional |
| `EMAIL_DEV_ALLOWLIST` | — | Development only: exact addresses (preferred) or `@domain` entries that may receive real email when `EMAIL_DRIVER` is set explicitly. The seed domain and `GOOGLE_WORKSPACE_DOMAIN` are ignored as domain entries |

Run `pnpm email:verify` to test the connection without sending anything.

### AI

| Variable | Default | Notes |
|---|---|---|
| `AI_PROVIDER` | `fake` | `fake` runs the engine offline with simulated output. `anthropic`, `openai`, `gemini` or `xai` turns on the credential chain (Anthropic, OpenAI, Gemini, xAI keys added in Admin → AI & vault) |
| `AI_DEFAULT_MODEL` | `claude-opus-5-5` | Default model when a task has no mapping |
| `AI_COMPATIBLE_ENDPOINTS` | off | `1` allows "OpenAI-compatible" and "Anthropic-compatible" credentials with an admin-set base URL (corporate proxies) |

### Vault

| Variable | Default | Notes |
|---|---|---|
| `VAULT_KEY_ID` | `dev1` | Current key id |
| `VAULT_PUBLIC_KEYS` | — | JSON map `{ "<kid>": "<base64 SPKI>" }`. Web and worker |
| `VAULT_PRIVATE_KEYS` | — | JSON map `{ "<kid>": "<base64 PKCS#8>" }`. **Worker only** in production |

`pnpm keys:dev --write` generates a development pair into `.env.local`. Generate production keys the same way on a trusted machine and store an offline copy separately from backups.

### Storage

| Variable | Default | Notes |
|---|---|---|
| `STORAGE_DRIVER` | `local` | `local` (development) or `s3` |
| `STORAGE_LOCAL_DIR` | `.data/storage` | For the local driver |
| `S3_ENDPOINT` | — | Leave empty for AWS S3; set for R2 or MinIO |
| `S3_REGION` | `auto` | |
| `S3_BUCKET` | `portal-private` | Keep the bucket private |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | — | |
| `S3_FORCE_PATH_STYLE` | off | `1` for MinIO |

### PDF rendering

| Variable | Default | Notes |
|---|---|---|
| `CHROME_PATH` | macOS Chrome path | Chromium or Chrome executable used by the worker (`/usr/bin/chromium` in the Docker image) |

### Web Push (optional)

| Variable | Notes |
|---|---|
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Generate with `pnpm push:keys`; both app and worker need them |
| `VAPID_SUBJECT` | A contact for push services: `mailto:ops@example.com` or an `https://` URL |

### Chrome extension

| Variable | Notes |
|---|---|
| `EXTENSION_IDS` | Extension ids allowed to connect (comma- or space-separated). Empty = the extension cannot connect |
| `EXT_ALLOW_DEV_ID` | `1` lets a non-local production deployment accept the public development id. Staging only |

Extension build-time variable: `WXT_PORTAL_URL` (the portal the production extension build talks to).

### docker-compose only

| Variable | Notes |
|---|---|
| `POSTGRES_PASSWORD` | Database owner password (used only by the `migrate` job) |
| `APP_DB_PASSWORD`, `PRICING_DB_PASSWORD` | Passwords for the app and pricing roles created by `migrate`; use URL-safe characters |
| `MINIO_ROOT_PASSWORD` | MinIO root password (also the S3 secret inside the stack) |
| `POSTGRES_USER`, `POSTGRES_DB`, `MINIO_ROOT_USER` | Optional overrides (defaults `kw`, `portal`, `portal`) |
| `MIGRATE_DATABASE_URL` | Optional: owner connection for an external database |

## `.env.example` template

The committed `.env.example` should match this block (placeholders only):

```bash
# ---- Product and URLs ----
APP_NAME="Team Portal"
APP_URL=http://localhost:3000
BETTER_AUTH_URL=http://localhost:3000
# Must use a different hostname from APP_URL (demos.localhost resolves to this machine).
DEMO_ORIGIN=http://demos.localhost:3000
DEMO_TRUST_FORWARDED_HOST=
TRUSTED_PROXY_HOPS=0
LOG_LEVEL=info

# ---- Database (Postgres 18 on port 5433 in development) ----
DATABASE_URL=postgres://kw:kw@localhost:5433/portal_dev
PRICING_DATABASE_URL=postgres://kw:kw@localhost:5433/portal_dev
DATABASE_POOL_MAX=10

# ---- Sign-in ----
# Required in production (unset = an insecure development default): openssl rand -base64 32
# BETTER_AUTH_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_WORKSPACE_DOMAIN=example.com
# Fallback only (prefer pnpm db:setup:production): first address becomes the Owner.
BOOTSTRAP_SUPER_ADMIN_EMAILS=
# Development only: lists the seeded demo people on /sign-in.
DEV_LOGIN=1

# ---- Production setup (pnpm db:setup:production) ----
# Only read by that command; leave unset in development. Example values:
# SETUP_ORG_NAME="Example Co"
# SETUP_ORG_DOMAIN=example.com
# SETUP_OWNER_EMAIL=owner@example.com
# SETUP_OWNER_NAME="Alex Rivera"
# SETUP_OWNER_LEGAL_NAME="Alexandra Rivera"
# More Super Admins: "Name <email>, Name <email>"
# SETUP_SUPERADMIN_EMAILS="Sam Lee <sam@example.com>"
# Optional (also editable later in Settings):
# SETUP_TIME_ZONES="America/New_York, Europe/London"   # first = company default; unset = UTC + Launch hub prompt
# SETUP_BASE_CURRENCY=USD
# SETUP_PAYOUT_CURRENCY=
# SETUP_HOLIDAY_CALENDARS=US

# ---- Email ----
EMAIL_DRIVER=auto
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=
SMTP_USER=
SMTP_PASS=
RESEND_API_KEY=
EMAIL_FROM=
EMAIL_FROM_NAME=
EMAIL_REPLY_TO=
# Development only: exact addresses that may receive real email.
EMAIL_DEV_ALLOWLIST=

# ---- AI ----
# fake = offline simulated engine. Provider keys go in Admin -> AI & vault, not here.
AI_PROVIDER=fake
AI_DEFAULT_MODEL=claude-opus-5-5
AI_COMPATIBLE_ENDPOINTS=

# ---- Vault (pnpm keys:dev --write fills these for development) ----
VAULT_KEY_ID=dev1
VAULT_PUBLIC_KEYS=
VAULT_PRIVATE_KEYS=

# ---- Storage ----
STORAGE_DRIVER=local
STORAGE_LOCAL_DIR=.data/storage
S3_ENDPOINT=
S3_REGION=auto
S3_BUCKET=portal-private
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_FORCE_PATH_STYLE=

# ---- PDF rendering ----
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# ---- Web Push (optional; pnpm push:keys) ----
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=mailto:ops@example.com

# ---- Chrome extension ----
EXTENSION_IDS=
EXT_ALLOW_DEV_ID=

# ---- docker-compose only ----
POSTGRES_PASSWORD=
APP_DB_PASSWORD=
PRICING_DB_PASSWORD=
MINIO_ROOT_PASSWORD=
```

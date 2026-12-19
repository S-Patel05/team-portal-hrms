# Architecture

Team Portal is one Next.js application (App Router) plus one long-running **worker** process, both sharing a PostgreSQL database and private object storage.

```
            browser / Chrome extension
                     │  HTTPS
          ┌──────────▼──────────┐          ┌──────────────────────┐
          │  web (Next.js)      │  outbox  │  worker (pg-boss)    │
          │  pages, actions,    ├─────────►│  jobs, cron, PDFs,   │
          │  route handlers,    │          │  AI calls, email,    │
          │  SSE                │          │  vault decryption    │
          └───┬──────────┬──────┘          └────┬──────────┬──────┘
              │ app role │ pricing role         │          │
          ┌───▼──────────▼───────────────────────▼──┐  ┌────▼─────────┐
          │ PostgreSQL: public · pricing · pgboss   │  │ S3 / R2 /    │
          └─────────────────────────────────────────┘  │ MinIO / local│
                                                       └──────────────┘
```

## Source layout

```
src/
  app/                 routing only (pages, layouts, route handlers); no direct database access
  components/ui        shadcn primitives
  components/shell     app shell and shared building blocks (PageHeader, DataTable, StatCard, EmptyState, ...)
  config/nav.ts        every route, grouped, with the permission(s) it needs
  contracts/ext.ts     the Chrome extension API contract (zod only, shared with extension/)
  platform/            cross-cutting services (auth, authz, db, jobs, email, storage, crypto, time, money, realtime)
  modules/<module>/    one directory per feature area
  worker/index.ts      pg-boss consumers, cron schedules and the outbox dispatcher
extension/             the Chrome extension (its own pnpm workspace package)
drizzle/               generated SQL migrations and snapshots
scripts/               database, seed, setup and maintenance commands (run with pnpm)
tests/                 unit, integration (real Postgres), HTTP and helpers
```

## Modules

Each module directory follows the same file conventions; registries collect them automatically, so adding a module does not mean editing a central list.

| File | Purpose | Collected by |
|---|---|---|
| `schema.ts` | Drizzle tables | `src/platform/db/schema.ts` |
| `service.ts` | Data access; every function takes the `actor` first | |
| `actions.ts` | `"use server"` actions built with `defineAction` (zod input, permission, audit) | |
| `jobs.ts` | Background jobs, cron schedules and outbox subscribers | `src/worker/registry.ts` |
| `palette.ts` | ⌘K command palette actions | `src/modules/palette-registry.ts` |
| `notifications.ts` | Notification types | `src/platform/notifications/types.ts` |
| `approvals.ts` | Approval request types and their `onDecided` handlers | `src/platform/approvals/registry.ts` |
| `files.ts` | Who may read private files owned by this module | `src/platform/storage/registry.ts` |
| `triggers.ts` | Raw SQL (immutability and append-only triggers, partial indexes) | `src/platform/db/sql-registry.ts` |
| `seed.ts` | Idempotent demo seed | `src/platform/seed-registry.ts` |
| `widgets.tsx` | Dashboard widgets | `src/modules/widgets-registry.ts` |

Feature areas:

- **People and organisation**: `org` (employees, teams, org chart, legal and work names, checklists, documents), `settings`, `brandkit`, `holidays`, `devices`, `tour`.
- **Workday**: `attendance`, `presence`, `tasks`, `eod`, `leave`, `chat`, `myspace`, `dashboards`, `notifications-ui`, `approvals-ui`, `audit-ui`.
- **Money**: `payroll` (compensation, runs, slips, cross-border transfers with evidence), `finance` (accounts, ledger, invoices, bills, reconciliation, reports).
- **Requirements Engine**: `clients`, `connectors`, `engine` (sources, extraction, runs), `generation` (prompts and structured output), `specs`, `proposals`, `pricing`, `demos`, `render` and `exports` (PDF and DOCX), `share`, `ai` (credential chain, models, cost), `vault`.
- **Extension API**: `ext-api` (`/api/ext/v1`).

## Data model overview

Tables use app-generated UUIDv7 primary keys and `timestamptz` instants.

- **Identity and access**: Better Auth tables (`user`, `session`, `account`), `employees` (separate from auth users), alternate sign-in identities, `permission_overrides`, `sign_in_attempts`, `audit_log` (append-only).
- **Organisation**: company settings (name, legal name, logo, domain, address, time zones, currencies), teams and memberships, reporting lines, holiday calendars, shift templates.
- **Workday**: attendance sessions and breaks (each with an `attendance_date` computed in the employee's own zone at write time), presence rows with expiry, tasks, EOD reports, leave types, versioned policies and an append-only leave ledger, chat channels and messages, notifications.
- **Payroll and finance**: compensation history, payroll runs and lines, salary slips stored as frozen snapshots at publish, transfers with the recorded rate and proof, expenses, a cash-book ledger, invoices, bills and bank statements. Money is always `bigint` minor units plus a `char(3)` currency; rates are `numeric` with their source and date.
- **Engine**: clients, projects, sources and extracted text, engine runs and their events, spec versions (immutable once baselined) as a flat block list, comment threads, change requests, proposals, demos, generated files, share links (hashed tokens, pinned to a version).
- **Pricing** (schema `pricing`): proposal prices and rate cards, reachable only through the pricing database role.
- **Platform**: the transactional outbox, encrypted vault secrets and their versions, AI usage and the price table, UI preferences.

## Requests and authorisation

- `src/proxy.ts` adds a per-request nonce Content-Security-Policy and redirects signed-out visitors to `/sign-in`. It is **not** a security boundary.
- Every page, action and route handler resolves the current actor (`requirePageActor`, `requirePagePermission`, `requireActor`) and every service function checks permissions with `authorize(actor, permission, { employeeId })`, `can(...)` or `whereScoped(...)` for list queries. Mutations call `assertWritable(actor)` so "View as" sessions stay read-only.
- Roles and the default permission matrix live in code (`src/platform/authz/permissions.ts`). Per-person grants and denies are rows in `permission_overrides`, managed through guarded, audited functions (`src/platform/authz/grants.ts`). Owner rules live in `src/platform/authz/owner.ts`.
- The sign-in gate (`src/platform/auth/gate.ts`) admits only active employees from the configured Google Workspace domain or explicitly allowed personal addresses.

## Background jobs

- Enqueueing always goes through a **transactional outbox**: `jobQueue.enqueue(name, data, { tx })` and `jobQueue.emit(topic, payload, { tx })` write a row in the same transaction as the change, so a job exists if and only if the change commits. The worker's dispatcher moves outbox rows into **pg-boss**.
- Job payloads carry IDs only, never secrets, prices or document content.
- Jobs include engine runs, demo generation, PDF and DOCX exports, slip rendering, email delivery, presence expiry, EOD reminders, leave escalations, recurring finance entries and retainer invoices, reminders and housekeeping. Cron schedules are declared next to each job in `jobs.ts`.
- Handlers tolerate at-least-once delivery and are keyed so retries do not duplicate work.
- Long AI generations are split into bounded steps with their own retries and progress events.

## Realtime

- One Server-Sent Events stream per browser tab (`/api/realtime`). The server keeps one Postgres `LISTEN` connection per process and fans messages out in memory; messages carry IDs and event types only, and the page then refetches what it is allowed to see.
- If the stream drops, pages fall back to polling (about every 20 seconds) and catch up when a hidden tab becomes visible.
- Engine run progress is written to the database and streamed the same way.
- Optional Web Push (VAPID) delivers notifications when the portal is closed; the push payload carries only an ID and the service worker fetches the text over the signed-in session.
- `LISTEN/NOTIFY` needs a direct (non-pooled) Postgres connection. Behind a transaction-pooling proxy the app still works, using polling.

## Pricing isolation

- Prices live in the separate `pricing` schema. Only `src/modules/pricing/**` may import `@/platform/db/pricing-client` (an ESLint boundary rule).
- In production the app connects with two roles: the app role has **no rights** on schema `pricing`, and the pricing role is used only by the pricing module. The app refuses to start if the app role can use the pricing schema or `PRICING_DATABASE_URL` is missing.
- `pricing.view` is required to read prices; sharing prices outside the company (`pricing.share_external`) is grant-only.
- AI context builders, export renderers, share-link views and reviewer views never import pricing. Canary tests plant a recognisable price and fail if it appears in any export, share page, prompt or response.

## Vault and encryption

- Envelope encryption (`src/platform/crypto`): each secret gets a random AES-256-GCM data key and IV; additional authenticated data binds the ciphertext to its row and purpose; the data key is wrapped with RSA-OAEP-SHA256 to a public key identified by `VAULT_KEY_ID`.
- The web process holds only `VAULT_PUBLIC_KEYS` and can encrypt but never decrypt. The worker holds `VAULT_PRIVATE_KEYS`; its secret broker (`src/modules/vault/broker.ts`) checks scope, writes the audit row first (fail-closed) and only then decrypts.
- After saving, the API returns only metadata (label, last four characters, dates). Key rotation adds a new key id; old ciphertexts stay readable with the old private key until rewrapped.

## Time zones and money

- Instants are stored in UTC (`timestamptz`); business days are stored as `date` computed in the person's own IANA zone at write time and never recomputed.
- The organisation keeps an ordered list of time zones (`company_settings.time_zones`, rules in `@/platform/region/zones`): at least one, exactly one company default, each optionally on the top-bar clock. An empty list means "not chosen yet" and counts in UTC. Each employee has their own work zone, which attendance, EOD and leave use.
- Money uses integer minor units with a currency code and `@/platform/money` helpers (allocation without lost cents, conversion with an explicit rate, amounts in words). The organisation's base currency is the contract currency; an optional payout currency records cross-border transfers at the rate actually received, never recomputed from a market rate.

## Documents and demos

- PDFs are rendered from print-styled HTML by Chromium (puppeteer-core) with Paged.js for running headers and a table of contents; DOCX is generated with `docx` from the same structured content.
- Interactive demos are served from `DEMO_ORIGIN`, a different hostname from the portal, with a strict CSP (no network, no forms, framing limited to the portal).

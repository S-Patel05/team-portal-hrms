# Getting started (local development)

**Purpose:** run Team Portal on your own machine with fictional demo data, so you can try every role or start contributing.
**Who uses it:** developers, contributors and anyone evaluating the project.

## Prerequisites

- Node.js 24 or newer and pnpm 11
- Docker (for PostgreSQL 18)
- Google Chrome or Chromium (PDF rendering for salary slips and exports)

You do **not** need a Google Cloud project or an AI key for local development.

## Step by step

1. **Start PostgreSQL 18 on port 5433.** The test suite refuses `localhost:5432`, so a separate port keeps it away from any other Postgres on your machine.

   ```bash
   docker run -d --name portal-postgres -p 5433:5432 \
     -e POSTGRES_USER=kw -e POSTGRES_PASSWORD=kw postgres:18
   ```

2. **Install dependencies and create your env file.**

   ```bash
   pnpm install
   cp .env.example .env.local
   pnpm keys:dev --write     # writes VAULT_KEY_ID, VAULT_PUBLIC_KEYS and VAULT_PRIVATE_KEYS into .env.local
   ```

   In `.env.local`, point both `DATABASE_URL` and `PRICING_DATABASE_URL` at a database on the 5433 server, for example `postgres://kw:kw@localhost:5433/portal_dev`. In development they can be the same database. Keep `DEV_LOGIN=1` and `AI_PROVIDER=fake`.

3. **Create, migrate and seed the database.**

   ```bash
   pnpm db:create     # creates the database named in DATABASE_URL
   pnpm db:migrate    # applies drizzle/ migrations and the raw SQL triggers
   pnpm db:seed       # idempotent demo: the fictional "Example Co"
   ```

   `pnpm db:reset` drops, recreates and reseeds the database (development only).

4. **Run the web app and the worker** in two terminals.

   ```bash
   pnpm dev       # http://localhost:3000
   pnpm worker    # background jobs
   ```

   The worker runs engine steps, PDF and DOCX exports, salary slips, emails, reminders and scheduled jobs. Without it those stay queued. Both processes read env files only at start, so restart them after editing `.env.local`.

5. **Sign in.** Open `http://localhost:3000/sign-in`. With `DEV_LOGIN=1` the page lists the demo people: the Owner (a Super Admin), another Super Admin, an Admin, a Manager, Team Leads and Employees. Pick one to see the portal through that role.

![Home dashboard of the demo company after signing in as a demo person](../screenshots/home-dashboard.png)

All seeded people, clients and amounts are fictional and use the reserved `example.com` domain.

## Checks before a pull request

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Database tests create throwaway `kw_test_*` databases on the server in `TEST_DATABASE_URL` (or `DATABASE_URL`), default `localhost:5433`, and drop them afterwards. PDF tests run when Chrome is found at `CHROME_PATH`. Against a running development server on a seeded database you can also run `HTTP_BASE_URL=http://localhost:3000 pnpm test:http`.

## Tips

- Interactive demos use `DEMO_ORIGIN=http://demos.localhost:3000`, which most systems resolve to your machine. It must have a different hostname from `APP_URL`.
- To try real email locally, set `EMAIL_DRIVER` explicitly and list your own address in `EMAIL_DEV_ALLOWLIST`. See [Email](email.md).
- To work on the Chrome extension, see [Chrome extension](chrome-extension.md).
- Something not starting? See [Troubleshooting](troubleshooting.md).

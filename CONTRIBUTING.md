# Contributing

Thanks for helping improve Team Portal. Bug reports, fixes, docs and features are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Security problems: do not open an issue; follow [SECURITY.md](SECURITY.md).
- Be kind: see the [code of conduct](CODE_OF_CONDUCT.md).

## Development setup

Follow the [quick start](docs/guides/getting-started.md): Postgres 18 in Docker on port 5433, `pnpm install`, `cp .env.example .env.local`, `pnpm keys:dev --write`, `pnpm db:create && pnpm db:migrate && pnpm db:seed`, then `pnpm dev` and `pnpm worker`. `DEV_LOGIN=1` and `AI_PROVIDER=fake` let you work without Google credentials or AI keys.

Read [docs/architecture.md](docs/architecture.md) for how modules, platform services, jobs and permissions fit together.

## Making changes

- **Keep the layering.** Pages and route handlers live in `src/app` and never touch the database directly; data access goes through actor-first service functions in `src/modules/<module>/service.ts`; mutations are server actions built with `defineAction`.
- **Authorise in the service layer**, not only in the UI. Use `authorize`/`can`/`whereScoped` from `@/platform/authz`.
- **Audit sensitive changes** with `audit(...)`.
- **Money** is integer minor units with a currency code (`@/platform/money`), never floats.
- **Time**: store instants as `timestamptz`; compute business days in the person's own zone (`@/platform/time`).
- **Pricing** code stays inside `src/modules/pricing/**` (an ESLint rule enforces the boundary).
- **Schema changes**: edit the module's `schema.ts`, then `pnpm db:generate` to create a new numbered migration in `drizzle/` (with its snapshot and journal entry). Never edit a migration that has already been released. `tests/unit/migrations-in-sync.test.ts` must pass.
- **No real data.** Seeds, fixtures, tests and screenshots use fictional people and companies on `example.com` (RFC 2606). Never commit real names, emails, salaries, hostnames, keys or environment files.
- **UI**: follow [DESIGN.md](DESIGN.md) (tokens, contrast floors, components). Keep copy in plain English; no permission codes or internal jargon on screen.
- Read the relevant guide in `node_modules/next/dist/docs/` before using Next.js APIs: this Next.js version differs from older ones (see [AGENTS.md](AGENTS.md)).

## Checks

Run these before opening a pull request:

```bash
pnpm typecheck
pnpm lint
pnpm test            # needs the Postgres from the quick start for database tests
pnpm ext:typecheck && pnpm ext:test   # if you touched extension/ or src/contracts/ext.ts
```

Add or update tests with your change: unit tests in `tests/unit` or next to the code, database tests as `*.db.test.ts` using `createTestDb()` from `tests/helpers/db.ts`.

## Pull requests

- One topic per pull request, with a clear description of the problem and the change.
- Use clear commit messages (for example `fix(leave): count half days in the balance preview`).
- Include screenshots for UI changes (demo seed data only).
- Make sure CI is green.

By contributing you agree that your contributions are licensed under the [MIT licence](LICENSE).

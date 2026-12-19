<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project rules for coding agents

Team Portal is an open-source operations portal for small companies (see `README.md`). Read `docs/architecture.md` before changing code and `DESIGN.md` before changing UI.

- **Layering.** `src/app` is routing only. Data access lives in actor-first service functions in `src/modules/<module>/service.ts`; mutations are server actions built with `defineAction`.
- **Authorise in the service layer** (`authorize`, `can`, `whereScoped` from `@/platform/authz`); never rely on hiding UI. "View as" sessions are read-only (`assertWritable`).
- **Pricing isolation.** Only `src/modules/pricing/**` may import the pricing database client. Never pass prices into AI context, exports, share links or reviewer views.
- **Secrets.** Decrypt only through the vault broker in the worker. Never log or return secret values; job payloads carry IDs only.
- **Money** is integer minor units with a currency code (`@/platform/money`). **Time**: instants in UTC, business days in the person's own zone (`@/platform/time`).
- **Configuration, not constants.** Product name, company details, domain, time zones and currencies come from environment variables or organisation settings. Do not hard-code any company, person, domain or currency.
- **No real data.** Seeds, fixtures and tests use fictional people and companies on `example.com`. Never read or print `.env*` files other than `.env.example`.
- **Migrations.** Change `schema.ts`, then `pnpm db:generate` for a new numbered migration; never edit released migrations.
- **Checks.** `pnpm typecheck`, `pnpm lint` and the relevant `pnpm vitest run <files>` before finishing. Database tests create their own throwaway databases on the server in `TEST_DATABASE_URL`; never point tests at a database someone is using.

/**
 * Write the collected raw SQL (functions, append-only / immutability triggers, extra
 * indexes) from `src/platform/db/sql-registry.ts` into a custom Drizzle migration file, so
 * the generated migration set is self-contained. Usage (integrator, after merging modules):
 *
 *   pnpm exec drizzle-kit generate --custom --name triggers
 *   pnpm exec tsx --import ./scripts/node-hooks.mjs scripts/emit-sql-migration.ts drizzle/<file>.sql
 *
 * Every statement is idempotent; `pnpm db:migrate` also re-applies the registry after the
 * migrations, so trigger edits made later take effect without a new migration.
 */
import { writeFileSync } from "node:fs";
import { allSqlStatements } from "../src/platform/db/sql-registry";

const target = process.argv[2];
if (!target || !target.endsWith(".sql")) {
  console.error("Usage: emit-sql-migration.ts drizzle/<custom-migration>.sql");
  process.exit(1);
}
const header = "-- Raw SQL from src/platform/db/sql-registry.ts (functions + triggers). Generated; do not edit by hand.\n";
const body = allSqlStatements.map((s) => `-- ${s.name}\n${s.sql.trim()}`).join("\n--> statement-breakpoint\n");
writeFileSync(target, `${header}${body}\n`);
console.log(`Wrote ${allSqlStatements.length} statements to ${target}`);

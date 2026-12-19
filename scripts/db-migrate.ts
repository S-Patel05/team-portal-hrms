/** Production path: apply generated migrations (./drizzle) then raw SQL triggers. */
import { existsSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { dbUrl } from "./_db";
import { applySql } from "./apply-sql";

async function main() {
  if (!existsSync("./drizzle/meta/_journal.json")) {
    throw new Error("No migrations in ./drizzle. Generate them with `pnpm db:generate` (the integrator does this after merging modules).");
  }
  const url = dbUrl().toString();
  const pool = new Pool({ connectionString: url });
  await pool.query("CREATE SCHEMA IF NOT EXISTS pricing");
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  await pool.end();
  await applySql(url);
  console.log("Migrations applied.");
}
main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

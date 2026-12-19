/** Dev schema sync: drizzle-kit push (non-interactive) + raw SQL triggers. */
import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { assertNotForeignPort, dbUrl } from "./_db";
import { applySql } from "./apply-sql";

async function main() {
  assertNotForeignPort();
  const url = dbUrl().toString();
  const pre = new Client({ connectionString: url });
  await pre.connect();
  await pre.query("CREATE SCHEMA IF NOT EXISTS pricing");
  await pre.end();
  execFileSync("pnpm", ["exec", "drizzle-kit", "push", "--force"], { stdio: "inherit", env: process.env });
  await applySql(url);
}
main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

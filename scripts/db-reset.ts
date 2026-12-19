/** Drop + recreate the database in DATABASE_URL, push schema, and seed. Dev only. */
import { execFileSync } from "node:child_process";
import { adminClient, assertNotForeignPort, dbName } from "./_db";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("db:reset is disabled in production");
  assertNotForeignPort();
  const name = dbName();
  const client = await adminClient();
  try {
    await client.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]);
    await client.query(`DROP DATABASE IF EXISTS "${name}"`);
    await client.query(`CREATE DATABASE "${name}"`);
    console.log(`Recreated database "${name}".`);
  } finally {
    await client.end();
  }
  execFileSync("pnpm", ["db:push"], { stdio: "inherit", env: process.env });
  execFileSync("pnpm", ["db:seed"], { stdio: "inherit", env: process.env });
}
main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

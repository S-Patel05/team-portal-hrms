/** Apply the collected raw SQL (functions + triggers) idempotently. */
import { Client } from "pg";
import { allSqlStatements } from "../src/platform/db/sql-registry";

export async function applySql(connectionString: string) {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query("CREATE SCHEMA IF NOT EXISTS pricing");
    for (const s of allSqlStatements) {
      await client.query(s.sql);
    }
    console.log(`Applied ${allSqlStatements.length} SQL statements (functions/triggers).`);
  } finally {
    await client.end();
  }
}

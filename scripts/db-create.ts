/** Create the database named in DATABASE_URL if it does not exist. */
import { adminClient, assertNotForeignPort, dbName } from "./_db";

async function main() {
  assertNotForeignPort();
  const name = dbName();
  const client = await adminClient();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (rowCount) {
      console.log(`Database "${name}" already exists.`);
    } else {
      await client.query(`CREATE DATABASE "${name}"`);
      console.log(`Created database "${name}".`);
    }
  } finally {
    await client.end();
  }
}
main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});

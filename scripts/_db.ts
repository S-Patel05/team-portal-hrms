import { Client } from "pg";

export function dbUrl(): URL {
  const raw = process.env.DATABASE_URL;
  if (!raw) throw new Error("DATABASE_URL is not set (copy .env.example to .env.local)");
  return new URL(raw);
}

export function dbName(url = dbUrl()): string {
  const name = url.pathname.replace(/^\//, "");
  if (!/^[a-z0-9_]+$/i.test(name)) throw new Error(`Refusing unusual database name "${name}"`);
  return name;
}

/** Connect to the server's maintenance DB ("postgres") on the same host. */
export async function adminClient(url = dbUrl()): Promise<Client> {
  const admin = new URL(url.toString());
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  return client;
}

export function assertNotForeignPort(url = dbUrl()) {
  // Safety: this project's Postgres runs on 5433; 5432 belongs to another project locally.
  if (process.env.NODE_ENV !== "production" && url.hostname.match(/^(localhost|127\.0\.0\.1)$/) && url.port === "5432") {
    throw new Error("Refusing to touch localhost:5432 (not this project's database). Use port 5433.");
  }
}

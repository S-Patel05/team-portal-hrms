import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import { logger } from "../logger";

/**
 * Main application database (role `app_rw` in production). Never use the relational
 * query API (`db.query`); use the core query builder. Pricing tables are NOT reachable
 * from this client — see `pricing-client.ts`.
 */
type G = typeof globalThis & { __kwPool?: Pool; __kwDb?: NodePgDatabase };
const g = globalThis as G;

function createPool(): Pool {
  const pool = new Pool({
    connectionString: env().DATABASE_URL,
    max: env().DATABASE_POOL_MAX,
    idleTimeoutMillis: 30_000,
    application_name: `portal-${process.env.KW_PROCESS ?? "web"}`,
  });
  pool.on("error", (err) => logger.error({ err }, "postgres pool error"));
  return pool;
}

export const pool: Pool = g.__kwPool ?? (g.__kwPool = createPool());
export const db: NodePgDatabase = g.__kwDb ?? (g.__kwDb = drizzle(pool, { casing: "snake_case" }));

export type Db = NodePgDatabase;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** Accept either the root db or an open transaction. */
export type DbOrTx = Db | Tx;

export async function closeDb() {
  await pool.end();
  g.__kwPool = undefined;
  g.__kwDb = undefined;
}

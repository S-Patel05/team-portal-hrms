import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "../env";
import { logger } from "../logger";

/**
 * SEPARATE pool for the `pricing` Postgres schema (role `pricing_rw` in production; the
 * app role has no grants on `pricing.*`). Only `src/modules/pricing/**` may import this
 * file — enforced by ESLint `no-restricted-imports`. In dev `PRICING_DATABASE_URL` may
 * point to the same database as `DATABASE_URL`.
 */
type G = typeof globalThis & { __kwPricingPool?: Pool; __kwPricingDb?: NodePgDatabase };
const g = globalThis as G;

function createPool(): Pool {
  const pool = new Pool({
    connectionString: env().PRICING_DATABASE_URL ?? env().DATABASE_URL,
    max: 4,
    application_name: "portal-pricing",
    options: "-c search_path=pricing",
  });
  pool.on("error", (err) => logger.error({ err }, "pricing pool error"));
  return pool;
}

export const pricingPool: Pool = g.__kwPricingPool ?? (g.__kwPricingPool = createPool());
export const pricingDb: NodePgDatabase =
  g.__kwPricingDb ?? (g.__kwPricingDb = drizzle(pricingPool, { casing: "snake_case" }));
export type PricingDb = NodePgDatabase;

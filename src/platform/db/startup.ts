import "server-only";
import { env } from "../env";
import { logger } from "../logger";
import { pool } from "./client";
import { assertPricingIsolated } from "./roles";

/**
 * Production start-up checks for the long-running processes (the web server and the
 * worker, `KW_PROCESS=web|worker`, as the Docker images set it). PROP-04: pricing is
 * reachable only through the separate pricing pool, so in production
 *  - PRICING_DATABASE_URL must be set, and
 *  - the main pool's role (DATABASE_URL) must NOT be able to use schema `pricing`.
 * Scripts (migrate, seed) and local `next start` without KW_PROCESS are not checked.
 */
export async function assertProductionDatabaseRoles(): Promise<void> {
  const e = env();
  const proc = process.env.KW_PROCESS;
  if (e.NODE_ENV !== "production" || (proc !== "web" && proc !== "worker")) return;
  if (!e.PRICING_DATABASE_URL) {
    throw new Error("PRICING_DATABASE_URL must be set in production (the pricing role created by `pnpm db:roles`).");
  }
  await assertPricingIsolated(pool);
  logger.info("database role split verified: the app role cannot read pricing");
}

/** For the Next.js `register()` hook: log and exit the server process on failure. */
export async function exitUnlessDatabaseRolesSafe(): Promise<void> {
  try {
    await assertProductionDatabaseRoles();
  } catch (err) {
    logger.fatal({ err: (err as Error).message }, "refusing to start");
    console.error(`[startup] ${(err as Error).message}`);
    process.exit(1);
  }
}

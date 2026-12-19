import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "clients" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: ENGINE.
 */
export const sqlStatements: SqlStatement[] = [];

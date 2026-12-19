import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "holidays" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: LEAVE.
 */
export const sqlStatements: SqlStatement[] = [];

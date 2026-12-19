import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "identity" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: FOUNDATION.
 */
export const sqlStatements: SqlStatement[] = [];

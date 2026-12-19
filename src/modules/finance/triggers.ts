import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "finance" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: PAYROLL.
 */
export const sqlStatements: SqlStatement[] = [];

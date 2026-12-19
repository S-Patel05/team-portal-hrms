import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "render" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: PAYROLL.
 */
export const sqlStatements: SqlStatement[] = [];

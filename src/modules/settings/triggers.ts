import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "settings" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: FOUNDATION (base) / PEOPLE.
 */
export const sqlStatements: SqlStatement[] = [];

import type { SqlStatement } from "../../platform/db/sql";

/**
 * Module "notifications-ui" raw SQL applied after `drizzle-kit push` (idempotent): immutability
 * triggers via `appendOnlyTrigger()` / `immutableWhenTrigger()`, partial indexes, etc.
 * Owner: PEOPLE.
 */
export const sqlStatements: SqlStatement[] = [];

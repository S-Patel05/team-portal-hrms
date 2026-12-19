import { immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "eod" raw SQL applied after `drizzle-kit push` (idempotent). Owner: WORK.
 * A reviewed EOD report is a record of what the manager acknowledged: the row is frozen
 * once `reviewed_at` is set (comments and blocker resolutions live in other tables).
 */
export const sqlStatements: SqlStatement[] = [immutableWhenTrigger("eod_reports", "reviewed_at")];

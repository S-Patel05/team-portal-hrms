import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "tasks" raw SQL applied after `drizzle-kit push` (idempotent). Owner: WORK.
 * The activity log is append-only: EOD prefill and audits read "what changed when" from it.
 */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("action_item_events")];

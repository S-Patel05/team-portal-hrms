import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "presence" raw SQL applied after `drizzle-kit push` (idempotent). Owner: ATTENDANCE.
 * Presence history is append-only.
 */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("presence_events")];

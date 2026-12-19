import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "pricing" raw SQL applied after `drizzle-kit push` (idempotent). Owner: PROPOSALS.
 * The pricing history is append-only.
 */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("price_events", "pricing")];

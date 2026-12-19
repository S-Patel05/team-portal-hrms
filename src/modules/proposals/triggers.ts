import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "proposals" raw SQL applied after `drizzle-kit push` (idempotent). Owner: PROPOSALS.
 * Narrative versions and the activity log are append-only.
 */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("proposal_narrative_versions"), appendOnlyTrigger("proposal_events")];

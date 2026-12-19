import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/** AI usage ledger is append-only (AIP-03): usage history can never be rewritten. Owner: ENGINE. */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("ai_usage_events")];

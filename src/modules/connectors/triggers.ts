import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/** Outbound request log is append-only evidence of every credential use (AIP-05). Owner: ENGINE. */
export const sqlStatements: SqlStatement[] = [appendOnlyTrigger("connector_calls")];

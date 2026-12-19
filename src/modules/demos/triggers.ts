import { immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "demos" raw SQL (idempotent). Owner: EXPORTS.
 * A demo version is immutable once generation finished (ready or failed); regenerating
 * creates a new numbered version, so a share link's embedded demo never changes under it.
 */
export const sqlStatements: SqlStatement[] = [immutableWhenTrigger("demos", "finished_at")];

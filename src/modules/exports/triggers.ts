import { immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "exports" raw SQL (idempotent). Owner: EXPORTS.
 * An export artifact row is immutable once the render finished (ready or failed): the
 * stored file, its hash, the audience, the pinned kit and the checks are evidence (DOC-06).
 */
export const sqlStatements: SqlStatement[] = [immutableWhenTrigger("export_artifacts", "finished_at")];

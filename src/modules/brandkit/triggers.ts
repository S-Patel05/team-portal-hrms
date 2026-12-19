import { immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "brandkit" raw SQL (idempotent). Owner: EXPORTS.
 * A published kit version can never change or be deleted (DOC-01 / PITFALLS G5): exports
 * and share links pin it, so the T&Cs printed on a signed baseline stay exactly as they were.
 */
export const sqlStatements: SqlStatement[] = [immutableWhenTrigger("brand_kits", "published_at")];

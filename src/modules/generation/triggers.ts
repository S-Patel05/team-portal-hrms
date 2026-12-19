import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "generation" raw SQL applied after `drizzle-kit push` (idempotent). Owner: GENERATION.
 * Understanding versions, score history and blueprint versions are append-only: a new
 * version is a new row, so every past state stays inspectable.
 */
export const sqlStatements: SqlStatement[] = [
  appendOnlyTrigger("gen_understandings"),
  appendOnlyTrigger("gen_scores"),
  appendOnlyTrigger("gen_blueprints"),
];

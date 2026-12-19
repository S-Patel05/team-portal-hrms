/**
 * Raw SQL helpers applied after `drizzle-kit push` (functions, triggers, extra indexes
 * drizzle cannot express). Statements must be idempotent. Modules return their own
 * statements from `src/modules/<m>/triggers.ts` (`export const sqlStatements`).
 */
export interface SqlStatement {
  name: string;
  sql: string;
}

/** Shared function that raises on UPDATE/DELETE. */
export const preventMutationFunction: SqlStatement = {
  name: "fn kw_prevent_mutation",
  sql: `CREATE OR REPLACE FUNCTION kw_prevent_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only (% blocked)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;`,
};

/** Shared function that blocks UPDATE/DELETE once a guard column is non-null (e.g. published_at). */
export const preventMutationWhenFunction: SqlStatement = {
  name: "fn kw_prevent_mutation_when_locked",
  sql: `CREATE OR REPLACE FUNCTION kw_prevent_mutation_when_locked() RETURNS trigger AS $$
DECLARE col text := TG_ARGV[0];
DECLARE locked boolean;
BEGIN
  EXECUTE format('SELECT ($1).%I IS NOT NULL', col) INTO locked USING OLD;
  IF locked THEN
    RAISE EXCEPTION 'row in % is immutable once % is set (% blocked)', TG_TABLE_NAME, col, TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

/**
 * Append-only table: blocks every UPDATE and DELETE (audit log, ledgers, evidence).
 * `schema` defaults to public.
 */
export function appendOnlyTrigger(table: string, schema = "public"): SqlStatement {
  const q = `"${schema}"."${table}"`;
  return {
    name: `append-only ${schema}.${table}`,
    sql: `DROP TRIGGER IF EXISTS kw_append_only ON ${q};
CREATE TRIGGER kw_append_only BEFORE UPDATE OR DELETE ON ${q}
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation();`,
  };
}

/**
 * Rows become immutable once `lockColumn` is non-null (baselined_at, published_at ...).
 * The transition that SETS the column is allowed (OLD value is null).
 */
export function immutableWhenTrigger(table: string, lockColumn: string, schema = "public"): SqlStatement {
  const q = `"${schema}"."${table}"`;
  return {
    name: `immutable-when ${schema}.${table}.${lockColumn}`,
    sql: `DROP TRIGGER IF EXISTS kw_immutable_${lockColumn} ON ${q};
CREATE TRIGGER kw_immutable_${lockColumn} BEFORE UPDATE OR DELETE ON ${q}
  FOR EACH ROW EXECUTE FUNCTION kw_prevent_mutation_when_locked('${lockColumn}');`,
  };
}

export const baseSqlStatements: SqlStatement[] = [preventMutationFunction, preventMutationWhenFunction];

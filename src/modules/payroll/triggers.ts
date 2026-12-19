import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "payroll" raw SQL applied after `drizzle-kit push` (idempotent). Owner: PAYROLL.
 *
 * Database-level backstops for the integrity rules the service enforces (PITFALLS C4/C5):
 * evidence is never deleted, published slips never change, frozen runs cannot be edited.
 */

/** Run items and their lines are writable only while the parent run is `draft`. */
const itemGuardFn: SqlStatement = {
  name: "fn kw_payroll_item_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_payroll_item_guard() RETURNS trigger AS $$
DECLARE run_status text;
BEGIN
  IF TG_TABLE_NAME = 'payroll_items' THEN
    SELECT status::text INTO run_status FROM payroll_runs WHERE id = COALESCE(NEW.run_id, OLD.run_id);
  ELSE
    SELECT r.status::text INTO run_status FROM payroll_items i JOIN payroll_runs r ON r.id = i.run_id
      WHERE i.id = COALESCE(NEW.item_id, OLD.item_id);
  END IF;
  IF run_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'payroll run is % — items are frozen (% on % blocked)', run_status, TG_OP, TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

/**
 * Evidence rows: never deleted; once locked (OLD.locked_at set) nothing changes; otherwise
 * only the listed columns may change, and only from NULL to a value (set once).
 */
const evidenceGuardFn: SqlStatement = {
  name: "fn kw_payroll_evidence_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_payroll_evidence_guard() RETURNS trigger AS $$
DECLARE
  mutable text[] := string_to_array(TG_ARGV[0], ',');
  col text;
  old_j jsonb;
  new_j jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are evidence and can never be deleted', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  old_j := to_jsonb(OLD);
  new_j := to_jsonb(NEW);
  IF old_j ? 'locked_at' AND (old_j->>'locked_at') IS NOT NULL THEN
    RAISE EXCEPTION '% row is locked after reconciliation (UPDATE blocked)', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  IF (old_j - mutable) IS DISTINCT FROM (new_j - mutable) THEN
    RAISE EXCEPTION 'only % may change on % (UPDATE blocked)', TG_ARGV[0], TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
  END IF;
  FOREACH col IN ARRAY mutable LOOP
    IF (old_j->>col) IS NOT NULL AND (old_j->col) IS DISTINCT FROM (new_j->col) THEN
      RAISE EXCEPTION '%.% is set once and cannot change', TG_TABLE_NAME, col USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

/** Salary slips: snapshot and numbers are immutable; the PDF is attached exactly once. */
const slipGuardFn: SqlStatement = {
  name: "fn kw_salary_slip_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_salary_slip_guard() RETURNS trigger AS $$
DECLARE
  render_cols text[] := ARRAY['pdf_file_id','pdf_sha256','rendered_at','render_error','render_attempts','notified_at'];
  old_j jsonb;
  new_j jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'salary slips can never be deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  old_j := to_jsonb(OLD);
  new_j := to_jsonb(NEW);
  IF (old_j - render_cols) IS DISTINCT FROM (new_j - render_cols) THEN
    RAISE EXCEPTION 'salary slips are immutable (UPDATE blocked)' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.pdf_file_id IS NOT NULL AND (
       NEW.pdf_file_id IS DISTINCT FROM OLD.pdf_file_id OR NEW.pdf_sha256 IS DISTINCT FROM OLD.pdf_sha256
       OR NEW.rendered_at IS DISTINCT FROM OLD.rendered_at) THEN
    RAISE EXCEPTION 'a rendered salary slip PDF can never be replaced' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.notified_at IS NOT NULL AND NEW.notified_at IS DISTINCT FROM OLD.notified_at THEN
    RAISE EXCEPTION 'salary_slips.notified_at is set once' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

/** Runs can only be deleted while still a draft. */
const runGuardFn: SqlStatement = {
  name: "fn kw_payroll_run_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_payroll_run_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status::text <> 'draft' THEN
    RAISE EXCEPTION 'payroll run is % and cannot be deleted', OLD.status USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;`,
};

function trigger(table: string, name: string, fn: string, events = "INSERT OR UPDATE OR DELETE"): SqlStatement {
  return {
    name: `${name} on ${table}`,
    sql: `DROP TRIGGER IF EXISTS ${name} ON "public"."${table}";
CREATE TRIGGER ${name} BEFORE ${events} ON "public"."${table}" FOR EACH ROW EXECUTE FUNCTION ${fn};`,
  };
}

export const sqlStatements: SqlStatement[] = [
  itemGuardFn,
  evidenceGuardFn,
  slipGuardFn,
  runGuardFn,
  appendOnlyTrigger("compensation_records"),
  appendOnlyTrigger("compensation_lines"),
  appendOnlyTrigger("payroll_reconciliations"),
  trigger("payroll_items", "kw_payroll_item_guard", "kw_payroll_item_guard()"),
  trigger("payroll_item_lines", "kw_payroll_item_guard", "kw_payroll_item_guard()"),
  trigger("remittances", "kw_evidence_guard", "kw_payroll_evidence_guard('locked_at,voided_at,voided_by,void_reason')", "UPDATE OR DELETE"),
  trigger("disbursements", "kw_evidence_guard", "kw_payroll_evidence_guard('locked_at,voided_at,voided_by,void_reason')", "UPDATE OR DELETE"),
  trigger("disbursement_acks", "kw_evidence_guard", "kw_payroll_evidence_guard('resolved_at,resolved_by,resolution')", "UPDATE OR DELETE"),
  trigger("salary_slips", "kw_salary_slip_guard", "kw_salary_slip_guard()", "UPDATE OR DELETE"),
  trigger("payroll_runs", "kw_payroll_run_guard", "kw_payroll_run_guard()", "DELETE"),
];

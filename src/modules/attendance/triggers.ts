import { appendOnlyTrigger, immutableWhenTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "attendance" raw SQL applied after `drizzle-kit push` (idempotent). Owner: ATTENDANCE.
 *
 *  - `attendance_events` is append-only (no UPDATE/DELETE).
 *  - `attendance_sessions` keeps its original facts: the employee, work date and clock-in
 *    instant never change, the clock-out instant never changes once recorded, a
 *    superseded session stays superseded, and sessions are never deleted. Corrections
 *    create a NEW session instead (ATT-05: the original stays visible).
 *  - `attendance_breaks` rows are frozen once the break has ended.
 */
const sessionGuardFunction: SqlStatement = {
  name: "fn kw_attendance_session_guard",
  sql: `CREATE OR REPLACE FUNCTION kw_attendance_session_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attendance sessions are never deleted (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.employee_id IS DISTINCT FROM OLD.employee_id
     OR NEW.work_date IS DISTINCT FROM OLD.work_date
     OR NEW.clock_in_at IS DISTINCT FROM OLD.clock_in_at
     OR NEW.supersedes_id IS DISTINCT FROM OLD.supersedes_id THEN
    RAISE EXCEPTION 'attendance session facts are immutable (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.clock_out_at IS NOT NULL AND NEW.clock_out_at IS DISTINCT FROM OLD.clock_out_at THEN
    RAISE EXCEPTION 'attendance clock-out is immutable once recorded (use a correction)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status = 'superseded' AND NEW.status IS DISTINCT FROM 'superseded' THEN
    RAISE EXCEPTION 'a superseded attendance session cannot be reopened'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('closed', 'incomplete') AND NEW.status = 'open' THEN
    RAISE EXCEPTION 'a closed attendance session cannot be reopened'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;`,
};

const sessionGuardTrigger: SqlStatement = {
  name: "trigger attendance_sessions guard",
  sql: `DROP TRIGGER IF EXISTS kw_attendance_session_guard ON "public"."attendance_sessions";
CREATE TRIGGER kw_attendance_session_guard BEFORE UPDATE OR DELETE ON "public"."attendance_sessions"
  FOR EACH ROW EXECUTE FUNCTION kw_attendance_session_guard();`,
};

export const sqlStatements: SqlStatement[] = [
  appendOnlyTrigger("attendance_events"),
  sessionGuardFunction,
  sessionGuardTrigger,
  immutableWhenTrigger("attendance_breaks", "ended_at"),
];

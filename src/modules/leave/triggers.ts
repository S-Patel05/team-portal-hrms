import { appendOnlyTrigger, type SqlStatement } from "../../platform/db/sql";

/**
 * Module "leave" raw SQL applied after `drizzle-kit push` (idempotent). Owner: LEAVE.
 * The leave ledger is append-only (PITFALLS E1): UPDATE and DELETE raise.
 */
export const sqlStatements: SqlStatement[] = [
  appendOnlyTrigger("leave_ledger"),
  {
    name: "leave_requests valid range",
    sql: `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_requests_range_chk') THEN
    ALTER TABLE leave_requests ADD CONSTRAINT leave_requests_range_chk CHECK (end_date >= start_date AND units > 0);
  END IF;
END $$;`,
  },
  {
    name: "leave_ledger nonzero units",
    sql: `DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leave_ledger_nonzero_chk') THEN
    ALTER TABLE leave_ledger ADD CONSTRAINT leave_ledger_nonzero_chk CHECK (units <> 0);
  END IF;
END $$;`,
  },
];

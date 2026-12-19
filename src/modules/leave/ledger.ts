import "server-only";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { leaveLedger, type LedgerKind } from "./schema";

/**
 * Leave ledger internals (no actor; callers authorize). Owner: LEAVE.
 * - Entries are INSERT-only (DB trigger) and keyed by `idempotencyKey`; re-posting the same
 *   key is a no-op, which makes accrual and every workflow posting safely re-runnable.
 * - Every mutation for an employee runs under `lockEmployeeLeave` (transaction-scoped
 *   advisory lock), so two approvals or requests cannot race a balance below zero.
 */

export interface PostEntry {
  employeeId: string;
  leaveTypeId: string;
  kind: LedgerKind;
  units: number;
  effectiveDate: string;
  idempotencyKey: string;
  period?: string | null;
  requestId?: string | null;
  policyId?: string | null;
  note?: string | null;
  createdBy?: string | null;
}

/** Serialize all leave mutations for one employee inside the current transaction. */
export async function lockEmployeeLeave(tx: DbOrTx, employeeId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`kw-leave:${employeeId}`}, 0))`);
}

/** Highest year already closed (year-end posted) for an employee + type, or null. */
export async function lastClosedYear(conn: DbOrTx, employeeId: string, leaveTypeId: string): Promise<number | null> {
  const [row] = await conn
    .select({ y: sql<string | null>`max(${leaveLedger.period})` })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.leaveTypeId, leaveTypeId), eq(leaveLedger.kind, "year_end_close")));
  return row?.y ? Number(row.y) : null;
}

/**
 * Append an entry. Returns false if the key was already posted. An entry dated in a year
 * that has already been closed is moved to 1 January of the next open year (with a note),
 * so a late posting never silently rewrites a closed year's carry-over.
 */
export async function postEntry(tx: DbOrTx, e: PostEntry): Promise<boolean> {
  if (e.units === 0) return false;
  let effectiveDate = e.effectiveDate;
  let note = e.note ?? null;
  if (!["year_end_close", "carry_over"].includes(e.kind)) {
    const closed = await lastClosedYear(tx, e.employeeId, e.leaveTypeId);
    const year = Number(effectiveDate.slice(0, 4));
    if (closed !== null && year <= closed) {
      effectiveDate = `${closed + 1}-01-01`;
      note = [note, `Posted after ${year} was closed; counted in ${closed + 1}.`].filter(Boolean).join(" ");
    }
  }
  const rows = await tx
    .insert(leaveLedger)
    .values({
      employeeId: e.employeeId,
      leaveTypeId: e.leaveTypeId,
      kind: e.kind,
      units: e.units,
      effectiveDate,
      idempotencyKey: e.idempotencyKey,
      period: e.period ?? null,
      requestId: e.requestId ?? null,
      policyId: e.policyId ?? null,
      note,
      createdBy: e.createdBy ?? null,
    })
    .onConflictDoNothing({ target: leaveLedger.idempotencyKey })
    .returning({ id: leaveLedger.id });
  return rows.length > 0;
}

export interface BalanceBreakdown {
  leaveTypeId: string;
  /** SUM(units): what can still be requested. */
  available: number;
  /** Net units held by pending requests. */
  pending: number;
  /** Approved leave dated in `year` (net of reversals). */
  used: number;
  /** Accrued in `year`. */
  accrued: number;
  /** Carried into `year`, net of expiry. */
  carriedIn: number;
  /** Manual + calendar adjustments in `year`. */
  adjusted: number;
}

const emptyBalance = (leaveTypeId: string): BalanceBreakdown => ({ leaveTypeId, available: 0, pending: 0, used: 0, accrued: 0, carriedIn: 0, adjusted: 0 });

/** Balance breakdown per leave type for one employee (year-scoped figures for `year`). */
export async function balancesFor(employeeId: string, year: number, conn: DbOrTx = db): Promise<Map<string, BalanceBreakdown>> {
  return (await balancesForMany([employeeId], year, conn)).get(employeeId) ?? new Map();
}

export async function balancesForMany(employeeIds: readonly string[], year: number, conn: DbOrTx = db): Promise<Map<string, Map<string, BalanceBreakdown>>> {
  const out = new Map<string, Map<string, BalanceBreakdown>>();
  if (employeeIds.length === 0) return out;
  const y = String(year);
  const rows = await conn
    .select({
      employeeId: leaveLedger.employeeId,
      leaveTypeId: leaveLedger.leaveTypeId,
      kind: leaveLedger.kind,
      total: sql<string>`sum(${leaveLedger.units})`,
      inYear: sql<string>`sum(${leaveLedger.units}) filter (where to_char(${leaveLedger.effectiveDate}, 'YYYY') = ${y})`,
    })
    .from(leaveLedger)
    .where(inArray(leaveLedger.employeeId, [...employeeIds]))
    .groupBy(leaveLedger.employeeId, leaveLedger.leaveTypeId, leaveLedger.kind);

  for (const r of rows) {
    let byType = out.get(r.employeeId);
    if (!byType) out.set(r.employeeId, (byType = new Map()));
    let b = byType.get(r.leaveTypeId);
    if (!b) byType.set(r.leaveTypeId, (b = emptyBalance(r.leaveTypeId)));
    const total = Number(r.total ?? 0);
    const inYear = Number(r.inYear ?? 0);
    b.available += total;
    switch (r.kind) {
      case "reserve":
      case "release":
        b.pending -= total;
        break;
      case "consume":
      case "reversal":
        b.used -= inYear;
        break;
      case "accrual":
        b.accrued += inYear;
        break;
      case "carry_over":
      case "carry_over_expire":
        b.carriedIn += inYear;
        break;
      case "adjustment":
      case "calendar_adjustment":
        b.adjusted += inYear;
        break;
      default:
        break;
    }
  }
  return out;
}

/** Available balance (SUM of all units) for one employee + type. */
export async function availableUnits(conn: DbOrTx, employeeId: string, leaveTypeId: string, asOf?: string): Promise<number> {
  const [row] = await conn
    .select({ s: sql<string | null>`sum(${leaveLedger.units})` })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.leaveTypeId, leaveTypeId), asOf ? lte(leaveLedger.effectiveDate, asOf) : undefined));
  return Number(row?.s ?? 0);
}

/** SUM(units) per year of the effective date, for one employee + type (leave-year projection). */
export async function sumsByYear(conn: DbOrTx, employeeId: string, leaveTypeId: string, kinds?: LedgerKind[]): Promise<Map<number, number>> {
  const rows = await conn
    .select({ y: sql<string>`to_char(${leaveLedger.effectiveDate}, 'YYYY')`, s: sql<string>`sum(${leaveLedger.units})` })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.employeeId, employeeId), eq(leaveLedger.leaveTypeId, leaveTypeId), kinds?.length ? inArray(leaveLedger.kind, kinds) : undefined))
    .groupBy(sql`1`);
  return new Map(rows.map((r) => [Number(r.y), Number(r.s ?? 0)]));
}

/** Net units per year that an approved request currently consumes (consume + calendar adjustments + reversals). */
export async function requestNetByYear(conn: DbOrTx, requestId: string, kinds: LedgerKind[]): Promise<Map<number, { units: number; leaveTypeId: string; employeeId: string }>> {
  const rows = await conn
    .select({ units: leaveLedger.units, effectiveDate: leaveLedger.effectiveDate, idempotencyKey: leaveLedger.idempotencyKey, leaveTypeId: leaveLedger.leaveTypeId, employeeId: leaveLedger.employeeId })
    .from(leaveLedger)
    .where(and(eq(leaveLedger.requestId, requestId), inArray(leaveLedger.kind, kinds)));
  const out = new Map<number, { units: number; leaveTypeId: string; employeeId: string }>();
  for (const r of rows) {
    // Keys end with ":<year>" for request postings; fall back to the effective date.
    const keyYear = Number(r.idempotencyKey.split(":").pop());
    const year = Number.isInteger(keyYear) && keyYear > 1900 ? keyYear : Number(r.effectiveDate.slice(0, 4));
    const cur = out.get(year);
    if (cur) cur.units += r.units;
    else out.set(year, { units: r.units, leaveTypeId: r.leaveTypeId, employeeId: r.employeeId });
  }
  return out;
}

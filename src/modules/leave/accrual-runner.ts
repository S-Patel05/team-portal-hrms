import "server-only";
import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import { employees } from "@/modules/org/schema";
import { carryExpiryDate, carryOverExpiry, planAccruals, versionOn, yearEndCarry } from "./lib/accrual";
import { availableUnits, lockEmployeeLeave, postEntry } from "./ledger";
import { policyVersions, toPolicyVersion } from "./internal";
import { leaveLedger, leaveRequests, leaveTypes } from "./schema";

/**
 * Idempotent accrual engine (PITFALLS E1/E2). Safe to run any number of times and to
 * backfill: every posting has a deterministic idempotency key.
 *  - accrual:<period>:<employee>:<type>
 *  - yearend:<year>:<employee>:<type>   (close, dated 31 Dec)
 *  - carry:<year>:<employee>:<type>     (carry into the new year, dated 1 Jan)
 *  - carryexpire:<year>:<employee>:<type>
 *
 * A year is closed only when no request with days in that year is still pending (rule 9):
 * the close is computed from a balance that includes every decision for the year, so a
 * hold released (or consumed) later can never land on top of an already-capped carry.
 * Deferred closes are reported and retried on the next run.
 */

export interface AccrualRunResult {
  asOf: string;
  employees: number;
  accruals: number;
  yearEnds: number;
  carryOvers: number;
  expiries: number;
  /** Employee/type year-ends postponed because a request with days in that year is pending. */
  deferredCloses: number;
}

export async function runLeaveAccruals(asOf: string, opts: { employeeIds?: string[]; createdBy?: string | null } = {}): Promise<AccrualRunResult> {
  const result: AccrualRunResult = { asOf, employees: 0, accruals: 0, yearEnds: 0, carryOvers: 0, expiries: 0, deferredCloses: 0 };
  const people = await db
    .select({ id: employees.id, joined: employees.dateOfJoining })
    .from(employees)
    .where(and(eq(employees.status, "active"), opts.employeeIds?.length ? inArray(employees.id, opts.employeeIds) : undefined));
  const types = await db.select().from(leaveTypes).where(eq(leaveTypes.active, true));
  const versionsByType = new Map<string, ReturnType<typeof toPolicyVersion>[]>();
  for (const p of await policyVersions(types.map((t) => t.id))) {
    const list = versionsByType.get(p.leaveTypeId) ?? [];
    list.push(toPolicyVersion(p));
    versionsByType.set(p.leaveTypeId, list);
  }
  const currentYear = Number(asOf.slice(0, 4));

  for (const person of people) {
    if (person.joined > asOf) continue;
    result.employees++;
    for (const type of types) {
      const versions = versionsByType.get(type.id) ?? [];
      if (versions.length === 0) continue;
      try {
        await db.transaction(async (tx) => {
          await lockEmployeeLeave(tx, person.id);

          // 1) Accruals up to the current month.
          for (const p of planAccruals(versions, person.joined, asOf)) {
            const posted = await postEntry(tx, {
              employeeId: person.id,
              leaveTypeId: type.id,
              kind: "accrual",
              units: p.units,
              effectiveDate: p.effectiveDate,
              period: p.period,
              policyId: p.policyId,
              idempotencyKey: `accrual:${p.period}:${person.id}:${type.id}`,
              createdBy: opts.createdBy ?? null,
              note: p.period.length === 4 ? `${type.name} entitlement for ${p.period}` : `Monthly accrual for ${p.period}`,
            });
            if (posted) result.accruals++;
          }

          // 2) Year-end close + carry for every completed year that has ledger activity.
          const [first] = await tx
            .select({ y: sql<string | null>`min(to_char(${leaveLedger.effectiveDate}, 'YYYY'))` })
            .from(leaveLedger)
            .where(and(eq(leaveLedger.employeeId, person.id), eq(leaveLedger.leaveTypeId, type.id)));
          const firstYear = first?.y ? Number(first.y) : null;
          if (firstYear !== null) {
            for (let year = firstYear; year < currentYear; year++) {
              const v = versionOn(versions, `${year + 1}-01-01`) ?? versionOn(versions, `${year}-12-31`);
              if (!v || v.unlimited) continue;
              // Not before every request with days in this year is decided (rule 9).
              const [pending] = await tx
                .select({ id: leaveRequests.id })
                .from(leaveRequests)
                .where(
                  and(
                    eq(leaveRequests.employeeId, person.id),
                    eq(leaveRequests.leaveTypeId, type.id),
                    eq(leaveRequests.status, "pending"),
                    lte(leaveRequests.startDate, `${year}-12-31`),
                    gte(leaveRequests.endDate, `${year}-01-01`),
                  ),
                )
                .limit(1);
              if (pending) {
                const already = await tx
                  .select({ id: leaveLedger.id })
                  .from(leaveLedger)
                  .where(eq(leaveLedger.idempotencyKey, `yearend:${year}:${person.id}:${type.id}`))
                  .limit(1);
                if (already.length === 0) {
                  result.deferredCloses++;
                  logger.info({ employeeId: person.id, leaveTypeId: type.id, year, requestId: pending.id }, "leave year-end deferred: a request with days in that year is still pending");
                  break;
                }
              }
              const balance = await availableUnits(tx, person.id, type.id, `${year}-12-31`);
              const { close, carry } = yearEndCarry(balance, v.carryOverCapUnits);
              if (close !== 0) {
                const posted = await postEntry(tx, {
                  employeeId: person.id,
                  leaveTypeId: type.id,
                  kind: "year_end_close",
                  units: close,
                  effectiveDate: `${year}-12-31`,
                  period: String(year),
                  policyId: v.id,
                  idempotencyKey: `yearend:${year}:${person.id}:${type.id}`,
                  note: `${year} closed`,
                });
                if (posted) result.yearEnds++;
              }
              if (carry > 0) {
                const posted = await postEntry(tx, {
                  employeeId: person.id,
                  leaveTypeId: type.id,
                  kind: "carry_over",
                  units: carry,
                  effectiveDate: `${year + 1}-01-01`,
                  period: String(year + 1),
                  policyId: v.id,
                  idempotencyKey: `carry:${year + 1}:${person.id}:${type.id}`,
                  note: `Carried over from ${year} (cap ${v.carryOverCapUnits / 2} days)`,
                });
                if (posted) result.carryOvers++;
              }
            }
          }

          // 3) Carry-over expiry (FIFO: carried days are used first).
          for (let year = firstYear ?? currentYear; year <= currentYear; year++) {
            const v = versionOn(versions, `${year}-01-01`);
            if (!v) continue;
            const expiry = carryExpiryDate(year, v.carryOverExpiryMonths);
            if (!expiry || expiry > asOf) continue;
            const yearStart = `${year}-01-01`;
            const [agg] = await tx
              .select({
                carried: sql<string>`coalesce(sum(${leaveLedger.units}) filter (where ${leaveLedger.kind} = 'carry_over'), 0)`,
                // Only leave for days IN this year uses carried days: a decision on last
                // year's days that was posted after the close (dated 1 Jan) does not.
                used: sql<string>`coalesce(sum(${leaveLedger.units}) filter (where ${leaveLedger.kind} in ('consume', 'reversal') and coalesce(nullif(split_part(${leaveLedger.idempotencyKey}, ':', 3), ''), to_char(${leaveLedger.effectiveDate}, 'YYYY')) = ${String(year)}), 0)`,
              })
              .from(leaveLedger)
              .where(and(eq(leaveLedger.employeeId, person.id), eq(leaveLedger.leaveTypeId, type.id), gte(leaveLedger.effectiveDate, yearStart), lt(leaveLedger.effectiveDate, expiry)));
            const carried = Number(agg?.carried ?? 0);
            if (carried <= 0) continue;
            const dayBefore = new Date(`${expiry}T00:00:00Z`);
            dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
            const balance = await availableUnits(tx, person.id, type.id, dayBefore.toISOString().slice(0, 10));
            const expire = carryOverExpiry(carried, -Number(agg?.used ?? 0), balance);
            if (expire > 0) {
              const posted = await postEntry(tx, {
                employeeId: person.id,
                leaveTypeId: type.id,
                kind: "carry_over_expire",
                units: -expire,
                effectiveDate: expiry,
                period: String(year),
                policyId: v.id,
                idempotencyKey: `carryexpire:${year}:${person.id}:${type.id}`,
                note: `Unused carried-over days expired on ${expiry}`,
              });
              if (posted) result.expiries++;
            }
          }
        });
      } catch (err) {
        logger.error({ err, employeeId: person.id, leaveTypeId: type.id }, "leave accrual failed for employee/type");
        throw err;
      }
    }
  }
  return result;
}

import "server-only";
import { holidayDatesBetween, leaveBalanceDaysByEmployee, unpaidLeaveDaysByEmployee } from "@/modules/leave/public";
import { logger } from "@/platform/logger";

/**
 * Down-flow queries payroll makes into the LEAVE and HOLIDAYS modules (ARCHITECTURE §2:
 * `leave.unpaidDays(employee, period)`). System-level reads (no actor): the payroll service
 * authorizes the run before calling these. Days may be fractional (half days).
 * If a lookup fails, LOP falls back to manual entry on the run item (lop_source = "manual").
 */

function toTenthsMap(raw: Record<string, number>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) out.set(String(k), Math.round(n * 10));
  }
  return out;
}

/** Unpaid (LOP) leave days per employee for the period, in tenths; null when the lookup fails. */
export async function unpaidLeaveTenths(from: string, to: string, employeeIds: string[]): Promise<Map<string, number> | null> {
  try {
    return toTenthsMap(await unpaidLeaveDaysByEmployee(from, to, employeeIds));
  } catch (err) {
    logger.error({ err }, "unpaidLeaveDaysByEmployee failed; falling back to manual LOP");
    return null;
  }
}

/** Leave balance per employee (days, tenths) as of a date; null when the lookup fails. */
export async function leaveBalanceTenths(asOf: string, employeeIds: string[]): Promise<Map<string, number> | null> {
  try {
    return toTenthsMap(await leaveBalanceDaysByEmployee(asOf, employeeIds));
  } catch (err) {
    logger.error({ err }, "leaveBalanceDaysByEmployee failed");
    return null;
  }
}

/** Company holidays in the period (excluded from working days); [] when the lookup fails. */
export async function holidayDates(from: string, to: string): Promise<string[]> {
  try {
    return await holidayDatesBetween(from, to);
  } catch (err) {
    logger.error({ err }, "holidayDatesBetween failed");
    return [];
  }
}

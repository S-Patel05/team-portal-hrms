import "server-only";
import { and, asc, desc, eq, gt, inArray, lte, ne, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import { assertWritable, authorize, can, whereScoped } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { cancelApprovalRequest, createApprovalRequest, decideApproval, employeesWithPermission } from "@/platform/approvals";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { asCurrency, fromMajor, money, sum, type Money } from "@/platform/money";
import { addDaysToDate, isWorkingDay } from "@/platform/time";
import { employees, employeeWorkSchedules, teamMemberships, teams } from "@/modules/org/schema";
import {
  compensationLines,
  compensationRecords,
  disbursements,
  payLineTypes,
  payrollItemLines,
  payrollItems,
  payrollRuns,
  payrollSettings,
  remittances,
  salarySlips,
  type SlipShowFlags,
} from "./schema";
import { itemTotals, lopDeduction, parseDays, type LopBasis, type RunStatus } from "./calc";
import { monthEnd, periodLabel, toPeriodMonth } from "./slip";
import {
  assertLegalNamesVerified,
  assertRunStatus,
  authorizePayroll,
  canPayroll,
  getPayrollSettingsRow,
  isPayrollStaff,
  lineTypesById,
  loadRun,
  requirePayrollStaff,
  runContributors,
  type LineTypeRow,
} from "./internal";
import { leaveBalanceTenths, unpaidLeaveTenths } from "./integrations";
import { basisDays, compensationForPeriod, lastPaidDay, prorationNote, recordsWithLines, workingCalendar, type CompensationLineDTO, type PeriodComp } from "./period-pay";
import { legalWithWorkSql } from "@/modules/org/legal-name";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";

export * from "./evidence";
export * from "./slips";
export { compensationForPeriod } from "./period-pay";

export const PAYROLL_APPROVAL_TYPE = "payroll.run";

// ============================================================ catalogue + settings

export interface LineTypeDTO {
  id: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  sortOrder: number;
  taxable: boolean;
  recurring: boolean;
  lopBase: boolean;
  system: boolean;
  description: string | null;
  archived: boolean;
}

function toLineTypeDTO(r: LineTypeRow): LineTypeDTO {
  return {
    id: r.id,
    code: r.code,
    label: r.label,
    kind: r.kind,
    sortOrder: r.sortOrder,
    taxable: r.taxable,
    recurring: r.recurring,
    lopBase: r.lopBase,
    system: r.system,
    description: r.description,
    archived: Boolean(r.archivedAt),
  };
}

export async function listLineTypes(actor: Actor, opts: { includeArchived?: boolean } = {}): Promise<LineTypeDTO[]> {
  requirePayrollStaff(actor);
  const rows = await db.select().from(payLineTypes).orderBy(asc(payLineTypes.kind), asc(payLineTypes.sortOrder));
  return rows.filter((r) => opts.includeArchived || !r.archivedAt).map(toLineTypeDTO);
}

function canManageSlipLayout(actor: Actor) {
  return can(actor, "settings.manage") || can(actor, "compensation.manage");
}

export async function updateLineType(
  actor: Actor,
  input: { id: string; label: string; sortOrder: number; taxable: boolean; lopBase: boolean; archived: boolean; description?: string | null },
) {
  assertWritable(actor);
  if (!canManageSlipLayout(actor)) throw new ForbiddenError("Only admins can change the pay line catalogue.");
  const [row] = await db.select().from(payLineTypes).where(eq(payLineTypes.id, input.id));
  if (!row) throw new NotFoundError("Pay line not found.");
  if (row.system && input.archived) throw new DomainError(`"${row.label}" is required by payroll and cannot be archived.`);
  const label = input.label.trim();
  if (!label) throw new DomainError("Give the line a label.", { label: ["Required"] });
  await db
    .update(payLineTypes)
    .set({
      label,
      sortOrder: input.sortOrder,
      taxable: input.taxable,
      lopBase: row.kind === "earning" ? input.lopBase : false,
      description: input.description?.trim() || null,
      archivedAt: input.archived ? (row.archivedAt ?? new Date()) : null,
    })
    .where(eq(payLineTypes.id, row.id));
  await audit(actor, "payroll.line_type.update", { type: "pay_line_type", id: row.id }, { fields: ["label", "sortOrder", "taxable", "lopBase", "archived"] });
}

export async function createLineType(actor: Actor, input: { label: string; kind: "earning" | "deduction"; taxable: boolean; recurring: boolean }) {
  assertWritable(actor);
  if (!canManageSlipLayout(actor)) throw new ForbiddenError("Only admins can change the pay line catalogue.");
  const label = input.label.trim();
  if (!label) throw new DomainError("Give the line a label.", { label: ["Required"] });
  const code = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);
  const [{ maxOrder }] = await db
    .select({ maxOrder: sql<number>`coalesce(max(${payLineTypes.sortOrder}), 0)::int` })
    .from(payLineTypes)
    .where(eq(payLineTypes.kind, input.kind));
  const [row] = await db
    .insert(payLineTypes)
    .values({ code: `${code}_${Date.now().toString(36)}`, label, kind: input.kind, taxable: input.taxable, recurring: input.recurring, sortOrder: maxOrder + 10 })
    .returning();
  await audit(actor, "payroll.line_type.create", { type: "pay_line_type", id: row.id }, { kind: input.kind });
  return toLineTypeDTO(row);
}

export interface PayrollSettingsDTO {
  slipTitle: string;
  footerNote: string;
  signatoryName: string;
  signatoryTitle: string;
  hasSignature: boolean;
  hasStamp: boolean;
  show: SlipShowFlags;
  lopBasis: LopBasis;
  rateDeviationBps: number;
  openingFloat: Money;
  updatedAt: Date;
}

export async function getPayrollSettings(actor: Actor): Promise<PayrollSettingsDTO> {
  requirePayrollStaff(actor);
  const s = await getPayrollSettingsRow();
  return {
    slipTitle: s.slipTitle,
    footerNote: s.footerNote,
    signatoryName: s.signatoryName,
    signatoryTitle: s.signatoryTitle,
    hasSignature: Boolean(s.signatureFileId),
    hasStamp: Boolean(s.stampFileId),
    show: s.show,
    lopBasis: s.lopBasis,
    rateDeviationBps: s.rateDeviationBps,
    openingFloat: money(s.openingFloatMinor, payoutCurrencyOf(await loadRegion())),
    updatedAt: s.updatedAt,
  };
}

export async function updatePayrollSettings(
  actor: Actor,
  input: {
    slipTitle: string;
    footerNote: string;
    signatoryName: string;
    signatoryTitle: string;
    show: SlipShowFlags;
    lopBasis: LopBasis;
    rateDeviationBps: number;
    openingFloat: string;
  },
) {
  assertWritable(actor);
  if (!canManageSlipLayout(actor)) throw new ForbiddenError("Only admins can change the salary slip layout.");
  await getPayrollSettingsRow();
  const openingFloat = fromMajor(input.openingFloat || "0", payoutCurrencyOf(await loadRegion()));
  if (openingFloat.amount < 0) throw new DomainError("The opening float cannot be negative.", { openingFloat: ["Must be zero or more"] });
  await db
    .update(payrollSettings)
    .set({
      slipTitle: input.slipTitle.trim() || "Salary Slip",
      footerNote: input.footerNote.trim(),
      signatoryName: input.signatoryName.trim(),
      signatoryTitle: input.signatoryTitle.trim(),
      show: input.show,
      lopBasis: input.lopBasis,
      rateDeviationBps: input.rateDeviationBps,
      openingFloatMinor: openingFloat.amount,
      updatedBy: actor.employeeId,
    })
    .where(eq(payrollSettings.id, "payroll"));
  await audit(actor, "payroll.settings.update", { type: "payroll_settings", id: "payroll" }, { fields: Object.keys(input) });
}

// ============================================================ compensation (PAY-01)

export type { CompensationLineDTO } from "./period-pay";

export interface CompensationRecordDTO {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
  note: string | null;
  createdAt: Date;
  createdByName: string | null;
  lines: CompensationLineDTO[];
  gross: Money;
  deductions: Money;
  net: Money;
  current: boolean;
}


/** Latest record per employee with effective_from ≤ date (ties: most recently created). */
export async function compensationAsOf(conn: DbOrTx, employeeIds: string[], date: string) {
  if (employeeIds.length === 0) return new Map<string, { recordId: string; lines: CompensationLineDTO[] }>();
  const recs = await conn
    .selectDistinctOn([compensationRecords.employeeId], { id: compensationRecords.id, employeeId: compensationRecords.employeeId })
    .from(compensationRecords)
    .where(and(inArray(compensationRecords.employeeId, employeeIds), lte(compensationRecords.effectiveFrom, date)))
    .orderBy(compensationRecords.employeeId, desc(compensationRecords.effectiveFrom), desc(compensationRecords.createdAt));
  const lines = await recordsWithLines(
    conn,
    recs.map((r) => r.id),
  );
  return new Map(recs.map((r) => [r.employeeId, { recordId: r.id, lines: lines.get(r.id) ?? [] }]));
}

export interface CompensationOverviewRow {
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  department: string;
  status: string;
  effectiveFrom: string | null;
  gross: Money | null;
  net: Money | null;
  records: number;
}

export async function listCompensationOverview(actor: Actor): Promise<CompensationOverviewRow[]> {
  authorize(actor, "compensation.view");
  const people = await db
    .select({
      id: employees.id,
      code: employees.employeeCode,
      // Compensation is an HR record: legal name, with the work name for recognition.
      name: legalWithWorkSql(),
      designation: employees.designation,
      department: employees.department,
      status: employees.status,
    })
    .from(employees)
    .where(and(ne(employees.status, "archived"), whereScoped(actor, "compensation.view", employees.id)))
    .orderBy(asc(employees.employeeCode));
  const today = new Date().toISOString().slice(0, 10);
  const current = await compensationAsOf(
    db,
    people.map((p) => p.id),
    "9999-12-31",
  );
  const counts = await db
    .select({ employeeId: compensationRecords.employeeId, n: sql<number>`count(*)::int` })
    .from(compensationRecords)
    .groupBy(compensationRecords.employeeId);
  const countBy = new Map(counts.map((c) => [c.employeeId, c.n]));
  const effective = await db
    .selectDistinctOn([compensationRecords.employeeId], { employeeId: compensationRecords.employeeId, effectiveFrom: compensationRecords.effectiveFrom })
    .from(compensationRecords)
    .orderBy(compensationRecords.employeeId, desc(compensationRecords.effectiveFrom), desc(compensationRecords.createdAt));
  const effBy = new Map(effective.map((e) => [e.employeeId, e.effectiveFrom]));
  await auditRead(actor, "compensation.list", { type: "compensation" }, { count: people.length, asOf: today });
  return people.map((p) => {
    const c = current.get(p.id);
    const totals = c ? itemTotals(c.lines.map((l) => ({ kind: l.kind, amount: l.amount }))) : null;
    return {
      employeeId: p.id,
      employeeCode: p.code,
      name: p.name,
      designation: p.designation,
      department: p.department,
      status: p.status,
      effectiveFrom: effBy.get(p.id) ?? null,
      gross: totals?.gross ?? null,
      net: totals?.net ?? null,
      records: countBy.get(p.id) ?? 0,
    };
  });
}

export async function getCompensationHistory(actor: Actor, employeeId: string) {
  authorize(actor, "compensation.view", { employeeId });
  const [emp] = await db
    .select({
      id: employees.id,
      code: employees.employeeCode,
      name: legalWithWorkSql(),
      designation: employees.designation,
      department: employees.department,
      dateOfJoining: employees.dateOfJoining,
      status: employees.status,
    })
    .from(employees)
    .where(eq(employees.id, employeeId));
  if (!emp) throw new NotFoundError("Employee not found.");
  const recs = await db
    .select({
      id: compensationRecords.id,
      effectiveFrom: compensationRecords.effectiveFrom,
      reason: compensationRecords.reason,
      note: compensationRecords.note,
      createdAt: compensationRecords.createdAt,
      createdByName: employees.displayName,
    })
    .from(compensationRecords)
    .leftJoin(employees, eq(employees.id, compensationRecords.createdBy))
    .where(eq(compensationRecords.employeeId, employeeId))
    .orderBy(desc(compensationRecords.effectiveFrom), desc(compensationRecords.createdAt));
  const lines = await recordsWithLines(
    db,
    recs.map((r) => r.id),
  );
  const today = new Date().toISOString().slice(0, 10);
  // Effective-to = day before the next later effective date.
  const distinctDates = [...new Set(recs.map((r) => r.effectiveFrom))].sort();
  const currentId = recs.find((r) => r.effectiveFrom <= today)?.id ?? null;
  const records: CompensationRecordDTO[] = recs.map((r, i) => {
    const l = lines.get(r.id) ?? [];
    const t = itemTotals(l.map((x) => ({ kind: x.kind, amount: x.amount })));
    const superseded = recs.slice(0, i).some((o) => o.effectiveFrom === r.effectiveFrom);
    const next = distinctDates.find((d) => d > r.effectiveFrom);
    return {
      id: r.id,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: superseded ? r.effectiveFrom : next ? addDaysToDate(next, -1) : null,
      reason: superseded ? `${r.reason} (superseded same day)` : r.reason,
      note: r.note,
      createdAt: r.createdAt,
      createdByName: r.createdByName,
      lines: l,
      gross: t.gross,
      deductions: t.deductions,
      net: t.net,
      current: r.id === currentId,
    };
  });
  await auditRead(actor, "compensation.read", { type: "employee", id: employeeId }, { records: records.length });
  return { employee: emp, records };
}

export async function createCompensationRecord(
  actor: Actor,
  input: {
    employeeId: string;
    effectiveFrom: string;
    reason: "initial" | "raise" | "promotion" | "adjustment" | "correction";
    note?: string | null;
    lines: { lineTypeId: string; amount: string }[];
  },
) {
  assertWritable(actor);
  authorize(actor, "compensation.manage", { employeeId: input.employeeId }, "Only admins can change compensation.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) throw new DomainError("Pick an effective date.", { effectiveFrom: ["Required"] });
  const [emp] = await db.select({ id: employees.id, status: employees.status }).from(employees).where(eq(employees.id, input.employeeId));
  if (!emp) throw new NotFoundError("Employee not found.");
  const types = await lineTypesById(db);
  // Compensation is set in the company base currency (company settings) and keeps it.
  const { baseCurrency } = await loadRegion();
  const parsed: { lineTypeId: string; amount: Money }[] = [];
  const fieldErrors: Record<string, string[]> = {};
  for (const l of input.lines) {
    const t = types.get(l.lineTypeId);
    if (!t || !t.recurring || t.code === "lop") continue;
    if (!l.amount || !l.amount.trim()) continue;
    try {
      const m = fromMajor(l.amount, baseCurrency);
      if (m.amount < 0) throw new Error("negative");
      if (m.amount > 0) parsed.push({ lineTypeId: t.id, amount: m });
    } catch {
      fieldErrors[`line.${t.id}`] = ["Enter an amount like 1000.00"];
    }
  }
  if (Object.keys(fieldErrors).length) throw new DomainError("Some amounts are not valid.", fieldErrors);
  const basic = [...types.values()].find((t) => t.code === "basic");
  if (!basic || !parsed.some((p) => p.lineTypeId === basic.id)) {
    throw new DomainError("Basic salary is required.", { [`line.${basic?.id ?? "basic"}`]: ["Required"] });
  }
  const totals = itemTotals(
    parsed.map((p) => ({ kind: types.get(p.lineTypeId)!.kind, amount: p.amount })),
    baseCurrency,
  );
  if (totals.net.amount < 0) throw new DomainError("Recurring deductions cannot exceed recurring earnings.");

  return db.transaction(async (tx) => {
    const [rec] = await tx
      .insert(compensationRecords)
      .values({ employeeId: input.employeeId, effectiveFrom: input.effectiveFrom, reason: input.reason, note: input.note?.trim() || null, createdBy: actor.employeeId, currency: baseCurrency })
      .returning();
    await tx.insert(compensationLines).values(parsed.map((p) => ({ recordId: rec.id, lineTypeId: p.lineTypeId, amountMinor: p.amount.amount, currency: baseCurrency })));
    await audit(
      actor,
      "compensation.create",
      { type: "employee", id: input.employeeId },
      { recordId: rec.id, effectiveFrom: input.effectiveFrom, reason: input.reason, lineCount: parsed.length },
      { tx, sensitive: true },
    );
    return { id: rec.id };
  });
}

// ============================================================ runs (PAY-02/03)

export interface RunListRow {
  id: string;
  periodMonth: string;
  periodLabel: string;
  status: RunStatus;
  payDate: string;
  employees: number;
  net: Money;
  pkrDisbursed: Money;
  effectiveRate: string | null;
  preparedByName: string | null;
  updatedAt: Date;
}

export async function listRuns(actor: Actor): Promise<RunListRow[]> {
  requirePayrollStaff(actor);
  const runs = await db
    .select({
      id: payrollRuns.id,
      periodMonth: payrollRuns.periodMonth,
      status: payrollRuns.status,
      payDate: payrollRuns.payDate,
      currency: payrollRuns.currency,
      payoutCurrency: payrollRuns.payoutCurrency,
      updatedAt: payrollRuns.updatedAt,
      preparedByName: employees.displayName,
    })
    .from(payrollRuns)
    .leftJoin(employees, eq(employees.id, payrollRuns.preparedBy))
    .orderBy(desc(payrollRuns.periodMonth));
  if (runs.length === 0) return [];
  const ids = runs.map((r) => r.id);
  const [itemAgg, disbAgg, rems] = await Promise.all([
    db
      .select({ runId: payrollItems.runId, n: sql<number>`count(*)::int`, net: sql<string>`coalesce(sum(${payrollItems.netMinor}),0)` })
      .from(payrollItems)
      .where(inArray(payrollItems.runId, ids))
      .groupBy(payrollItems.runId),
    db
      .select({ runId: disbursements.runId, pkr: sql<string>`coalesce(sum(${disbursements.pkrAmountMinor}),0)` })
      .from(disbursements)
      .where(and(inArray(disbursements.runId, ids), sql`${disbursements.voidedAt} IS NULL`))
      .groupBy(disbursements.runId),
    db
      .select({ runId: remittances.runId, rate: remittances.effectiveRate })
      .from(remittances)
      .where(and(inArray(remittances.runId, ids), sql`${remittances.voidedAt} IS NULL`)),
  ]);
  const items = new Map(itemAgg.map((i) => [i.runId, i]));
  const disb = new Map(disbAgg.map((d) => [d.runId, Number(d.pkr)]));
  const rate = new Map(rems.map((r) => [r.runId, r.rate]));
  return runs.map((r) => ({
    id: r.id,
    periodMonth: r.periodMonth,
    periodLabel: periodLabel(r.periodMonth),
    status: r.status,
    payDate: r.payDate,
    employees: items.get(r.id)?.n ?? 0,
    net: money(Number(items.get(r.id)?.net ?? 0), asCurrency(r.currency)),
    pkrDisbursed: money(disb.get(r.id) ?? 0, asCurrency(r.payoutCurrency, asCurrency(r.currency))),
    effectiveRate: rate.get(r.id) ? normalizeRate(rate.get(r.id)!) : null,
    preparedByName: r.preparedByName,
    updatedAt: r.updatedAt,
  }));
}

/** numeric(20,10) "280.1234560000" → "280.123456". */
export function normalizeRate(rate: string): string {
  const [w, f = ""] = rate.split(".");
  const frac = f.slice(0, 6).padEnd(6, "0");
  return `${w}.${frac}`;
}


function lastWorkingDay(from: string, to: string, cal: { workWeek: number[]; holidays: string[] }): string {
  for (let d = to; d >= from; d = addDaysToDate(d, -1)) if (isWorkingDay(d, cal)) return d;
  return to;
}


interface DraftItemInput {
  employeeId: string;
  dateOfJoining: string;
  /** Last working day when the person leaves inside the period (paid up to and including it). */
  lastDay: string | null;
  comp: PeriodComp;
  leaveLop: number | null;
  leaveBalance: number | null;
}

async function insertDraftItem(
  tx: DbOrTx,
  run: { id: string; periodMonth: string; workingDays: number; currency: string },
  cal: { workWeek: number[]; holidays: string[] },
  input: DraftItemInput,
  types: Map<string, LineTypeRow>,
  lopBasis: LopBasis,
  lopLine: LineTypeRow,
) {
  const from = run.periodMonth;
  const to = monthEnd(run.periodMonth);
  // Mid-month joiners and leavers: the days before joining / after the last working day are
  // unpaid, counted in the LOP basis' own unit (working days, or calendar days for calendar_30).
  const unit = lopBasis === "calendar_30" ? "calendar days" : "working days";
  let joinTenths = 0;
  if (input.dateOfJoining > from && input.dateOfJoining <= to) {
    joinTenths = basisDays(from, addDaysToDate(input.dateOfJoining, -1), cal, lopBasis) * 10;
  }
  let leftTenths = 0;
  if (input.lastDay && input.lastDay >= from && input.lastDay < to) {
    leftTenths = basisDays(addDaysToDate(input.lastDay, 1), to, cal, lopBasis) * 10;
  }
  const lopTenths = Math.min(lopCapTenths(run.workingDays, lopBasis), joinTenths + leftTenths + (input.leaveLop ?? 0));
  const lopSource = input.leaveLop !== null ? "leave" : joinTenths + leftTenths > 0 ? "manual" : "none";
  const notes = [
    joinTenths > 0 ? `Joined ${input.dateOfJoining}: ${joinTenths / 10} ${unit} before joining are unpaid.` : null,
    leftTenths > 0 ? `Last working day ${input.lastDay}: ${leftTenths / 10} ${unit} after it are unpaid.` : null,
    prorationNote(input.comp.changes, lopBasis),
  ].filter(Boolean);
  const currency = asCurrency(run.currency);
  const base = sum(
    input.comp.lines.filter((l) => l.kind === "earning" && types.get(l.lineTypeId)?.lopBase).map((l) => l.amount),
    currency,
  );
  const lop = lopDeduction(base, lopTenths, run.workingDays, lopBasis);
  const lines = input.comp.lines.filter((l) => l.amount.amount > 0 && l.code !== "lop");
  const calcLines = [...lines.map((l) => ({ kind: l.kind, amount: l.amount })), { kind: "deduction" as const, amount: lop }];
  const t = itemTotals(calcLines, currency);
  const [item] = await tx
    .insert(payrollItems)
    .values({
      runId: run.id,
      employeeId: input.employeeId,
      compensationRecordId: input.comp.recordId,
      currency,
      grossMinor: t.gross.amount,
      deductionsMinor: t.deductions.amount,
      netMinor: t.net.amount,
      workingDays: run.workingDays,
      lopDaysTenths: lopTenths,
      lopSource,
      leaveBalanceTenths: input.leaveBalance,
      note: notes.length ? notes.join(" ") : null,
    })
    .returning();
  const rows: (typeof payrollItemLines.$inferInsert)[] = lines.map((l) => ({
    itemId: item.id,
    lineTypeId: l.lineTypeId,
    kind: l.kind,
    amountMinor: l.amount.amount,
    currency,
    source: "compensation",
  }));
  if (lop.amount > 0) rows.push({ itemId: item.id, lineTypeId: lopLine.id, kind: "deduction", amountMinor: lop.amount, currency, source: "lop" });
  if (rows.length) await tx.insert(payrollItemLines).values(rows);
  return item;
}

/** Most LOP tenths an item can carry: the whole basis (working days, or 30 calendar days). */
function lopCapTenths(workingDays: number, basis: LopBasis): number {
  return (basis === "calendar_30" ? 30 : workingDays) * 10;
}

/**
 * People paid in a period (PAY-02): everyone active who joined by the period end, plus anyone
 * who LEFT inside the period (deactivated, or with a last working date in it), paid up to their
 * last working day. Returns, separately, active people left out for lack of compensation, so
 * the run can warn about them instead of dropping them silently.
 */
async function eligibleEmployees(
  conn: DbOrTx,
  periodMonth: string,
  cal: { workWeek: number[]; holidays: string[] },
  basis: LopBasis,
  onlyIds?: string[],
) {
  const periodEnd = monthEnd(periodMonth);
  const rows = await conn
    .select({
      id: employees.id,
      code: employees.employeeCode,
      name: legalWithWorkSql(),
      dateOfJoining: employees.dateOfJoining,
      status: employees.status,
      deactivatedAt: employees.deactivatedAt,
      timezone: employees.timezone,
      lastWorkingDate: employeeWorkSchedules.lastWorkingDate,
    })
    .from(employees)
    .leftJoin(employeeWorkSchedules, eq(employeeWorkSchedules.employeeId, employees.id))
    .where(
      and(
        ne(employees.status, "archived"),
        lte(employees.dateOfJoining, periodEnd),
        onlyIds ? inArray(employees.id, onlyIds.length ? onlyIds : ["00000000-0000-0000-0000-000000000000"]) : undefined,
      ),
    )
    .orderBy(asc(employees.employeeCode));
  const inPeriod = rows
    .map((r) => {
      return { ...r, lastDay: lastPaidDay(r) };
    })
    .filter((r) => (r.status === "active" ? !r.lastDay || r.lastDay >= periodMonth : r.lastDay !== null && r.lastDay >= periodMonth));
  const comp = await compensationForPeriod(
    conn,
    inPeriod.map((p) => p.id),
    periodMonth,
    periodEnd,
    cal,
    basis,
  );
  return {
    people: inPeriod.filter((p) => comp.has(p.id)).map((p) => ({ id: p.id, dateOfJoining: p.dateOfJoining, lastDay: p.lastDay, comp: comp.get(p.id)! })),
    uncompensated: inPeriod.filter((p) => p.status === "active" && !comp.has(p.id)).map((p) => ({ id: p.id, code: p.code, name: p.name })),
  };
}

/** Active people left out of a draft/in-review run because they have no compensation for it. */
export async function listUncompensated(conn: DbOrTx, periodMonth: string) {
  const cal = await workingCalendar(conn, periodMonth, monthEnd(periodMonth));
  const settings = await getPayrollSettingsRow(conn);
  return (await eligibleEmployees(conn, periodMonth, cal, settings.lopBasis)).uncompensated;
}

/** Draft a monthly run with one line per active, compensated employee (PAY-02). */
export async function createRun(actor: Actor, input: { period: string; payDate?: string | null; notes?: string | null }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  const periodMonth = toPeriodMonth(input.period);
  const periodEnd = monthEnd(periodMonth);
  const [existing] = await db.select({ id: payrollRuns.id }).from(payrollRuns).where(eq(payrollRuns.periodMonth, periodMonth));
  if (existing) throw new ConflictError(`A payroll run for ${periodLabel(periodMonth)} already exists.`);
  // Periods run in order: once a later month is reconciled its payout float has been carried
  // forward, so an earlier month can no longer be slotted in behind it.
  const [later] = await db
    .select({ periodMonth: payrollRuns.periodMonth })
    .from(payrollRuns)
    .where(and(gt(payrollRuns.periodMonth, periodMonth), inArray(payrollRuns.status, ["reconciled", "published", "closed"])))
    .orderBy(desc(payrollRuns.periodMonth))
    .limit(1);
  if (later) {
    throw new ConflictError(`${periodLabel(later.periodMonth)} is already reconciled, so a run for an earlier month can no longer be added. Record a correction on the later run instead.`);
  }
  const cal = await workingCalendar(db, periodMonth, periodEnd);
  const payDate = input.payDate || lastWorkingDay(periodMonth, periodEnd, cal);
  const settings = await getPayrollSettingsRow();
  // Each run freezes the company currencies it starts with (company settings): net pay in the base
  // currency, paid out in the payout currency (the same currency when payroll is not cross-border).
  const region = await loadRegion();
  const types = await lineTypesById(db);
  const lopLine = [...types.values()].find((t) => t.code === "lop");
  if (!lopLine) throw new DomainError("The LOP deduction line is missing from the catalogue.");

  const { people, uncompensated } = await eligibleEmployees(db, periodMonth, cal, settings.lopBasis);
  if (people.length === 0) throw new DomainError("No active employee has compensation recorded for this period. Record compensation first.");
  const ids = people.map((p) => p.id);
  const [lop, balances] = await Promise.all([unpaidLeaveTenths(periodMonth, periodEnd, ids), leaveBalanceTenths(periodEnd, ids)]);

  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(payrollRuns)
      .values({ periodMonth, payDate, workingDays: cal.workingDays, notes: input.notes?.trim() || null, preparedBy: actor.employeeId, currency: region.baseCurrency, payoutCurrency: payoutCurrencyOf(region) })
      .returning();
    for (const p of people) {
      await insertDraftItem(
        tx,
        run,
        cal,
        { employeeId: p.id, dateOfJoining: p.dateOfJoining, lastDay: p.lastDay, comp: p.comp, leaveLop: lop ? (lop.get(p.id) ?? 0) : null, leaveBalance: balances?.get(p.id) ?? null },
        types,
        settings.lopBasis,
        lopLine,
      );
    }
    await audit(
      actor,
      "payroll.run.create",
      { type: "payroll_run", id: run.id },
      { period: periodMonth, employees: people.length, lopFromLeave: Boolean(lop), leftOut: uncompensated.length },
      { tx, sensitive: true },
    );
    return { id: run.id, uncompensated };
  });
}

/** Rebuild draft items from current compensation and leave (keeps nothing manual). */
export async function regenerateRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "rebuild it");
    const periodEnd = monthEnd(run.periodMonth);
    const cal = await workingCalendar(tx, run.periodMonth, periodEnd);
    const settings = await getPayrollSettingsRow(tx);
    const types = await lineTypesById(tx);
    const lopLine = [...types.values()].find((t) => t.code === "lop")!;
    const items = await tx.select({ id: payrollItems.id }).from(payrollItems).where(eq(payrollItems.runId, run.id));
    if (items.length) {
      await tx.delete(payrollItemLines).where(
        inArray(
          payrollItemLines.itemId,
          items.map((i) => i.id),
        ),
      );
      await tx.delete(payrollItems).where(eq(payrollItems.runId, run.id));
    }
    await tx.update(payrollRuns).set({ workingDays: cal.workingDays }).where(eq(payrollRuns.id, run.id));
    const { people, uncompensated } = await eligibleEmployees(tx, run.periodMonth, cal, settings.lopBasis);
    const ids = people.map((p) => p.id);
    const [lop, balances] = await Promise.all([unpaidLeaveTenths(run.periodMonth, periodEnd, ids), leaveBalanceTenths(periodEnd, ids)]);
    for (const p of people) {
      await insertDraftItem(
        tx,
        { ...run, workingDays: cal.workingDays },
        cal,
        { employeeId: p.id, dateOfJoining: p.dateOfJoining, lastDay: p.lastDay, comp: p.comp, leaveLop: lop ? (lop.get(p.id) ?? 0) : null, leaveBalance: balances?.get(p.id) ?? null },
        types,
        settings.lopBasis,
        lopLine,
      );
    }
    await audit(actor, "payroll.run.regenerate", { type: "payroll_run", id: run.id }, { employees: people.length, leftOut: uncompensated.length }, { tx, sensitive: true });
    return { employees: people.length, uncompensated };
  });
}

/** Nobody changes, adds or removes their OWN pay line (PITFALLS C5): another preparer must. */
function assertNotOwnLine(actor: Actor, employeeId: string) {
  if (employeeId === actor.employeeId) {
    throw new ForbiddenError("You cannot change your own pay line. Ask another payroll preparer to make this change.");
  }
}

/** Edit one employee's lines / LOP days on a draft run. LOP amount is always computed. */
export async function updateRunItem(
  actor: Actor,
  input: { itemId: string; lopDays: string; note?: string | null; lines: { lineTypeId: string; amount: string; note?: string | null }[] },
) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(payrollItems).where(eq(payrollItems.id, input.itemId)).for("update");
    if (!item) throw new NotFoundError("Run item not found.");
    assertNotOwnLine(actor, item.employeeId);
    const run = await loadRun(tx, item.runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "edit pay lines");
    let lopTenths: number;
    try {
      lopTenths = parseDays(input.lopDays || "0");
    } catch (e) {
      throw new DomainError((e as Error).message, { lopDays: ["Use a number like 1 or 1.5"] });
    }
    const types = await lineTypesById(tx);
    const settings = await getPayrollSettingsRow(tx);
    if (lopTenths > lopCapTenths(run.workingDays, settings.lopBasis)) {
      throw new DomainError(settings.lopBasis === "calendar_30" ? "LOP days cannot exceed 30 days." : "LOP days cannot exceed the working days in the period.", { lopDays: ["Too many days"] });
    }
    // The period's compensation (prorated when pay changed mid-month) tells "from
    // compensation" lines apart from manual ones and defines the LOP base lines.
    const cal = await workingCalendar(tx, run.periodMonth, monthEnd(run.periodMonth));
    const periodComp = (await compensationForPeriod(tx, [item.employeeId], run.periodMonth, monthEnd(run.periodMonth), cal, settings.lopBasis)).get(item.employeeId);
    const compLines = periodComp?.lines ?? [];
    const compBy = new Map(compLines.map((l) => [l.lineTypeId, l.amount.amount]));
    const fieldErrors: Record<string, string[]> = {};
    const parsed: { lineTypeId: string; kind: "earning" | "deduction"; amount: Money; note: string | null }[] = [];
    for (const l of input.lines) {
      const t = types.get(l.lineTypeId);
      if (!t || t.code === "lop") continue;
      if (!l.amount?.trim()) continue;
      try {
        const m = fromMajor(l.amount, asCurrency(run.currency));
        if (m.amount < 0) throw new Error("negative");
        if (m.amount > 0) parsed.push({ lineTypeId: t.id, kind: t.kind, amount: m, note: l.note?.trim() || null });
      } catch {
        fieldErrors[`line.${t.id}`] = ["Enter an amount like 250.00"];
      }
    }
    if (Object.keys(fieldErrors).length) throw new DomainError("Some amounts are not valid.", fieldErrors);
    const base = sum(
      parsed.filter((p) => p.kind === "earning" && types.get(p.lineTypeId)?.lopBase && compBy.has(p.lineTypeId)).map((p) => p.amount),
      asCurrency(run.currency),
    );
    const lop = lopDeduction(base, lopTenths, run.workingDays, settings.lopBasis);
    const lopLine = [...types.values()].find((t) => t.code === "lop")!;
    const t = itemTotals([...parsed.map((p) => ({ kind: p.kind, amount: p.amount })), { kind: "deduction", amount: lop }], asCurrency(run.currency));
    if (t.net.amount < 0) throw new DomainError("Deductions cannot exceed gross earnings for this employee.");

    await tx.delete(payrollItemLines).where(eq(payrollItemLines.itemId, item.id));
    const rows: (typeof payrollItemLines.$inferInsert)[] = parsed.map((p) => ({
      itemId: item.id,
      lineTypeId: p.lineTypeId,
      kind: p.kind,
      amountMinor: p.amount.amount,
      currency: asCurrency(run.currency),
      source: compBy.get(p.lineTypeId) === p.amount.amount ? "compensation" : "manual",
      note: p.note,
    }));
    if (lop.amount > 0) rows.push({ itemId: item.id, lineTypeId: lopLine.id, kind: "deduction", amountMinor: lop.amount, currency: asCurrency(run.currency), source: "lop" });
    if (rows.length) await tx.insert(payrollItemLines).values(rows);
    await tx
      .update(payrollItems)
      .set({
        grossMinor: t.gross.amount,
        deductionsMinor: t.deductions.amount,
        netMinor: t.net.amount,
        lopDaysTenths: lopTenths,
        lopSource: lopTenths === item.lopDaysTenths ? item.lopSource : lopTenths === 0 ? "none" : "manual",
        note: input.note === undefined ? item.note : input.note?.trim() || null,
      })
      .where(eq(payrollItems.id, item.id));
    await audit(actor, "payroll.item.update", { type: "payroll_item", id: item.id }, { runId: run.id, employeeId: item.employeeId, lines: rows.length }, { tx, sensitive: true });
    return { net: t.net };
  });
}

export async function removeRunItem(actor: Actor, itemId: string, reason: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  if (!reason.trim()) throw new DomainError("Say why this person is excluded from the run.", { reason: ["Required"] });
  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(payrollItems).where(eq(payrollItems.id, itemId)).for("update");
    if (!item) throw new NotFoundError("Run item not found.");
    assertNotOwnLine(actor, item.employeeId);
    const run = await loadRun(tx, item.runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "remove people");
    await tx.delete(payrollItemLines).where(eq(payrollItemLines.itemId, item.id));
    await tx.delete(payrollItems).where(eq(payrollItems.id, item.id));
    await audit(actor, "payroll.item.remove", { type: "payroll_run", id: run.id }, { employeeId: item.employeeId, reason: reason.trim() }, { tx, sensitive: true });
  });
}

export async function addRunItem(actor: Actor, runId: string, employeeId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  assertNotOwnLine(actor, employeeId);
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "add people");
    const periodEnd = monthEnd(run.periodMonth);
    const [dup] = await tx.select({ id: payrollItems.id }).from(payrollItems).where(and(eq(payrollItems.runId, run.id), eq(payrollItems.employeeId, employeeId)));
    if (dup) throw new ConflictError("This person is already in the run.");
    const cal = await workingCalendar(tx, run.periodMonth, periodEnd);
    const settings = await getPayrollSettingsRow(tx);
    const {
      people: [p],
    } = await eligibleEmployees(tx, run.periodMonth, cal, settings.lopBasis, [employeeId]);
    if (!p) throw new DomainError("This person was not employed in the period or has no compensation for it.");
    const types = await lineTypesById(tx);
    const lopLine = [...types.values()].find((t) => t.code === "lop")!;
    const [lop, balances] = await Promise.all([unpaidLeaveTenths(run.periodMonth, periodEnd, [employeeId]), leaveBalanceTenths(periodEnd, [employeeId])]);
    const item = await insertDraftItem(
      tx,
      run,
      cal,
      { employeeId, dateOfJoining: p.dateOfJoining, lastDay: p.lastDay, comp: p.comp, leaveLop: lop ? (lop.get(employeeId) ?? 0) : null, leaveBalance: balances?.get(employeeId) ?? null },
      types,
      settings.lopBasis,
      lopLine,
    );
    await audit(actor, "payroll.item.add", { type: "payroll_run", id: run.id }, { employeeId }, { tx, sensitive: true });
    return { id: item.id };
  });
}

export async function deleteDraftRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "delete it");
    const items = await tx.select({ id: payrollItems.id }).from(payrollItems).where(eq(payrollItems.runId, run.id));
    if (items.length)
      await tx.delete(payrollItemLines).where(
        inArray(
          payrollItemLines.itemId,
          items.map((i) => i.id),
        ),
      );
    await tx.delete(payrollItems).where(eq(payrollItems.runId, run.id));
    await tx.delete(payrollRuns).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.run.delete", { type: "payroll_run", id: run.id }, { period: run.periodMonth }, { tx, sensitive: true });
  });
}

/** Draft → In review: opens an approval request for a DIFFERENT user (maker-checker, PAY-03). */
export async function submitRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["draft"], "submit it for review");
    const [agg] = await tx
      .select({ n: sql<number>`count(*)::int`, net: sql<string>`coalesce(sum(${payrollItems.netMinor}),0)` })
      .from(payrollItems)
      .where(eq(payrollItems.runId, run.id));
    if (!agg || agg.n === 0) throw new DomainError("Add at least one employee before submitting.");
    const people = await tx.select({ id: payrollItems.employeeId }).from(payrollItems).where(eq(payrollItems.runId, run.id));
    await assertLegalNamesVerified(
      tx,
      people.map((p) => p.id),
    );
    // Maker-checker: nobody who built or changed the run (or submits it) may approve it.
    const makers = await runContributors(tx, run);
    makers.add(actor.employeeId);
    const approvers = (await employeesWithPermission("payroll.approve", tx)).filter((id) => !makers.has(id));
    if (approvers.length === 0) {
      throw new DomainError("No payroll approver is left who did not build or change this run. A different person must approve it.");
    }
    const label = periodLabel(run.periodMonth);
    // The approver sees who is NOT being paid for lack of compensation (PAY-02).
    const inRun = new Set(people.map((p) => p.id));
    const leftOut = (await listUncompensated(tx, run.periodMonth)).filter((u) => !inRun.has(u.id));
    const req = await createApprovalRequest(tx, {
      type: PAYROLL_APPROVAL_TYPE,
      subjectType: "payroll_run",
      subjectId: run.id,
      requesterId: actor.employeeId,
      title: `Payroll for ${label}`,
      summary: `${agg.n} employees${leftOut.length ? ` · ${leftOut.length} active ${leftOut.length === 1 ? "person has" : "people have"} no compensation and ${leftOut.length === 1 ? "is" : "are"} not paid` : ""}`,
      href: `/payroll/runs/${run.id}`,
      data: { periodMonth: run.periodMonth, preparedBy: run.preparedBy, leftOutCount: leftOut.length },
      steps: [{ label: "Payroll approver", approverIds: approvers }],
    });
    await tx
      .update(payrollRuns)
      .set({ status: "in_review", submittedAt: new Date(), approvalRequestId: req.id, approvalComment: null })
      .where(and(eq(payrollRuns.id, run.id), eq(payrollRuns.status, "draft")));
    await audit(actor, "payroll.run.submit", { type: "payroll_run", id: run.id }, { approvalRequestId: req.id, employees: agg.n }, { tx, sensitive: true });
    return { approvalRequestId: req.id };
  });
}

/** In review → Draft by the submitter (cancels the pending approval). */
export async function withdrawRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.prepare");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["in_review"], "withdraw it");
    if (!run.approvalRequestId) throw new ConflictError("This run has no pending approval.");
    await cancelApprovalRequest(tx, actor, run.approvalRequestId);
    await tx.update(payrollRuns).set({ status: "draft", submittedAt: null, approvalRequestId: null }).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.run.withdraw", { type: "payroll_run", id: run.id }, {}, { tx, sensitive: true });
  });
}

/** Approve / send back from the run page; the approvals kernel enforces approver identity. */
export async function decideRun(actor: Actor, input: { runId: string; decision: "approved" | "rejected"; comment?: string | null }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.approve");
  const run = await loadRun(db, input.runId);
  assertRunStatus(run, ["in_review"], "approve or reject it");
  if (run.preparedBy === actor.employeeId) {
    await audit(actor, "payroll.run.approve", { type: "payroll_run", id: run.id }, { reason: "maker-checker" }, { outcome: "denied" });
    throw new ForbiddenError("You prepared this run, so a different person must approve it.");
  }
  if (input.decision === "approved" && (await runContributors(db, run)).has(actor.employeeId)) {
    await audit(actor, "payroll.run.approve", { type: "payroll_run", id: run.id }, { reason: "maker-checker" }, { outcome: "denied" });
    throw new ForbiddenError("You changed this run, so a different person must approve it.");
  }
  if (!run.approvalRequestId) throw new ConflictError("This run has no pending approval.");
  return decideApproval(actor, { requestId: run.approvalRequestId, decision: input.decision, comment: input.comment });
}

// ============================================================ run detail

export interface RunItemDTO {
  id: string;
  employeeId: string;
  employeeCode: string;
  name: string;
  designation: string;
  teamName: string | null;
  bankName: string | null;
  accountLast4: string | null;
  gross: Money;
  deductions: Money;
  net: Money;
  workingDays: number;
  lopDaysTenths: number;
  lopSource: string;
  leaveBalanceTenths: number | null;
  note: string | null;
  /** The legal name is an unverified placeholder: the run cannot be submitted or published. */
  legalNameNeedsReview: boolean;
  lines: { lineTypeId: string; code: string; label: string; kind: "earning" | "deduction"; amount: Money; source: string; note: string | null }[];
}

export async function getRunItems(conn: DbOrTx, runId: string): Promise<RunItemDTO[]> {
  const rows = await conn
    .select({
      id: payrollItems.id,
      employeeId: payrollItems.employeeId,
      code: employees.employeeCode,
      // Payroll run lines carry the LEGAL name (work name in brackets for recognition).
      name: legalWithWorkSql(),
      designation: employees.designation,
      bankName: employees.bankName,
      last4: employees.bankAccountLast4,
      currency: payrollItems.currency,
      gross: payrollItems.grossMinor,
      deductions: payrollItems.deductionsMinor,
      net: payrollItems.netMinor,
      workingDays: payrollItems.workingDays,
      lop: payrollItems.lopDaysTenths,
      lopSource: payrollItems.lopSource,
      balance: payrollItems.leaveBalanceTenths,
      note: payrollItems.note,
      legalNameNeedsReview: employees.legalNameNeedsReview,
    })
    .from(payrollItems)
    .innerJoin(employees, eq(employees.id, payrollItems.employeeId))
    .where(eq(payrollItems.runId, runId))
    .orderBy(asc(employees.employeeCode));
  const ids = rows.map((r) => r.id);
  const lines = ids.length
    ? await conn
        .select({
          itemId: payrollItemLines.itemId,
          lineTypeId: payrollItemLines.lineTypeId,
          code: payLineTypes.code,
          label: payLineTypes.label,
          kind: payrollItemLines.kind,
          amount: payrollItemLines.amountMinor,
          currency: payrollItemLines.currency,
          source: payrollItemLines.source,
          note: payrollItemLines.note,
        })
        .from(payrollItemLines)
        .innerJoin(payLineTypes, eq(payLineTypes.id, payrollItemLines.lineTypeId))
        .where(inArray(payrollItemLines.itemId, ids))
        .orderBy(asc(payLineTypes.kind), asc(payLineTypes.sortOrder))
    : [];
  const teamRows = rows.length
    ? await conn
        .select({ employeeId: teamMemberships.employeeId, name: teams.name })
        .from(teamMemberships)
        .innerJoin(teams, eq(teams.id, teamMemberships.teamId))
        .where(
          and(
            inArray(
              teamMemberships.employeeId,
              rows.map((r) => r.employeeId),
            ),
            eq(teamMemberships.isPrimary, true),
            sql`${teamMemberships.leftAt} IS NULL`,
          ),
        )
    : [];
  const teamBy = new Map(teamRows.map((t) => [t.employeeId, t.name]));
  const byItem = new Map<string, RunItemDTO["lines"]>();
  for (const l of lines) {
    const list = byItem.get(l.itemId) ?? [];
    list.push({ lineTypeId: l.lineTypeId, code: l.code, label: l.label, kind: l.kind, amount: money(l.amount, asCurrency(l.currency)), source: l.source, note: l.note });
    byItem.set(l.itemId, list);
  }
  return rows.map((r) => ({
    id: r.id,
    employeeId: r.employeeId,
    employeeCode: r.code,
    name: r.name,
    designation: r.designation,
    teamName: teamBy.get(r.employeeId) ?? null,
    bankName: r.bankName,
    accountLast4: r.last4,
    gross: money(r.gross, asCurrency(r.currency)),
    deductions: money(r.deductions, asCurrency(r.currency)),
    net: money(r.net, asCurrency(r.currency)),
    workingDays: r.workingDays,
    lopDaysTenths: r.lop,
    lopSource: r.lopSource,
    leaveBalanceTenths: r.balance,
    note: r.note,
    legalNameNeedsReview: r.legalNameNeedsReview,
    lines: byItem.get(r.id) ?? [],
  }));
}

export interface RunPermissions {
  prepare: boolean;
  approve: boolean;
  disburse: boolean;
  publish: boolean;
  isPreparer: boolean;
  /** Built or changed the run (preparer, line editors, submitter): cannot approve it. */
  isContributor: boolean;
}

export async function getRunSummary(actor: Actor, runId: string) {
  requirePayrollStaff(actor);
  const run = await loadRun(db, runId);
  const people = await db
    .select({ id: employees.id, name: legalWithWorkSql() })
    .from(employees)
    .where(inArray(employees.id, [run.preparedBy, run.approvedBy, run.reconciledBy, run.publishedBy, run.closedBy].filter((x): x is string => Boolean(x))));
  const nameOf = (id: string | null) => (id ? (people.find((p) => p.id === id)?.name ?? null) : null);
  const items = await getRunItems(db, run.id);
  const runCurrency = asCurrency(run.currency);
  const totals = {
    gross: sum(
      items.map((i) => i.gross),
      runCurrency,
    ),
    deductions: sum(
      items.map((i) => i.deductions),
      runCurrency,
    ),
    net: sum(
      items.map((i) => i.net),
      runCurrency,
    ),
  };
  const [slipAgg] = await db
    .select({ n: sql<number>`count(*)::int`, rendered: sql<number>`count(${salarySlips.pdfFileId})::int` })
    .from(salarySlips)
    .where(eq(salarySlips.runId, run.id));
  await auditRead(actor, "payroll.run.read", { type: "payroll_run", id: run.id });
  const permissions: RunPermissions = {
    prepare: canPayroll(actor, "payroll.prepare"),
    approve: canPayroll(actor, "payroll.approve"),
    disburse: canPayroll(actor, "payroll.disburse"),
    publish: canPayroll(actor, "payroll.publish"),
    isPreparer: run.preparedBy === actor.employeeId,
    isContributor: (await runContributors(db, run)).has(actor.employeeId),
  };
  // Active people who are NOT in the run because they have no compensation (PAY-02 warning).
  const inRun = new Set(items.map((i) => i.employeeId));
  const uncompensated = ["draft", "in_review"].includes(run.status) ? (await listUncompensated(db, run.periodMonth)).filter((u) => !inRun.has(u.id)) : [];
  return {
    run: {
      id: run.id,
      periodMonth: run.periodMonth,
      periodLabel: periodLabel(run.periodMonth),
      status: run.status,
      payDate: run.payDate,
      currency: runCurrency,
      payoutCurrency: asCurrency(run.payoutCurrency, runCurrency),
      workingDays: run.workingDays,
      notes: run.notes,
      approvalRequestId: run.approvalRequestId,
      approvalComment: run.approvalComment,
      preparedByName: nameOf(run.preparedBy),
      preparedAt: run.preparedAt,
      submittedAt: run.submittedAt,
      approvedByName: nameOf(run.approvedBy),
      approvedAt: run.approvedAt,
      fundedAt: run.fundedAt,
      disbursingAt: run.disbursingAt,
      reconciledByName: nameOf(run.reconciledBy),
      reconciledAt: run.reconciledAt,
      publishedByName: nameOf(run.publishedBy),
      publishedAt: run.publishedAt,
      closedByName: nameOf(run.closedBy),
      closedAt: run.closedAt,
    },
    items,
    totals,
    slips: { total: slipAgg?.n ?? 0, rendered: slipAgg?.rendered ?? 0 },
    permissions,
    uncompensated,
  };
}

/** Active employees not yet in a draft run (for "add person"). */
export async function listAddableEmployees(actor: Actor, runId: string) {
  authorizePayroll(actor, "payroll.prepare");
  const run = await loadRun(db, runId);
  const inRun = await db.select({ id: payrollItems.employeeId }).from(payrollItems).where(eq(payrollItems.runId, run.id));
  const cal = await workingCalendar(db, run.periodMonth, monthEnd(run.periodMonth));
  const settings = await getPayrollSettingsRow();
  // Never offer the actor their own line (they cannot add themselves, PITFALLS C5).
  const eligible = (await eligibleEmployees(db, run.periodMonth, cal, settings.lopBasis)).people.filter((e) => e.id !== actor.employeeId);
  const taken = new Set(inRun.map((r) => r.id));
  const names = eligible.length
    ? await db
        .select({ id: employees.id, name: legalWithWorkSql(), code: employees.employeeCode })
        .from(employees)
        .where(
          inArray(
            employees.id,
            eligible.map((e) => e.id),
          ),
        )
    : [];
  return names.filter((n) => !taken.has(n.id));
}

export function payrollAccess(actor: Actor) {
  return {
    staff: isPayrollStaff(actor),
    compensationView: can(actor, "compensation.view"),
    compensationManage: can(actor, "compensation.manage"),
    prepare: canPayroll(actor, "payroll.prepare"),
    settings: canManageSlipLayout(actor),
  };
}

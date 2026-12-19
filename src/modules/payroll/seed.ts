import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import type { Actor } from "@/platform/authz/actor";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { convert, fromMajor, money, subtract, toMajorString } from "@/platform/money";
import { employees } from "@/modules/org/schema";
import { compensationRecords, disbursementAcks, disbursements, payLineTypes, payrollRuns, salarySlips } from "./schema";
import { roundForPayout } from "./calc";
import { samplePdf } from "./sample-pdf";

/**
 * Payroll seed: the 10 + 7 line catalogue from the user's slip, effective-dated USD
 * compensation, and a realistic 2026 history driven THROUGH the service layer (so every
 * rule, trigger and audit entry is exercised): Jan–Sep closed, October published (one open
 * discrepancy), November in review. Slip PDFs are rendered with the real render service.
 */
const CATALOGUE: { code: string; label: string; kind: "earning" | "deduction"; recurring: boolean; lopBase?: boolean; taxable?: boolean; system?: boolean }[] = [
  { code: "basic", label: "Basic Salary", kind: "earning", recurring: true, lopBase: true, taxable: true, system: true },
  { code: "house_rent", label: "House Rent Allowance", kind: "earning", recurring: true, lopBase: true, taxable: true },
  { code: "medical", label: "Medical Allowance", kind: "earning", recurring: true, lopBase: true },
  { code: "conveyance", label: "Conveyance / Transport Allowance", kind: "earning", recurring: true, lopBase: true, taxable: true },
  { code: "internet", label: "Internet / Communication Allowance", kind: "earning", recurring: true, lopBase: true },
  { code: "performance_bonus", label: "Performance Bonus", kind: "earning", recurring: false, taxable: true },
  { code: "overtime", label: "Overtime Pay", kind: "earning", recurring: false, taxable: true },
  { code: "commission", label: "Commission / Incentive", kind: "earning", recurring: false, taxable: true },
  { code: "arrears", label: "Arrears / Salary Adjustment", kind: "earning", recurring: false, taxable: true },
  { code: "other_earnings", label: "Other Earnings / Reimbursements", kind: "earning", recurring: false },
  { code: "income_tax", label: "Income Tax Withholding", kind: "deduction", recurring: true },
  { code: "provident_fund", label: "Provident Fund (Employee Share)", kind: "deduction", recurring: true },
  { code: "health_insurance", label: "Health Insurance Premium", kind: "deduction", recurring: true },
  { code: "loan_repayment", label: "Loan / Advance Repayment", kind: "deduction", recurring: true },
  { code: "lop", label: "Unpaid Leave Deduction", kind: "deduction", recurring: false, system: true },
  { code: "late_absence", label: "Late Arrival / Absence Deduction", kind: "deduction", recurring: false },
  { code: "other_deductions", label: "Other Deductions", kind: "deduction", recurring: false },
];

type Comp = Record<string, string>;
/** [employee code, effective from, reason, lines, note] */
const COMPENSATION: [string, string, "initial" | "raise" | "promotion", Comp, string?][] = [
  ["EMP-005", "2023-06-12", "initial", { basic: "850.00", house_rent: "150.00", internet: "30.00" }],
  ["EMP-005", "2026-01-01", "raise", { basic: "1100.00", house_rent: "200.00", medical: "60.00", internet: "40.00" }, "Annual review 2026"],
  ["EMP-003", "2023-05-02", "initial", { basic: "1300.00", house_rent: "250.00", internet: "40.00" }],
  ["EMP-003", "2026-01-01", "raise", { basic: "1600.00", house_rent: "300.00", medical: "80.00", conveyance: "70.00", internet: "50.00" }, "Annual review 2026"],
  ["EMP-004", "2024-01-15", "initial", { basic: "1500.00", house_rent: "250.00", medical: "70.00", internet: "40.00" }],
  ["EMP-004", "2026-07-01", "promotion", { basic: "1800.00", house_rent: "300.00", medical: "80.00", internet: "50.00", provident_fund: "90.00" }, "Promoted to Engineering Lead"],
  ["EMP-002", "2026-01-01", "initial", { basic: "1250.00", house_rent: "200.00", internet: "40.00" }, "Offer letter, Senior Full-Stack Engineer"],
  ["EMP-006", "2024-03-04", "initial", { basic: "1500.00", house_rent: "250.00", medical: "70.00", internet: "40.00" }],
  ["EMP-007", "2025-02-17", "initial", { basic: "900.00", house_rent: "150.00", internet: "40.00" }],
  ["EMP-008", "2025-04-07", "initial", { basic: "950.00", house_rent: "150.00", internet: "40.00" }],
  ["EMP-008", "2026-07-01", "raise", { basic: "1050.00", house_rent: "160.00", internet: "40.00", loan_repayment: "100.00" }, "Mid-year raise; laptop advance repaid at $100/month"],
  ["EMP-009", "2025-06-02", "initial", { basic: "850.00", house_rent: "120.00", internet: "40.00" }],
  ["EMP-010", "2025-08-11", "initial", { basic: "700.00", house_rent: "100.00", internet: "30.00" }],
  ["EMP-011", "2025-09-01", "initial", { basic: "800.00", house_rent: "120.00", internet: "30.00", health_insurance: "25.00" }],
  ["EMP-013", "2026-05-18", "initial", { basic: "1100.00", house_rent: "180.00", internet: "40.00" }],
];

/** Effective PKR/USD market rate the owner's bank gave each month (drives PKR received). */
const MARKET: Record<string, string> = {
  "2026-01": "279.85",
  "2026-02": "279.60",
  "2026-03": "279.95",
  "2026-04": "280.20",
  "2026-05": "280.45",
  "2026-06": "280.70",
  "2026-07": "281.10",
  "2026-08": "281.35",
  "2026-09": "281.20",
  "2026-10": "281.60",
};

/** Per-month one-off adjustments: code → { line code: amount } and LOP days. */
const ADJUSTMENTS: Record<string, Record<string, { lines?: Comp; lopDays?: string; note?: string }>> = {
  "2026-03": { "EMP-010": { lines: { overtime: "60.00" } } },
  "2026-06": { "EMP-004": { lines: { performance_bonus: "250.00" }, note: "H1 delivery bonus" } },
  "2026-08": { "EMP-009": { lines: { other_earnings: "45.00" }, note: "Figma plugin reimbursement" } },
  "2026-09": { "EMP-007": { lopDays: "1.5", note: "1.5 days unpaid leave (approved)" }, "EMP-010": { lines: { overtime: "85.00" } } },
  "2026-10": { "EMP-006": { lines: { performance_bonus: "200.00" } }, "EMP-011": { lines: { commission: "150.00" }, note: "Client renewal incentive" } },
};

const BANK_FEE: Record<string, string> = { "Riverstone Bank": "0", "Crescent Bank": "25", "Summit Bank": "25", "Northgate Bank": "25", "Harbor Bank": "25" };

async function actorOf(id: string): Promise<Actor> {
  const a = await loadActorForEmployee(id, { userId: null, sessionId: null });
  if (!a) throw new Error(`seed: no actor for ${id}`);
  return a;
}

function payDateBefore(payDate: string, days: number): string {
  const d = new Date(`${payDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * The neutral starter catalogue `pnpm db:setup:production` loads: basic pay, bonus, overtime, other
 * earnings, tax withholding, the system unpaid-leave line and other deductions. Admins add
 * country-specific allowances and deductions in Settings; the demo seed loads the full CATALOGUE
 * (regional example lines such as house rent and provident fund).
 */
export const PRODUCTION_LINE_CODES = ["basic", "performance_bonus", "overtime", "other_earnings", "income_tax", "lop", "other_deductions"] as const;

/** Seed the 10 + 7 earning/deduction catalogue, or only `codes` (idempotent; also used by tests). */
export async function seedLineCatalogue(conn: SeedContext["db"], codes?: readonly string[]) {
  let order = 0;
  for (const c of CATALOGUE) {
    if (codes && !codes.includes(c.code)) continue;
    order += 10;
    await conn
      .insert(payLineTypes)
      .values({ code: c.code, label: c.label, kind: c.kind, recurring: c.recurring, lopBase: c.lopBase ?? false, taxable: c.taxable ?? false, system: c.system ?? false, sortOrder: order })
      .onConflictDoNothing();
  }
}

async function seedCompensation(ctx: SeedContext, admin: Actor) {
  const svc = await import("./service");
  const types = await ctx.db.select().from(payLineTypes);
  const idByCode = new Map(types.map((t) => [t.code, t.id]));
  for (const [code, effectiveFrom, reason, lines, note] of COMPENSATION) {
    const employeeId = ctx.employeeIdByCode.get(code);
    if (!employeeId) continue;
    const existing = await ctx.db
      .select({ id: compensationRecords.id })
      .from(compensationRecords)
      .where(and(eq(compensationRecords.employeeId, employeeId), eq(compensationRecords.effectiveFrom, effectiveFrom)));
    if (existing.length) continue;
    await svc.createCompensationRecord(admin, {
      employeeId,
      effectiveFrom,
      reason,
      note: note ?? null,
      lines: Object.entries(lines).map(([c, amount]) => ({ lineTypeId: idByCode.get(c)!, amount })),
    });
  }
}

async function seedMonth(ctx: SeedContext, month: string, actors: { manager: Actor; approver: Actor }, opts: { close: boolean; notifyEmployees: boolean }) {
  const svc = await import("./service");
  const period = `${month}-01`;
  const [exists] = await ctx.db.select({ id: payrollRuns.id }).from(payrollRuns).where(eq(payrollRuns.periodMonth, period));
  if (exists) return false;
  const { manager, approver } = actors;
  const { id: runId } = await svc.createRun(manager, { period });

  // One-off lines and LOP for this month.
  const adj = ADJUSTMENTS[month] ?? {};
  const types = await ctx.db.select().from(payLineTypes);
  const idByCode = new Map(types.map((t) => [t.code, t.id]));
  for (const [code, a] of Object.entries(adj)) {
    const employeeId = ctx.employeeIdByCode.get(code);
    const summary = await svc.getRunSummary(manager, runId);
    const item = summary.items.find((i) => i.employeeId === employeeId);
    if (!item) continue;
    const current = new Map(item.lines.filter((l) => l.code !== "lop").map((l) => [l.lineTypeId, toMajorString(l.amount)]));
    for (const [c, amount] of Object.entries(a.lines ?? {})) current.set(idByCode.get(c)!, amount);
    await svc.updateRunItem(manager, {
      itemId: item.id,
      lopDays: a.lopDays ?? String(item.lopDaysTenths / 10),
      note: a.note ?? item.note,
      lines: [...current.entries()].map(([lineTypeId, amount]) => ({ lineTypeId, amount })),
    });
  }

  await svc.submitRun(manager, runId);
  await svc.decideRun(approver, { runId, decision: "approved", comment: "Checked against compensation records and leave." });

  // L1 remittance: the owner rounds up to the next $50 and pays a $25 wire fee.
  const summary = await svc.getRunSummary(manager, runId);
  const netCents = summary.totals.net.amount;
  const sentCents = Math.ceil(netCents / 5000) * 5000 + 2500;
  const usdSent = money(sentCents, "USD");
  const usdFees = money(2500, "USD");
  const rate = MARKET[month];
  const receivingFees = month >= "2026-09" ? money(50000, "PKR") : money(0, "PKR");
  const pkrReceived = subtract(roundForPayout(convert(subtract(usdSent, usdFees), rate, "PKR", "half-up")), receivingFees);
  const payDate = summary.run.payDate;
  await svc.recordRemittance(
    manager,
    {
      runId,
      sentOn: payDateBefore(payDate, 4),
      usdSent: toMajorString(usdSent),
      usdFees: "25.00",
      receivedOn: payDateBefore(payDate, 2),
      pkrReceived: toMajorString(pkrReceived),
      pkrFees: toMajorString(receivingFees),
      bankReference: `FEB${month.replace("-", "")}EX${String(netCents % 9973).padStart(4, "0")}`,
      purposeCode: "9471",
      prcNumber: `PRC-RVST-${month.replace("-", "")}-${String(sentCents % 10007).padStart(5, "0")}`,
      bankQuotedRate: rate,
      senderLabel: "Example Co, First Example Bank ••4471",
      // Remittance evidence carries LEGAL names (BUILD-CONTRACT §9).
      recipientLabel: "Rohan Mehta, Riverstone Bank ••7890",
      notes: null,
    },
    { filename: `remittance-${month}.pdf`, body: samplePdf(`Incoming foreign remittance — ${month}`, [`USD ${toMajorString(usdSent)} from Example Co`, `Credited PKR ${toMajorString(pkrReceived)}`, `Purpose code 9471 (IT services)`]) },
  );

  // L2: one transfer per employee at the run rate.
  const evidence = await svc.getRunEvidence(manager, runId);
  const effRate = evidence.activeRemittance!.effectiveRate;
  const people = await ctx.db
    .select({ id: employees.id, code: employees.employeeCode, bank: employees.bankName })
    .from(employees)
    .where(inArray(employees.id, summary.items.map((i) => i.employeeId)));
  for (const item of summary.items) {
    const p = people.find((x) => x.id === item.employeeId)!;
    const { expectedPayout } = await import("./calc");
    let paid = expectedPayout(item.net, effRate, "PKR");
    let varianceNote: string | null = null;
    if (month === "2026-08" && p.code === "EMP-004") {
      paid = money(paid.amount + 1500, "PKR");
      varianceNote = "Rounded up by Rs 15 to a round figure at the employee's request; the difference comes from the float.";
    }
    await svc.recordDisbursement(
      manager,
      {
        itemId: item.id,
        pkrAmount: toMajorString(paid),
        fees: BANK_FEE[p.bank ?? ""] ?? "0",
        transferredOn: payDateBefore(payDate, p.code === "EMP-013" ? 0 : 1),
        rail: p.bank === "Riverstone Bank" ? "instant" : "bank_transfer",
        reference: `${p.bank === "Riverstone Bank" ? "RST" : "TRF"}${month.replace("-", "")}${p.code.replace("EMP-", "")}${String(paid.amount % 997).padStart(3, "0")}`,
        varianceNote,
      },
      { filename: `transfer-${p.code}-${month}.pdf`, body: samplePdf(`Funds transfer confirmation — ${p.code}`, [`Period ${month}`, `Amount PKR ${toMajorString(paid)}`, `Beneficiary bank ${p.bank ?? "—"}`]) },
    );
  }

  const ev = await svc.getRunEvidence(manager, runId);
  await svc.reconcileRun(manager, { runId, statedClosing: toMajorString(ev.reconciliation.closing!), notes: "Bank statement balance agrees with the carry-over." });
  await svc.publishRun(manager, runId);

  const slips = await ctx.db.select().from(salarySlips).where(eq(salarySlips.runId, runId));
  for (const s of slips) {
    if (!opts.notifyEmployees) await ctx.db.update(salarySlips).set({ notifiedAt: new Date() }).where(and(eq(salarySlips.id, s.id), isNull(salarySlips.notifiedAt)));
    await svc.renderSlip(s.id);
  }
  if (opts.close) await svc.closeRun(manager, runId);
  ctx.log(`payroll: ${month} — ${summary.items.length} employees, rate ${effRate}, ${opts.close ? "closed" : "published"}`);
  return true;
}

async function seedAcks(ctx: SeedContext, manager: Actor) {
  const svc = await import("./service");
  const find = async (code: string, period: string) => {
    const id = ctx.employeeIdByCode.get(code)!;
    const actor = await actorOf(id);
    const mine = await svc.listMySalary(actor);
    return { actor, slip: mine.find((m) => m.periodMonth === period && !m.supersededBy) };
  };
  // January–August: confirmations recorded directly (history; no notification noise).
  const history = await ctx.db
    .select({ id: disbursements.id, employeeId: disbursements.employeeId, pkr: disbursements.pkrAmountMinor, at: disbursements.transferredOn })
    .from(disbursements)
    .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
    .where(and(isNull(disbursements.voidedAt), lt(payrollRuns.periodMonth, "2026-09-01")));
  const acked = new Set((await ctx.db.select({ d: disbursementAcks.disbursementId }).from(disbursementAcks)).map((a) => a.d));
  const fresh = history.filter((h) => !acked.has(h.id));
  if (fresh.length) {
    await ctx.db.insert(disbursementAcks).values(
      fresh.map((h) => ({ disbursementId: h.id, employeeId: h.employeeId, kind: "received" as const, statedPkrMinor: h.pkr, createdAt: new Date(`${h.at}T15:00:00Z`) })),
    );
  }
  // September/October acknowledgements are made through the real (audited) self-service
  // reads; once any exists they are all in place, so a re-seed stays a no-op.
  const [recent] = await ctx.db
    .select({ id: disbursementAcks.id })
    .from(disbursementAcks)
    .innerJoin(disbursements, eq(disbursements.id, disbursementAcks.disbursementId))
    .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
    .where(gte(payrollRuns.periodMonth, "2026-09-01"))
    .limit(1);
  if (recent) return;
  // September: everyone confirms; Ines first reports a problem that payroll resolves.
  for (const code of ["EMP-005", "EMP-004", "EMP-002", "EMP-006", "EMP-008", "EMP-009", "EMP-010", "EMP-011", "EMP-013"]) {
    const { actor, slip } = await find(code, "2026-09-01");
    if (slip?.transfer && slip.transfer.acks.length === 0) await svc.acknowledgeDisbursement(actor, { disbursementId: slip.transfer.id, kind: "received" });
  }
  const z = await find("EMP-007", "2026-09-01");
  if (z.slip?.transfer && z.slip.transfer.acks.length === 0) {
    const { id } = await svc.acknowledgeDisbursement(z.actor, {
      disbursementId: z.slip.transfer.id,
      kind: "discrepancy",
      message: "My slip shows 1.5 LOP days but my leave was approved as paid. Can you check?",
    });
    await svc.resolveDiscrepancy(manager, { ackId: id, resolution: "Checked with HR: the 1.5 days were approved as unpaid leave on 12 Sep. The deduction is correct." });
    await svc.acknowledgeDisbursement(z.actor, { disbursementId: z.slip.transfer.id, kind: "received" });
  }
  // October: some confirmations, one open discrepancy keeps the run published (not closed).
  for (const code of ["EMP-004", "EMP-008", "EMP-009"]) {
    const { actor, slip } = await find(code, "2026-10-01");
    if (slip?.transfer && slip.transfer.acks.length === 0) await svc.acknowledgeDisbursement(actor, { disbursementId: slip.transfer.id, kind: "received" });
  }
  const a = await find("EMP-010", "2026-10-01");
  if (a.slip?.transfer && a.slip.transfer.acks.length === 0) {
    const stated = fromMajor(toMajorString(money(a.slip.transfer.pkr.amount - 2500, "PKR")), "PKR");
    await svc.acknowledgeDisbursement(a.actor, {
      disbursementId: a.slip.transfer.id,
      kind: "discrepancy",
      statedPkr: toMajorString(stated),
      message: "My bank credited Rs 25 less than the slip reference. I think the transfer charge was taken from my side.",
    });
  }
}

export const seed: SeedModule | null = {
  name: "payroll",
  async run(ctx) {
    await seedLineCatalogue(ctx.db);
    const { getPayrollSettingsRow } = await import("./internal");
    await getPayrollSettingsRow(ctx.db);
    // Finance is top management only (FINX-01): the two Super Admins run payroll. Rohan Mehta
    // ("Ravi M", EMP-002) keeps compensation records, prepares each run, receives the owner's lump-sum remittance and
    // disburses salaries; Morgan (EMP-001, Owner) approves as the checker.
    const manager = await actorOf(ctx.employeeIdByCode.get("EMP-002")!);
    const admin = manager;
    const owner = await actorOf(ctx.employeeIdByCode.get("EMP-001")!);
    await seedCompensation(ctx, admin);

    const months = Object.keys(MARKET);
    for (const m of months) {
      await seedMonth(ctx, m, { manager, approver: owner }, { close: m < "2026-10", notifyEmployees: m === "2026-10" });
    }
    await seedAcks(ctx, manager);

    // November: drafted by the manager and waiting for a different person to approve.
    const [nov] = await ctx.db.select({ id: payrollRuns.id }).from(payrollRuns).where(eq(payrollRuns.periodMonth, "2026-11-01"));
    if (!nov) {
      const svc = await import("./service");
      const { id } = await svc.createRun(manager, { period: "2026-11-01", notes: "Diego Santos's weekend release support is paid as overtime." });
      const summary = await svc.getRunSummary(manager, id);
      const diego = summary.items.find((i) => i.employeeId === ctx.employeeIdByCode.get("EMP-008"));
      if (diego) {
        const types = await ctx.db.select().from(payLineTypes);
        const ot = types.find((t) => t.code === "overtime")!;
        await svc.updateRunItem(manager, {
          itemId: diego.id,
          lopDays: "0",
          note: "Weekend release support (2 days)",
          lines: [...diego.lines.filter((l) => l.code !== "lop").map((l) => ({ lineTypeId: l.lineTypeId, amount: toMajorString(l.amount) })), { lineTypeId: ot.id, amount: "120.00" }],
        });
      }
      await svc.submitRun(manager, id);
      ctx.log("payroll: November 2026 drafted and submitted for approval");
    }
    const { closeRenderer } = await import("@/modules/render/service");
    await closeRenderer();
  },
};

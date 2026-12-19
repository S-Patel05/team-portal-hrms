/**
 * Regression tests for the payroll/finance control fixes (review round "money"):
 * - approvals: a delegate (or a listed approver) without the type's permission never decides
 *   or reads a payroll run / expense; delegations never name such a type (PAY-03, FIN-03)
 * - maker-checker covers every contributor; nobody edits their own pay line (PITFALLS C5)
 * - periods reconcile and publish in order; the float is never counted twice (PAY-06)
 * - zero-net items need no transfer; voiding the last transfer re-opens the remittance
 * - "I received PKR X" with a different X is a discrepancy (PAY-10)
 * - corrections: original transfer + USD difference; LOP recomputed (PAY-08)
 * - mid-month raises prorated, leavers paid to their last day, uncompensated people listed
 * - typed FX rates cannot dodge the expense threshold (FIN-03)
 * - exports and dashboard use the latest slip revision (FIN-04/05)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import { samplePdf } from "./sample-pdf";

let t: TestDb;
type Svc = typeof import("./service");
let svc: Svc;
type Ui = typeof import("@/modules/approvals-ui/service");
let ui: Ui;
const ids = {} as Record<"owner" | "admin1" | "admin2" | "manager" | "emp1" | "emp2" | "zero" | "raise" | "leaver" | "gone" | "goneEarly" | "uncomp" | "joiner", string>;
const line = {} as Record<"basic" | "bonus" | "lop" | "internet", string>;
let sep: string;
let oct: string;
let today: string;
let addDays: (d: string, n: number) => string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.name} ${err.code ?? ""} ${err.message}`;
  }
}

const proof = (label: string) => ({ filename: `${label}.pdf`, body: samplePdf(label, [label, String(Math.random())]) });

async function comp(employeeId: string, effectiveFrom: string, basic: string, extra: { lineTypeId: string; amount: string }[] = []) {
  await svc.createCompensationRecord(await actorFor(ids.admin1), { employeeId, effectiveFrom, reason: "initial", lines: [{ lineTypeId: line.basic, amount: basic }, ...extra] });
}

/** Approve (by admin1), fund at 280 PKR/USD and pay every payable line at the run rate. */
async function fundAndPay(runId: string, dates: { sent: string; received: string; paid: string }) {
  const manager = await actorFor(ids.manager);
  const s = await svc.getRunSummary(manager, runId);
  const net = s.totals.net.amount;
  await svc.recordRemittance(
    manager,
    {
      runId,
      sentOn: dates.sent,
      usdSent: ((net + 2_500) / 100).toFixed(2),
      usdFees: "25.00",
      receivedOn: dates.received,
      pkrReceived: ((net * 280) / 100).toFixed(2),
      pkrFees: "0",
      bankReference: `WF-${runId.slice(0, 6)}`,
    },
    proof(`rem-${runId}`),
  );
  const { expectedPayout } = await import("./calc");
  const expectedPkr = (net: Parameters<typeof expectedPayout>[0], rate: string) => expectedPayout(net, rate, "PKR");
  const ev = await svc.getRunEvidence(manager, runId);
  for (const it of s.items.filter((i) => i.net.amount > 0)) {
    const ex = expectedPkr(it.net, ev.activeRemittance!.effectiveRate);
    await svc.recordDisbursement(manager, { itemId: it.id, pkrAmount: String(ex.amount / 100), fees: "0", transferredOn: dates.paid, rail: "bank_transfer", reference: `BT-${it.id.slice(0, 6)}` }, proof(`d-${it.id}`));
  }
}

async function reconcile(runId: string) {
  const manager = await actorFor(ids.manager);
  const ev = await svc.getRunEvidence(manager, runId);
  await svc.reconcileRun(manager, { runId, statedClosing: String(ev.reconciliation.closing!.amount / 100), notes: "Checked against the bank statement" });
}

beforeAll(async () => {
  t = await createTestDb();
  const { db } = await import("@/platform/db/client");
  const { seedLineCatalogue } = await import("./seed");
  await seedLineCatalogue(db);
  // Cross-border example configuration: net pay in USD, paid out in PKR.
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  const { companySettings } = await import("@/modules/settings/schema");
  await db.update(companySettings).set({ baseCurrency: "USD", payoutCurrency: "PKR" });
  svc = await import("./service");
  ui = await import("@/modules/approvals-ui/service");
  const time = await import("@/platform/time");
  today = time.todayIn("Asia/Karachi");
  addDays = time.addDaysToDate;
  ids.owner = (await makeEmployee({ role: "super_admin", name: "Olive Owner" })).id;
  // FINX-01: payroll is Super Admin only, so the preparer and both checkers are Super Admins.
  ids.admin1 = (await makeEmployee({ role: "super_admin", name: "Nora Approver" })).id;
  ids.admin2 = (await makeEmployee({ role: "super_admin", name: "Adam Second" })).id;
  ids.manager = (await makeEmployee({ role: "super_admin", name: "Tobias Preparer" })).id;
  ids.emp1 = (await makeEmployee({ name: "Ivy Delegate" })).id;
  ids.emp2 = (await makeEmployee({ name: "Kamran Corrected" })).id;
  ids.zero = (await makeEmployee({ name: "Nadia Unpaid" })).id;
  ids.raise = (await makeEmployee({ name: "Rafay Raise" })).id;
  ids.leaver = (await makeEmployee({ name: "Leena Leaver" })).id;
  ids.gone = (await makeEmployee({ name: "Gul Gone", status: "inactive" })).id;
  ids.goneEarly = (await makeEmployee({ name: "Early Gone", status: "inactive" })).id;
  ids.uncomp = (await makeEmployee({ name: "Oliver Uncompensated" })).id;
  ids.joiner = (await makeEmployee({ name: "Jamal Joiner" })).id;
  const { employees, employeeWorkSchedules } = await import("@/modules/org/schema");
  await db.update(employees).set({ deactivatedAt: new Date("2026-12-10T12:00:00Z") }).where(eq(employees.id, ids.gone));
  await db.update(employees).set({ deactivatedAt: new Date("2026-08-20T12:00:00Z") }).where(eq(employees.id, ids.goneEarly));
  await db.update(employees).set({ dateOfJoining: "2026-12-10" }).where(eq(employees.id, ids.joiner));
  await db.insert(employeeWorkSchedules).values({ employeeId: ids.leaver, lastWorkingDate: "2026-12-15" });
  const { payLineTypes, payrollSettings } = await import("./schema");
  const types = await db.select().from(payLineTypes);
  const id = (c: string) => types.find((x) => x.code === c)!.id;
  Object.assign(line, { basic: id("basic"), bonus: id("performance_bonus"), lop: id("lop"), internet: id("internet") });
  for (const e of [ids.admin1, ids.emp1, ids.emp2, ids.zero]) await comp(e, "2026-01-01", "1000.00");
  await comp(ids.raise, "2026-01-01", "1000.00", [{ lineTypeId: line.internet, amount: "40.00" }]);
  await comp(ids.raise, "2026-12-17", "1300.00", [{ lineTypeId: line.internet, amount: "40.00" }]);
  for (const e of [ids.leaver, ids.gone, ids.goneEarly]) await comp(e, "2026-01-01", "900.00");
  await comp(ids.joiner, "2026-12-10", "1200.00");
  // A PKR float so whole-rupee rounding never drives the float below zero in these runs.
  await svc.getPayrollSettings(await actorFor(ids.admin1));
  await db.update(payrollSettings).set({ openingFloatMinor: 100_000 }).where(eq(payrollSettings.id, "payroll"));
}, 180_000);

afterAll(async () => {
  await t?.drop();
});

describe("maker-checker covers every contributor (PAY-03, PITFALLS C5)", () => {
  it("nobody changes their own pay line, and whoever edits a run cannot approve it", async () => {
    const manager = await actorFor(ids.manager);
    const admin1 = await actorFor(ids.admin1);
    const admin2 = await actorFor(ids.admin2);
    ({ id: sep } = await svc.createRun(manager, { period: "2026-09" }));
    const s = await svc.getRunSummary(manager, sep);
    const own = s.items.find((i) => i.employeeId === ids.admin1)!;
    const lines = (i: typeof own) => i.lines.filter((l) => l.code !== "lop").map((l) => ({ lineTypeId: l.lineTypeId, amount: (l.amount.amount / 100).toFixed(2) }));
    // Nora (admin, payroll.prepare + payroll.approve) cannot touch her own line...
    expect(await failure(svc.updateRunItem(admin1, { itemId: own.id, lopDays: "0", lines: [...lines(own), { lineTypeId: line.bonus, amount: "500.00" }] }))).toMatch(/your own pay line/);
    expect(await failure(svc.removeRunItem(admin1, own.id, "Testing self removal"))).toMatch(/your own pay line/);
    expect(await failure(svc.addRunItem(admin1, sep, ids.admin1))).toMatch(/your own pay line/);
    expect((await svc.listAddableEmployees(admin1, sep)).some((p) => p.id === ids.admin1)).toBe(false);

    // ...while Adam (admin) edits someone else's line: he becomes a contributor.
    const e2 = s.items.find((i) => i.employeeId === ids.emp2)!;
    await svc.updateRunItem(admin2, { itemId: e2.id, lopDays: "2", lines: lines(e2) });
    const zero = s.items.find((i) => i.employeeId === ids.zero)!;
    await svc.updateRunItem(manager, { itemId: zero.id, lopDays: String(s.run.workingDays), lines: lines(zero) });
    const after = await svc.getRunSummary(manager, sep);
    expect(after.items.find((i) => i.employeeId === ids.zero)!.net.amount).toBe(0);
    // Only the September people this file is about.
    for (const it of after.items.filter((i) => ![ids.admin1, ids.emp1, ids.emp2, ids.zero, ids.raise].includes(i.employeeId))) {
      await svc.removeRunItem(manager, it.id, "Not part of this test");
    }

    const { approvalSteps } = await import("@/platform/approvals/schema");
    const { db } = await import("@/platform/db/client");
    const { approvalRequestId } = await svc.submitRun(manager, sep);
    const [step] = await db.select().from(approvalSteps).where(eq(approvalSteps.requestId, approvalRequestId));
    expect(step.approverIds).toContain(ids.admin1);
    expect(step.approverIds).not.toContain(ids.admin2);
    expect(step.approverIds).not.toContain(ids.manager);
    expect(await failure(svc.decideRun(admin2, { runId: sep, decision: "approved" }))).toMatch(/You changed this run/);
    expect((await svc.getRunSummary(admin2, sep)).permissions.isContributor).toBe(true);
    expect((await svc.getRunSummary(admin1, sep)).permissions.isContributor).toBe(false);
  });
});

describe("approvals need the type's permission, directly or through a delegation (PAY-03, FIN-03)", () => {
  it("a delegated Employee never sees, opens or decides a payroll run; the run stays in review", async () => {
    const admin1 = await actorFor(ids.admin1);
    const emp1 = await actorFor(ids.emp1);
    expect(emp1.permissions.get("payroll.approve")).toBeUndefined();
    // Naming payroll runs for someone who cannot approve them is refused outright.
    expect(await failure(ui.delegate(admin1, { delegateId: ids.emp2, startsOn: today, endsOn: addDays(today, 2), types: ["payroll.run"] }))).toMatch(/cannot decide Payroll run/);
    expect(await failure(ui.delegate(admin1, { delegateId: ids.emp2, startsOn: today, endsOn: addDays(today, 2), types: ["finance.expense"] }))).toMatch(/cannot decide Expense above threshold/);
    // "Everything" is allowed, but it does not carry decisions the delegate cannot make.
    const d = await ui.delegate(admin1, { delegateId: ids.emp1, startsOn: addDays(today, -1), endsOn: addDays(today, 3) });
    expect(d.notCovered).toEqual(expect.arrayContaining(["Payroll run", "Expense above threshold"]));

    const run = await svc.getRunSummary(admin1, sep);
    const requestId = run.run.approvalRequestId!;
    expect((await ui.getInbox(emp1)).some((r) => r.id === requestId)).toBe(false);
    expect(await failure(ui.getRequestDetail(emp1, requestId))).toMatch(/FORBIDDEN/);
    expect(await failure(ui.decide(emp1, { requestId, decision: "approved" }))).toMatch(/FORBIDDEN.*permission/);
    const { decideApproval } = await import("@/platform/approvals");
    expect(await failure(decideApproval(emp1, { requestId, decision: "approved" }))).toMatch(/FORBIDDEN/);
    expect((await svc.getRunSummary(admin1, sep)).run.status).toBe("in_review");
    const { auditLog } = await import("@/platform/audit/schema");
    const { db } = await import("@/platform/db/client");
    const denied = await db.select().from(auditLog).where(and(eq(auditLog.action, "approval.decide"), eq(auditLog.entityId, requestId), eq(auditLog.outcome, "denied")));
    expect(denied.some((r) => r.actorEmployeeId === ids.emp1 && r.onBehalfOfEmployeeId === ids.admin1)).toBe(true);
  });

  it("a listed approver who lost payroll.approve after submission cannot approve either", async () => {
    const { db } = await import("@/platform/db/client");
    const { permissionOverrides } = await import("@/platform/authz/schema");
    const [o] = await db.insert(permissionOverrides).values({ employeeId: ids.admin1, permission: "payroll.approve", effect: "revoke", scope: "org", reason: "test" }).returning();
    try {
      const revoked = await actorFor(ids.admin1);
      const requestId = (await svc.getRunSummary(revoked, sep)).run.approvalRequestId!;
      expect((await ui.getInbox(revoked)).some((r) => r.id === requestId)).toBe(false);
      expect((await ui.getRequestDetail(revoked, requestId)).canDecide).toBe(false);
      expect(await failure(ui.decide(revoked, { requestId, decision: "approved" }))).toMatch(/FORBIDDEN/);
    } finally {
      await db.delete(permissionOverrides).where(eq(permissionOverrides.id, o.id));
    }
    const admin1 = await actorFor(ids.admin1);
    const requestId = (await svc.getRunSummary(admin1, sep)).run.approvalRequestId!;
    expect((await ui.getRequestDetail(admin1, requestId)).canDecide).toBe(true);
    await ui.decide(admin1, { requestId, decision: "approved", comment: "Checked" });
    expect((await svc.getRunSummary(admin1, sep)).run.status).toBe("approved");
  });
});

describe("evidence: zero net, voids and period order (PAY-04..07)", () => {
  it("a zero-net line needs no transfer; voiding the last transfer re-opens the remittance", async () => {
    const manager = await actorFor(ids.manager);
    await svc.recordRemittance(
      manager,
      { runId: sep, sentOn: "2026-09-28", usdSent: "100.00", usdFees: "25.00", receivedOn: "2026-09-29", pkrReceived: "21000", pkrFees: "0", bankReference: "TYPO" },
      proof("typo"),
    );
    const s = await svc.getRunSummary(manager, sep);
    const zero = s.items.find((i) => i.employeeId === ids.zero)!;
    const e1 = s.items.find((i) => i.employeeId === ids.emp1)!;
    expect(await failure(svc.recordDisbursement(manager, { itemId: zero.id, pkrAmount: "1", fees: "0", transferredOn: "2026-09-30", rail: "bank_transfer", reference: "Z" }, proof("z")))).toMatch(/zero/);
    const { id: dId } = await svc.recordDisbursement(
      manager,
      { itemId: e1.id, pkrAmount: "280000", fees: "0", transferredOn: "2026-09-30", rail: "bank_transfer", reference: "E1", varianceNote: "Typo run" },
      proof("e1"),
    );
    expect((await svc.getRunSummary(manager, sep)).run.status).toBe("disbursing");
    await svc.voidDisbursement(manager, { disbursementId: dId, reason: "Remittance was mistyped" });
    expect((await svc.getRunSummary(manager, sep)).run.status).toBe("funded");
    const ev = await svc.getRunEvidence(manager, sep);
    await svc.voidRemittance(manager, { remittanceId: ev.activeRemittance!.id, reason: "Mistyped the PKR received" });
    expect((await svc.getRunSummary(manager, sep)).run.status).toBe("approved");

    await fundAndPay(sep, { sent: "2026-09-28", received: "2026-09-29", paid: "2026-09-30" });
    const gates = (await svc.getRunEvidence(manager, sep)).reconciliation.gates;
    const allPaid = gates.find((g) => g.key === "all_paid")!;
    expect(allPaid.ok).toBe(true);
    expect(allPaid.detail).toMatch(/1 with zero net pay/);
    expect(gates.find((g) => g.key === "identity")!.ok).toBe(true);
  });

  it("a later month cannot reconcile or publish ahead of an earlier one", async () => {
    const manager = await actorFor(ids.manager);
    const admin1 = await actorFor(ids.admin1);
    ({ id: oct } = await svc.createRun(manager, { period: "2026-10" }));
    const s = await svc.getRunSummary(manager, oct);
    for (const it of s.items.filter((i) => ![ids.admin1, ids.emp1, ids.emp2].includes(i.employeeId))) await svc.removeRunItem(manager, it.id, "Not part of this test");
    await svc.submitRun(manager, oct);
    await svc.decideRun(admin1, { runId: oct, decision: "approved" });
    await fundAndPay(oct, { sent: "2026-10-28", received: "2026-10-29", paid: "2026-10-30" });

    const early = await svc.getRunEvidence(manager, oct);
    const order = early.reconciliation.gates.find((g) => g.key === "previous");
    expect(order?.ok).toBe(false);
    expect(order?.label).toMatch(/September 2026 run is reconciled first/);
    expect(await failure(reconcile(oct))).toMatch(/the September 2026 run is reconciled first/);

    await reconcile(sep);
    const sepClosing = (await svc.getRunEvidence(manager, sep)).reconciliation.signedOff!.closing.amount;
    const ready = await svc.getRunEvidence(manager, oct);
    expect(ready.reconciliation.gates.some((g) => g.key === "previous")).toBe(false);
    // October's float carries on from September's closing, not from the configured opening.
    expect(ready.reconciliation.opening.amount).toBe(sepClosing);
    await reconcile(oct);

    expect(await failure(svc.createRun(manager, { period: "2026-08" }))).toMatch(/already reconciled/);
    expect(await failure(svc.publishRun(manager, oct))).toMatch(/Publish the September 2026 slips first/);
    await svc.publishRun(manager, sep);
    await svc.publishRun(manager, oct);
    const { db } = await import("@/platform/db/client");
    const { salarySlips } = await import("./schema");
    const [octSlip] = await db.select().from(salarySlips).where(and(eq(salarySlips.runId, oct), eq(salarySlips.employeeId, ids.emp1)));
    const [sepSlip] = await db.select().from(salarySlips).where(and(eq(salarySlips.runId, sep), eq(salarySlips.employeeId, ids.emp1)));
    const snap = octSlip.snapshot as { ytd: { net: number } };
    // YTD on the October slip includes September (published first).
    expect(snap.ytd.net).toBe(sepSlip.netMinor + octSlip.netMinor);
  });
});

describe("employee acknowledgements (PAY-10)", () => {
  it("'I received PKR X' with a different X becomes a discrepancy; a problem can follow a confirmation", async () => {
    const emp1 = await actorFor(ids.emp1);
    const { db } = await import("@/platform/db/client");
    const { disbursements, disbursementAcks } = await import("./schema");
    const [d] = await db
      .select()
      .from(disbursements)
      .where(and(eq(disbursements.runId, sep), eq(disbursements.employeeId, ids.emp1), isNull(disbursements.voidedAt)));
    const short = String(d.pkrAmountMinor / 100 - 12_530);
    const r = await svc.acknowledgeDisbursement(emp1, { disbursementId: d.id, kind: "received", statedPkr: short });
    expect(r.kind).toBe("discrepancy");
    const [ack] = await db.select().from(disbursementAcks).where(eq(disbursementAcks.id, r.id));
    expect(ack.kind).toBe("discrepancy");
    expect(ack.message).toMatch(/I received PKR .* recorded as PKR/);
    const manager = await actorFor(ids.manager);
    expect((await svc.listOpenDiscrepancies(manager)).some((x) => x.id === r.id)).toBe(true);
    expect(await failure(svc.acknowledgeDisbursement(emp1, { disbursementId: d.id, kind: "discrepancy", message: "Again" }))).toMatch(/already reported/);
    await svc.resolveDiscrepancy(manager, { ackId: r.id, resolution: "The bank charged a fee; refunded." });
    const ok = await svc.acknowledgeDisbursement(emp1, { disbursementId: d.id, kind: "received" });
    expect(ok.kind).toBe("received");
    // After confirming, the employee can still report that the bank reversed the credit.
    const later = await svc.acknowledgeDisbursement(emp1, { disbursementId: d.id, kind: "discrepancy", message: "The bank reversed the credit today" });
    expect(later.kind).toBe("discrepancy");

    // A legacy mismatched "received" counts as open and can be resolved.
    const [d2] = await db.select().from(disbursements).where(and(eq(disbursements.runId, oct), eq(disbursements.employeeId, ids.emp1)));
    const [legacy] = await db.insert(disbursementAcks).values({ disbursementId: d2.id, employeeId: ids.emp1, kind: "received", statedPkrMinor: d2.pkrAmountMinor - 100 }).returning();
    expect((await svc.listOpenDiscrepancies(manager)).some((x) => x.id === legacy.id)).toBe(true);
    await svc.resolveDiscrepancy(manager, { ackId: legacy.id, resolution: "Confirmed with the bank" });
    expect((await svc.listOpenDiscrepancies(manager)).some((x) => x.id === legacy.id)).toBe(false);
  });
});

describe("slip corrections (PAY-08) and finance reads of them (FIN-04/05)", () => {
  it("keeps the original transfer, states the USD difference and recomputes LOP from the corrected base", async () => {
    const manager = await actorFor(ids.manager);
    const slips = await svc.listRunSlips(manager, sep);
    const orig = slips.find((s) => s.employeeId === ids.emp2)!;
    const origLop = orig.lines.find((l) => l.lineTypeId === line.lop)!.amount;
    // Typed LOP amounts are ignored; basic goes from 1000.00 to 1100.00.
    const r = await svc.issueSlipCorrection(manager, {
      slipId: orig.id,
      reason: "Basic salary was under-recorded",
      lines: [
        { lineTypeId: line.basic, amount: "1100.00" },
        { lineTypeId: line.lop, amount: "1.00" },
      ],
    });
    const { db } = await import("@/platform/db/client");
    const { salarySlips } = await import("./schema");
    const [o] = await db.select().from(salarySlips).where(eq(salarySlips.id, orig.id));
    const [n] = await db.select().from(salarySlips).where(eq(salarySlips.id, r.id));
    const { lopDeduction } = await import("./calc");
    const { money } = await import("@/platform/money");
    const os = o.snapshot as { pkr: { amount: number }; attendance: { workingDays: number; lopDaysTenths: number }; totals: { net: number } };
    const ns = n.snapshot as { pkr: { amount: number }; settlement?: { usdDifference: number; originalNet: number }; deductions: { code: string; amount: number }[]; lopFormula: string };
    const expectedLop = lopDeduction(money(110_000, "USD"), os.attendance.lopDaysTenths, os.attendance.workingDays, "working_days").amount;
    expect(ns.deductions.find((d) => d.code === "lop")!.amount).toBe(expectedLop);
    expect(expectedLop).toBeGreaterThan(origLop);
    expect(ns.pkr.amount).toBe(os.pkr.amount);
    expect(ns.settlement).toEqual({ usdDifference: n.netMinor - o.netMinor, originalNet: os.totals.net });
    const { renderSlipHtml } = await import("./slip-template");
    const html = renderSlipHtml(n.snapshot as never, { fontCss: "", logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+" });
    expect(html).toContain("settled separately");

    // Finance export pairs R1's payslip number with R1's amounts; the dashboard uses them too.
    const admin1 = await actorFor(ids.admin1);
    const { buildFinanceExport, getFinanceDashboard } = await import("@/modules/finance/service");
    const csv = (await buildFinanceExport(admin1, { dataset: "payroll", format: "csv", from: "2026-09-01", to: "2026-09-30" })).body.toString("utf8");
    const row = csv.split("\r\n").find((l) => l.includes(n.payslipNo))!;
    expect(row).toContain(String(n.netMinor / 100));
    const dash = await getFinanceDashboard(admin1, { endMonth: "2026-10", months: 3 });
    const sepSlips = await db.select().from(salarySlips).where(eq(salarySlips.runId, sep));
    const latestGross = Object.values(
      Object.fromEntries(sepSlips.sort((a, b) => a.revision - b.revision).map((s) => [s.itemId, s.grossMinor])),
    ).reduce((a, b) => a + b, 0);
    expect(dash.months.find((m) => m.month === "2026-09")!.payrollUsd).toBe(latestGross);
  });
});

describe("drafting: proration, leavers, joiners and people left out (PAY-02, PITFALLS C4)", () => {
  it("prorates a mid-month raise, pays leavers to their last day and lists the uncompensated", async () => {
    const manager = await actorFor(ids.manager);
    const { countWorkingDays } = await import("@/platform/time");
    const created = await svc.createRun(manager, { period: "2026-12" });
    expect(created.uncompensated.some((u) => u.id === ids.uncomp)).toBe(true);
    const s = await svc.getRunSummary(manager, created.id);
    expect(s.uncompensated.some((u) => u.id === ids.uncomp)).toBe(true);
    const cal = { workWeek: [1, 2, 3, 4, 5], holidays: [] };
    const before = countWorkingDays("2026-12-01", "2026-12-16", cal);
    const afterDays = countWorkingDays("2026-12-17", "2026-12-31", cal);
    const raise = s.items.find((i) => i.employeeId === ids.raise)!;
    const basic = raise.lines.find((l) => l.code === "basic")!.amount.amount;
    expect(basic).toBe(Math.round((100_000 * before + 130_000 * afterDays) / (before + afterDays)));
    // An unchanged line keeps its exact amount.
    expect(raise.lines.find((l) => l.code === "internet")!.amount.amount).toBe(4_000);
    expect(raise.note).toMatch(/Pay changed on 2026-12-17/);

    const leaver = s.items.find((i) => i.employeeId === ids.leaver)!;
    expect(leaver.lopDaysTenths).toBe(countWorkingDays("2026-12-16", "2026-12-31", cal) * 10);
    expect(leaver.note).toMatch(/Last working day 2026-12-15/);
    const gone = s.items.find((i) => i.employeeId === ids.gone)!;
    expect(gone.lopDaysTenths).toBe(countWorkingDays("2026-12-11", "2026-12-31", cal) * 10);
    expect(s.items.some((i) => i.employeeId === ids.goneEarly)).toBe(false);
    const joiner = s.items.find((i) => i.employeeId === ids.joiner)!;
    expect(joiner.lopDaysTenths).toBe(countWorkingDays("2026-12-01", "2026-12-09", cal) * 10);

    // A leaver removed by mistake can be added back.
    await svc.removeRunItem(manager, gone.id, "Testing re-adding a leaver");
    await svc.addRunItem(manager, created.id, ids.gone);
    expect((await svc.getRunSummary(manager, created.id)).items.some((i) => i.employeeId === ids.gone)).toBe(true);
    await svc.deleteDraftRun(manager, created.id);
  });

  it("under the calendar_30 basis, days before joining count as calendar days", async () => {
    const { db } = await import("@/platform/db/client");
    const { payrollSettings } = await import("./schema");
    await db.update(payrollSettings).set({ lopBasis: "calendar_30" }).where(eq(payrollSettings.id, "payroll"));
    try {
      const manager = await actorFor(ids.manager);
      const created = await svc.createRun(manager, { period: "2026-12" });
      const joiner = (await svc.getRunSummary(manager, created.id)).items.find((i) => i.employeeId === ids.joiner)!;
      expect(joiner.lopDaysTenths).toBe(90); // 1–9 December
      expect(joiner.lines.find((l) => l.code === "lop")!.amount.amount).toBe(36_000); // 1200 × 9 ÷ 30
      await svc.deleteDraftRun(manager, created.id);
    } finally {
      await db.update(payrollSettings).set({ lopBasis: "working_days" }).where(eq(payrollSettings.id, "payroll"));
    }
  });
});

describe("expense threshold and FX (FIN-03)", () => {
  it("a typed FX rate cannot shrink a PKR expense below the threshold, and outlier rates go to approval", async () => {
    const finance = await import("@/modules/finance/service");
    const admin1 = await actorFor(ids.admin1);
    const manager = await actorFor(ids.manager);
    await finance.updateFinanceSettings(admin1, { approvalThreshold: "500" });
    const { id: categoryId } = await finance.saveCategory(admin1, { name: "Office" });
    const base = { categoryId, incurredOn: "2026-11-02", currency: "PKR", paymentMethod: "cash" as const };
    const absurd = await finance.createExpense(manager, { ...base, description: "Generator", amount: "1000000", fxRate: "999999" }, null);
    expect(absurd?.status).toBe("pending_approval");
    const outlier = await finance.createExpense(manager, { ...base, description: "Tea", amount: "10000", fxRate: "300" }, null);
    expect(outlier?.status).toBe("pending_approval");
    const fine = await finance.createExpense(manager, { ...base, description: "Stationery", amount: "10000", fxRate: "280.50" }, null);
    expect(fine?.status).toBe("recorded");
    // The same edit path re-checks it.
    expect((await finance.updateExpense(manager, fine!.id, { ...base, description: "Stationery", amount: "1000000", fxRate: "999999" })).status).toBe("pending_approval");

    // A delegated Employee cannot decide expenses either.
    const emp1 = await actorFor(ids.emp1);
    expect((await ui.getInbox(emp1)).some((r) => r.id === absurd!.approvalRequestId)).toBe(false);
    expect(await failure(ui.decide(emp1, { requestId: absurd!.approvalRequestId!, decision: "approved" }))).toMatch(/FORBIDDEN/);
    await ui.decide(admin1, { requestId: absurd!.approvalRequestId!, decision: "approved" });
    const { auditLog } = await import("@/platform/audit/schema");
    const { db } = await import("@/platform/db/client");
    const [a] = await db.select().from(auditLog).where(and(eq(auditLog.action, "finance.expense.approve"), eq(auditLog.entityId, absurd!.id)));
    expect(a.actorEmployeeId).toBe(ids.admin1);
  });
});

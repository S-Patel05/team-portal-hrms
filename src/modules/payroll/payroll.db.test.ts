/**
 * Payroll integration tests on a throwaway Postgres database (port 5433): lifecycle,
 * maker-checker, derived rate, disbursement rules, reconciliation gate, immutability
 * triggers, slip publication + rendering, employee isolation, acknowledgements, revisions.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import { samplePdf } from "./sample-pdf";

let t: TestDb;
type Svc = typeof import("./service");
let svc: Svc;
let ids: { superAdmin: string; admin: string; manager: string; realManager: string; a: string; b: string };
let runId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { cause?: Error; code?: string };
    return `${err.name} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

const proof = (label: string) => ({ filename: `${label}.pdf`, body: samplePdf(label, [label, String(Math.random())]) });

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
  const superAdmin = await makeEmployee({ role: "super_admin", name: "Owner Person" });
  // FINX-01: payroll is Super Admin only. "Admin Person" (compensation keeper, checker) and "Manager Person" (preparer)
  // are Super Admins here; a real Manager is kept to prove the refusal.
  const admin = await makeEmployee({ role: "super_admin", name: "Admin Person" });
  const manager = await makeEmployee({ role: "super_admin", name: "Manager Person" });
  const realManager = await makeEmployee({ role: "manager", name: "Real Manager" });
  const a = await makeEmployee({ name: "Alpha Employee" });
  const b = await makeEmployee({ name: "Bravo Employee" });
  // Employee A works under a pseudonym (BUILD-CONTRACT §9): legal "Rohan Mehta", work "Ravi M".
  const { employees } = await import("@/modules/org/schema");
  await db.update(employees).set({ firstName: "Rohan", lastName: "Mehta", workName: "Ravi M", displayName: "Ravi M" }).where(eq(employees.id, a.id));
  ids = { superAdmin: superAdmin.id, admin: admin.id, manager: manager.id, realManager: realManager.id, a: a.id, b: b.id };
  const { payLineTypes } = await import("./schema");
  const types = await db.select().from(payLineTypes);
  const id = (c: string) => types.find((x) => x.code === c)!.id;
  const adminActor = await actorFor(admin.id);
  await svc.createCompensationRecord(adminActor, { employeeId: a.id, effectiveFrom: "2026-01-01", reason: "initial", lines: [{ lineTypeId: id("basic"), amount: "1000.00" }] });
  await svc.createCompensationRecord(adminActor, {
    employeeId: b.id,
    effectiveFrom: "2026-01-01",
    reason: "initial",
    lines: [
      { lineTypeId: id("basic"), amount: "1234.57" },
      { lineTypeId: id("internet"), amount: "40.00" },
      { lineTypeId: id("income_tax"), amount: "50.00" },
    ],
  });
}, 180_000);

afterAll(async () => {
  const { closeRenderer } = await import("@/modules/render/service");
  await closeRenderer();
  await t?.drop();
});

describe("compensation (PAY-01)", () => {
  it("only compensation managers write it, and history is append-only", async () => {
    const { db } = await import("@/platform/db/client");
    const { compensationRecords } = await import("./schema");
    const employee = await actorFor(ids.a);
    expect(await failure(svc.createCompensationRecord(employee, { employeeId: ids.a, effectiveFrom: "2026-02-01", reason: "raise", lines: [] }))).toMatch(/Forbidden|admins/);
    const manager = await actorFor(ids.realManager);
    expect(await failure(svc.createCompensationRecord(manager, { employeeId: ids.a, effectiveFrom: "2026-02-01", reason: "raise", lines: [] }))).toMatch(/Forbidden|admins/);
    const [rec] = await db.select().from(compensationRecords).where(eq(compensationRecords.employeeId, ids.a));
    expect(await failure(db.update(compensationRecords).set({ note: "x" }).where(eq(compensationRecords.id, rec.id)))).toMatch(/append-only/);
    const history = await svc.getCompensationHistory(await actorFor(ids.admin), ids.b);
    expect(history.records[0].net.amount).toBe(123_457 + 4_000 - 5_000);
  });
});

describe("run lifecycle and maker-checker (PAY-02/03)", () => {
  it("drafts one item per compensated employee with exact totals", async () => {
    const owner = await actorFor(ids.superAdmin);
    ({ id: runId } = await svc.createRun(owner, { period: "2026-11" }));
    const s = await svc.getRunSummary(owner, runId);
    const mine = s.items.filter((i) => [ids.a, ids.b].includes(i.employeeId));
    expect(mine).toHaveLength(2);
    expect(s.items.find((i) => i.employeeId === ids.b)!.net.amount).toBe(122_457);
    expect(s.run.status).toBe("draft");
  });

  it("an employee cannot see or prepare payroll", async () => {
    const employee = await actorFor(ids.a);
    expect(await failure(svc.getRunSummary(employee, runId))).toMatch(/payroll staff/);
    expect(await failure(svc.createRun(employee, { period: "2026-12" }))).toMatch(/Forbidden|permission/);
  });

  it("LOP is computed, never typed, and items edit only in draft", async () => {
    const owner = await actorFor(ids.superAdmin);
    const s = await svc.getRunSummary(owner, runId);
    const itemA = s.items.find((i) => i.employeeId === ids.a)!;
    await svc.updateRunItem(owner, { itemId: itemA.id, lopDays: "1.5", lines: itemA.lines.map((l) => ({ lineTypeId: l.lineTypeId, amount: (l.amount.amount / 100).toFixed(2) })) });
    const after = (await svc.getRunSummary(owner, runId)).items.find((i) => i.employeeId === ids.a)!;
    const lop = after.lines.find((l) => l.code === "lop")!;
    // November 2026 has 21 working days: 1000 × 15/210 = 71.43
    expect(after.workingDays).toBe(21);
    expect(lop.amount.amount).toBe(7_143);
    expect(after.net.amount).toBe(100_000 - 7_143);
  });

  it("the preparer cannot approve their own run; a different approver can", async () => {
    const owner = await actorFor(ids.superAdmin);
    // Remove any other seeded employees from this run to keep the test focused.
    const s = await svc.getRunSummary(owner, runId);
    for (const it of s.items.filter((i) => ![ids.a, ids.b].includes(i.employeeId))) await svc.removeRunItem(owner, it.id, "Not part of this test");
    // A placeholder legal name (bootstrapped account) blocks submission, naming the WORK name.
    {
      const { db } = await import("@/platform/db/client");
      const { employees } = await import("@/modules/org/schema");
      await db.update(employees).set({ legalNameNeedsReview: true }).where(eq(employees.id, ids.a));
      const flagged = await svc.getRunSummary(owner, runId);
      expect(flagged.items.find((i) => i.employeeId === ids.a)?.legalNameNeedsReview).toBe(true);
      const msg = await failure(svc.submitRun(owner, runId));
      expect(msg).toMatch(/Verify the legal name of Ravi M/);
      expect(msg).not.toMatch(/Rohan/);
      await db.update(employees).set({ legalNameNeedsReview: false }).where(eq(employees.id, ids.a));
    }
    await svc.submitRun(owner, runId);
    expect(await failure(svc.decideRun(owner, { runId, decision: "approved" }))).toMatch(/different person/);

    const { db } = await import("@/platform/db/client");
    const { payrollItems } = await import("./schema");
    expect(await failure(db.update(payrollItems).set({ netMinor: 1 }).where(eq(payrollItems.runId, runId)))).toMatch(/frozen/);

    const admin = await actorFor(ids.admin);
    await svc.decideRun(admin, { runId, decision: "approved", comment: "ok" });
    const after = await svc.getRunSummary(admin, runId);
    expect(after.run.status).toBe("approved");
    expect(after.run.approvedByName).toBe("Admin Person");
  });
});

describe("remittance, disbursements and reconciliation (PAY-04/05/06)", () => {
  it("derives the effective rate from PKR received and USD sent", async () => {
    const manager = await actorFor(ids.manager);
    const r = await svc.recordRemittance(
      manager,
      { runId, sentOn: "2026-11-26", usdSent: "2215.00", usdFees: "25.00", receivedOn: "2026-11-27", pkrReceived: "616800", pkrFees: "0", bankReference: "WF-1", bankQuotedRate: "281.50" },
      proof("remittance"),
    );
    // 616,800 / 2,190 = 281.643835…
    expect(r.effectiveRate).toBe("281.643836");
    expect((await svc.getRunSummary(manager, runId)).run.status).toBe("funded");
  });

  it("requires an explanation when the paid amount differs, and rejects reused proofs", async () => {
    const manager = await actorFor(ids.manager);
    const s = await svc.getRunSummary(manager, runId);
    const itemA = s.items.find((i) => i.employeeId === ids.a)!;
    const itemB = s.items.find((i) => i.employeeId === ids.b)!;
    const base = { fees: "0", transferredOn: "2026-11-28", rail: "bank_transfer" as const, reference: "BT-1" };
    expect(await failure(svc.recordDisbursement(manager, { ...base, itemId: itemA.id, pkrAmount: "1" }, proof("a")))).toMatch(/Explain the difference/);
    const { expectedPayout } = await import("./calc");
    const expectedPkr = (net: Parameters<typeof expectedPayout>[0], rate: string) => expectedPayout(net, rate, "PKR");
    const exA = expectedPkr(itemA.net, "281.643836");
    const shared = proof("shared");
    await svc.recordDisbursement(manager, { ...base, itemId: itemA.id, pkrAmount: String(exA.amount / 100) }, shared);
    const exB = expectedPkr(itemB.net, "281.643836");
    expect(await failure(svc.recordDisbursement(manager, { ...base, itemId: itemB.id, pkrAmount: String(exB.amount / 100), reference: "BT-2" }, shared))).toMatch(/already used/);
    await svc.recordDisbursement(manager, { ...base, itemId: itemB.id, pkrAmount: String(exB.amount / 100 + 10), reference: "BT-2", fees: "25", varianceNote: "Rounded up at the employee's request" }, proof("b"));
    const ev = await svc.getRunEvidence(manager, runId);
    expect(ev.disbursements.filter((d) => !d.voided)).toHaveLength(2);
    const fx = ev.reconciliation.lines.find((l) => l.key === "fx_variance")!;
    expect(fx.amount.amount).toBe(1_000);
    expect(ev.reconciliation.lines.some((l) => l.key === "rounding_remainder")).toBe(true);
  });

  it("blocks Reconciled until the stated balance ties out, then locks the evidence", async () => {
    const manager = await actorFor(ids.manager);
    const ev = await svc.getRunEvidence(manager, runId);
    expect(ev.reconciliation.gates.every((g) => g.ok)).toBe(true);
    // The owner sent more USD than net payroll: the surplus lands in the float and must be explained.
    expect(ev.reconciliation.fundingToExplain?.amount).toBeGreaterThan(0);
    const closing = String(ev.reconciliation.closing!.amount / 100);
    expect(await failure(svc.reconcileRun(manager, { runId, statedClosing: closing }))).toMatch(/funding surplus/);
    expect(await failure(svc.reconcileRun(manager, { runId, statedClosing: "1", notes: "Owner sent extra for next month" }))).toMatch(/differs from the computed carry-over/);
    await svc.reconcileRun(manager, { runId, statedClosing: closing, notes: "Owner sent extra for next month" });
    const { db } = await import("@/platform/db/client");
    const { disbursements } = await import("./schema");
    expect(await failure(db.update(disbursements).set({ reference: "edited" }).where(eq(disbursements.runId, runId)))).toMatch(/locked/);
    expect(await failure(db.delete(disbursements).where(eq(disbursements.runId, runId)))).toMatch(/evidence/);
  });
});

describe("immutable slips, employee self-service and revisions (PAY-07..10)", () => {
  const hasChrome = existsSync(process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
  let slipA: string;
  let slipB: string;

  it("publishes one immutable slip per employee from a frozen snapshot", async () => {
    const manager = await actorFor(ids.manager);
    const { db } = await import("@/platform/db/client");
    const { salarySlips } = await import("./schema");
    // A legal name flagged after approval still blocks publishing: no slip, nothing frozen.
    const { employees } = await import("@/modules/org/schema");
    await db.update(employees).set({ legalNameNeedsReview: true }).where(eq(employees.id, ids.b));
    expect(await failure(svc.publishRun(manager, runId))).toMatch(/Verify the legal name of Bravo Employee/);
    expect(await db.select().from(salarySlips).where(eq(salarySlips.runId, runId))).toHaveLength(0);
    await db.update(employees).set({ legalNameNeedsReview: false }).where(eq(employees.id, ids.b));
    const res = await svc.publishRun(manager, runId);
    expect(res.slips).toBe(2);
    const rows = await db.select().from(salarySlips).where(eq(salarySlips.runId, runId));
    slipA = rows.find((r) => r.employeeId === ids.a)!.id;
    slipB = rows.find((r) => r.employeeId === ids.b)!.id;
    const a = rows.find((r) => r.id === slipA)!;
    expect(a.payslipNo).toMatch(/-202611$/);
    expect(a.verifyCode).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{2}$/);
    const snap = a.snapshot as { netInWords: string; pkr: { amount: number } | null; employee: { name: string } };
    expect(snap.netInWords).toBe("Nine Hundred Twenty-Eight US Dollars and Fifty-Seven Cents Only");
    // "Employee Name" on the slip is the LEGAL name, frozen at publish — never the work name.
    expect(snap.employee.name).toBe("Rohan Mehta");
    const { renderSlipHtml } = await import("./slip-template");
    const html = renderSlipHtml(a.snapshot as never, { fontCss: "", logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+" });
    expect(html).toContain("Rohan Mehta");
    expect(html).not.toContain("Ravi M");
    // Payroll run lines show "Legal (Work)" to payroll staff.
    const summary = await svc.getRunSummary(manager, runId);
    expect(summary.items.find((i) => i.employeeId === ids.a)?.name).toBe("Rohan Mehta (Ravi M)");
    expect(snap.pkr?.amount).toBeGreaterThan(0);
    expect(await failure(db.update(salarySlips).set({ netMinor: 1 }).where(eq(salarySlips.id, slipA)))).toMatch(/immutable/);
    expect(await failure(db.delete(salarySlips).where(eq(salarySlips.id, slipA)))).toMatch(/never be deleted/);
  });

  it.skipIf(!hasChrome)("renders the PDF once and serves it only to its employee", async () => {
    await svc.renderSlip(slipA);
    // Duplicate jobs for one slip: the advisory-lock claim lets exactly one render; the other
    // either finds the PDF or throws the retryable busy error. Never two immutable files.
    const dup = await Promise.allSettled([svc.renderSlip(slipB), svc.renderSlip(slipB)]);
    for (const r of dup) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(svc.SlipRenderBusyError);
    const { db } = await import("@/platform/db/client");
    const { files } = await import("@/platform/storage/schema");
    const slipFiles = await db.select({ id: files.id }).from(files).where(and(eq(files.ownerKind, "payroll.slip"), eq(files.ownerId, slipB)));
    expect(slipFiles).toHaveLength(1);
    const { salarySlips } = await import("./schema");
    const [a] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipA));
    expect(a.pdfFileId).toBeTruthy();
    expect(a.pdfSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await failure(db.update(salarySlips).set({ pdfFileId: a.id }).where(eq(salarySlips.id, slipA)))).toMatch(/never be replaced/);
    await svc.renderSlip(slipA); // idempotent: no re-render
    const [again] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipA));
    expect(again.pdfSha256).toBe(a.pdfSha256);

    const empA = await actorFor(ids.a);
    const empB = await actorFor(ids.b);
    expect(await svc.getSlipDownloadUrl(empA, slipA)).toMatch(/^\/api\/files\//);
    expect(await failure(svc.getSlipDownloadUrl(empB, slipA))).toMatch(/cannot access/);
    const mine = await svc.listMySalary(empA);
    expect(mine.map((m) => m.id)).toEqual([slipA]);
    expect(mine[0].transfer?.pkr.amount).toBeGreaterThan(0);
  });

  it.skipIf(!hasChrome)("a narrow (team-scoped) payroll grant opens no one's slip, does no payroll work and approves nothing", async () => {
    const { db } = await import("@/platform/db/client");
    const { permissionOverrides } = await import("@/platform/authz/schema");
    const { employeesWithPermission } = await import("@/platform/approvals");
    // The Access page can grant any permission at team scope; payroll work is company-wide, so it must not count.
    await db.insert(permissionOverrides).values(
      (["payroll.prepare", "payroll.approve", "payroll.disburse", "payroll.publish"] as const).map((permission) => ({
        employeeId: ids.b,
        permission,
        effect: "grant" as const,
        scope: "team" as const,
        reason: "narrow grant test",
      })),
    );
    try {
      const narrow = await actorFor(ids.b);
      expect(narrow.permissions.get("payroll.prepare")).toBeUndefined(); // FINX-01: never held below Super Admin
      expect(await failure(svc.getSlipDownloadUrl(narrow, slipA))).toMatch(/cannot access/);
      expect(await failure(svc.listAddableEmployees(narrow, runId))).toMatch(/permission/);
      expect(await failure(svc.createRun(narrow, { period: "2027-01" }))).toMatch(/permission/);
      expect(await failure(svc.publishRun(narrow, runId))).toMatch(/permission/);
      expect(await employeesWithPermission("payroll.approve")).not.toContain(ids.b);
      expect(await employeesWithPermission("payroll.approve")).toContain(ids.admin);
    } finally {
      await db.update(permissionOverrides).set({ revokedAt: new Date() }).where(eq(permissionOverrides.employeeId, ids.b));
    }
  });

  it.skipIf(!hasChrome)("acknowledgements: own transfers only; open discrepancies block closing", async () => {
    const empA = await actorFor(ids.a);
    const empB = await actorFor(ids.b);
    const [mine] = await svc.listMySalary(empA);
    expect(await failure(svc.acknowledgeDisbursement(empB, { disbursementId: mine.transfer!.id, kind: "received" }))).toMatch(/own transfers/);
    const { id: ackId } = await svc.acknowledgeDisbursement(empA, { disbursementId: mine.transfer!.id, kind: "discrepancy", message: "Amount looks short" });
    const manager = await actorFor(ids.manager);
    expect(await failure(svc.closeRun(manager, runId))).toMatch(/discrepancy/);
    await svc.resolveDiscrepancy(manager, { ackId, resolution: "Checked: the amount matches the bank statement." });
    await svc.acknowledgeDisbursement(empA, { disbursementId: mine.transfer!.id, kind: "received" });
    await svc.closeRun(manager, runId);
    expect((await svc.getRunSummary(manager, runId)).run.status).toBe("closed");
  });

  it("a correction creates a linked revision and leaves the original untouched", async () => {
    const manager = await actorFor(ids.manager);
    const slips = await svc.listRunSlips(manager, runId);
    const orig = slips.find((s) => s.id === slipB)!;
    const lines = orig.lines.map((l) => ({ lineTypeId: l.lineTypeId, amount: (l.amount / 100).toFixed(2) }));
    const { db } = await import("@/platform/db/client");
    const { payLineTypes, salarySlips } = await import("./schema");
    const [bonus] = await db.select().from(payLineTypes).where(eq(payLineTypes.code, "performance_bonus"));
    expect(await failure(svc.issueSlipCorrection(manager, { slipId: slipB, reason: "x", lines }))).toMatch(/Explain/);
    expect(await failure(svc.issueSlipCorrection(manager, { slipId: slipB, reason: "No actual change here", lines }))).toMatch(/Nothing changed/);
    const r = await svc.issueSlipCorrection(manager, { slipId: slipB, reason: "Missed Q4 bonus", lines: [...lines, { lineTypeId: bonus.id, amount: "100.00" }] });
    expect(r.payslipNo).toMatch(/-202611-R1$/);
    const [o] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipB));
    const [n] = await db.select().from(salarySlips).where(eq(salarySlips.id, r.id));
    expect(n.supersedesId).toBe(o.id);
    expect(n.netMinor).toBe(o.netMinor + 10_000);
    expect(await failure(svc.issueSlipCorrection(manager, { slipId: slipB, reason: "Correcting the old one again", lines }))).toMatch(/latest revision/);
  });
});

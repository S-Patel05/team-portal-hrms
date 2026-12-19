/** Finance integration tests: threshold approvals (FIN-03), entry-rate conversion, recurring idempotency, export safety + authz. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";

let t: TestDb;
type Svc = typeof import("./service");
let svc: Svc;
let ids: { owner: string; maker: string; admin: string; manager: string; employee: string };
let categoryId: string;

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return `${(e as Error).name} ${(e as Error).message}`;
  }
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  // Cross-border example configuration: books in USD, payroll paid out in PKR.
  {
    const { db } = await import("@/platform/db/client");
    const { loadCompanySettings } = await import("@/modules/settings/service");
    await loadCompanySettings();
    const { companySettings } = await import("@/modules/settings/schema");
    await db.update(companySettings).set({ baseCurrency: "USD", payoutCurrency: "PKR" });
  }
  // FINX-01: finance is Super Admin only. Two Super Admins: one records (maker), the owner approves (checker).
  const owner = await makeEmployee({ role: "super_admin" });
  const maker = await makeEmployee({ role: "super_admin" });
  const admin = await makeEmployee({ role: "admin" });
  const manager = await makeEmployee({ role: "manager" });
  const employee = await makeEmployee();
  ids = { owner: owner.id, maker: maker.id, admin: admin.id, manager: manager.id, employee: employee.id };
  ({ id: categoryId } = await svc.saveCategory(await actorFor(maker.id), { name: "Software & SaaS" }));
}, 180_000);

afterAll(async () => {
  await t?.drop();
});

describe("expenses", () => {
  it("converts at the entry rate and stores both currencies", async () => {
    const manager = await actorFor(ids.maker);
    const r = await svc.createExpense(manager, { description: "GitHub Team", categoryId, incurredOn: "2026-11-05", amount: "40.00", currency: "USD", paymentMethod: "card", fxRate: "281.10" }, null);
    expect(r?.status).toBe("recorded");
    const [row] = (await svc.listExpenses(manager)).filter((e) => e.id === r!.id);
    expect(row.usd.amount).toBe(4_000);
    expect(row.pkr.amount).toBe(1_124_400);
    expect(row.fxRateSource).toBe("manual");
  });

  it("routes above-threshold expenses through the approval inbox to someone else", async () => {
    const manager = await actorFor(ids.maker);
    const r = await svc.createExpense(manager, { description: "Laptop", categoryId, incurredOn: "2026-11-05", amount: "1499.00", currency: "USD", paymentMethod: "card", fxRate: "281.10" }, null);
    expect(r?.status).toBe("pending_approval");
    const { decideApproval } = await import("@/platform/approvals");
    expect(await failure(decideApproval(manager, { requestId: r!.approvalRequestId!, decision: "approved" }))).toMatch(/own request/);
    await decideApproval(await actorFor(ids.owner), { requestId: r!.approvalRequestId!, decision: "approved", comment: "ok" });
    const [row] = (await svc.listExpenses(manager)).filter((e) => e.id === r!.id);
    expect(row.status).toBe("approved");
    expect(await failure(svc.updateExpense(manager, r!.id, { description: "x", categoryId, incurredOn: "2026-11-05", amount: "1", currency: "USD", paymentMethod: "card", fxRate: "281" }))).toMatch(/final/);
  });

  it("refuses employees and requires a rate when no payroll rate exists", async () => {
    const employee = await actorFor(ids.employee);
    expect(await failure(svc.createExpense(employee, { description: "x", categoryId, incurredOn: "2026-11-05", amount: "1", currency: "USD", paymentMethod: "card" }, null))).toMatch(/Forbidden|permission/);
    expect(await failure(svc.listExpenses(employee))).toMatch(/finance staff/);
    const manager = await actorFor(ids.maker);
    expect(await failure(svc.createExpense(manager, { description: "x", categoryId, incurredOn: "2026-11-05", amount: "1", currency: "USD", paymentMethod: "card" }, null))).toMatch(/rate/);
  });
});

describe("recurring expenses", () => {
  it("records each month once, however often the job runs", async () => {
    const admin = await actorFor(ids.owner);
    await svc.saveRecurring(admin, { description: "Office rent", categoryId, amount: "185000", currency: "PKR", paymentMethod: "bank_transfer", dayOfMonth: 1, startMonth: "2026-10-01" });
    // A payroll run rate in force (recurring entries convert at it).
    const { db } = await import("@/platform/db/client");
    const { payrollRuns, remittances } = await import("@/modules/payroll/schema");
    const [run] = await db.insert(payrollRuns).values({ periodMonth: "2026-10-01", payDate: "2026-10-30", workingDays: 22, preparedBy: ids.maker, status: "approved", payoutCurrency: "PKR" }).returning();
    await db.insert(remittances).values({ runId: run.id, sentOn: "2026-10-26", usdSentMinor: 100_000, receivedOn: "2026-10-27", pkrReceivedMinor: 28_110_000, effectiveRate: "281.100000", bankReference: "T", proofFileId: run.id });
    const first = await svc.generateRecurringExpenses(admin, "2026-11-20");
    const again = await svc.generateRecurringExpenses(admin, "2026-11-21");
    expect(first.created).toBe(1);
    expect(again.created).toBe(0);
    const { expenses } = await import("./schema");
    const rows = await db.select().from(expenses).where(eq(expenses.description, "Office rent"));
    expect(rows).toHaveLength(1);
    expect(rows[0].recurringPeriod).toBe("2026-11-01");
    expect(rows[0].fxRateSource).toBe("payroll_run");
    expect(rows[0].usdAmountMinor).toBe(65_813);
  });
});

describe("exports (FIN-05)", () => {
  it("neutralizes formula injection from user text and is finance.view only", async () => {
    const manager = await actorFor(ids.maker);
    await svc.saveVendor(manager, { name: '=HYPERLINK("http://evil.example","x")' }).catch(() => undefined);
    await svc.createExpense(manager, { description: "=1+2", categoryId, incurredOn: "2026-11-06", amount: "10.00", currency: "USD", paymentMethod: "card", fxRate: "281", notes: "@SUM(A1:A9)" }, null);
    const file = await svc.buildFinanceExport(manager, { dataset: "expenses", format: "csv", from: "2026-11-01", to: "2026-11-30" });
    const csv = file.body.toString("utf8");
    expect(csv).toContain("'=1+2");
    expect(csv).toContain("'@SUM(A1:A9)");
    expect(csv).not.toMatch(/(^|,)=1\+2/m);
    const xlsx = await svc.buildFinanceExport(manager, { dataset: "expenses", format: "xlsx", from: "2026-11-01", to: "2026-11-30" });
    expect(xlsx.body.subarray(0, 2).toString("latin1")).toBe("PK");
    const employee = await actorFor(ids.employee);
    expect(await failure(svc.buildFinanceExport(employee, { dataset: "payroll", format: "csv", from: "2026-01-01", to: "2026-12-31" }))).toMatch(/Forbidden|permission/);
  });
});

describe("finance permissions are company-wide (org scope only)", () => {
  const FINANCE = ["finance.view", "finance.manage", "expenses.manage", "expenses.approve"] as const;

  it("a team-scoped finance grant opens no finance data, does no finance work and approves nothing", async () => {
    const { db } = await import("@/platform/db/client");
    const { permissionOverrides } = await import("@/platform/authz/schema");
    const { employeesWithPermission } = await import("@/platform/approvals");
    const { fileAccessPolicies } = await import("./files");
    const lead = await makeEmployee({ role: "team_lead" });
    // Rows written directly (as an older Access page or a script could have): they must authorize nothing.
    await db.insert(permissionOverrides).values(
      FINANCE.map((permission) => ({ employeeId: lead.id, permission, effect: "grant" as const, scope: "team" as const, reason: "narrow finance grant test" })),
    );
    const narrow = await actorFor(lead.id);
    for (const p of FINANCE) expect(narrow.permissions.has(p)).toBe(false);
    expect(await failure(svc.listExpenses(narrow))).toMatch(/finance staff/);
    expect(await failure(svc.listCategories(narrow))).toMatch(/finance staff/);
    expect(await failure(svc.getFinanceSettings(narrow))).toMatch(/finance staff/);
    expect(await failure(svc.getFinanceDashboard(narrow))).toMatch(/Forbidden|permission/);
    expect(await failure(svc.buildFinanceExport(narrow, { dataset: "payroll", format: "csv", from: "2026-01-01", to: "2026-12-31" }))).toMatch(/Forbidden|permission/);
    expect(
      await failure(svc.createExpense(narrow, { description: "Team lunch", categoryId, incurredOn: "2026-11-05", amount: "20", currency: "USD", paymentMethod: "card", fxRate: "281" }, null)),
    ).toMatch(/Forbidden|permission/);
    expect(await failure(svc.saveCategory(narrow, { name: "Team snacks" }))).toMatch(/Forbidden|permission/);
    expect(await failure(svc.updateFinanceSettings(narrow, { approvalThreshold: "1" }))).toMatch(/Forbidden|permission/);
    expect(await failure(svc.saveVendor(narrow, { name: "Corner shop" }))).toMatch(/cannot manage vendors/);
    const receipts = fileAccessPolicies.find((p) => p.ownerKind === "finance.receipt")!;
    expect(await receipts.canRead(narrow, {} as never)).toBe(false);
    expect(await employeesWithPermission("expenses.approve")).not.toContain(lead.id);
    expect(await employeesWithPermission("finance.manage")).not.toContain(lead.id);
  });

  it("the Access API refuses a narrow finance grant and accepts a company-wide one", async () => {
    const { grantPermission } = await import("@/platform/authz/grants");
    const owner = await actorFor(ids.owner);
    const lead = await makeEmployee({ role: "team_lead" });
    for (const scope of ["team", "self"] as const) {
      expect(await failure(grantPermission(owner, { employeeId: lead.id, permission: "expenses.manage", scope, reason: "test" }))).toMatch(/company-wide/);
    }
    expect((await actorFor(lead.id)).permissions.has("expenses.manage")).toBe(false);
    // FINX-01: even a company-wide grant is refused below Super Admin, and a granted row is ignored.
    expect(await failure(grantPermission(owner, { employeeId: lead.id, permission: "finance.view", scope: "org", reason: "test" }))).toMatch(/Super Admins only/);
    const another = await makeEmployee({ role: "super_admin" });
    await grantPermission(owner, { employeeId: another.id, permission: "finance.view", scope: "org", reason: "test" });
    expect((await svc.getFinanceDashboard(await actorFor(another.id))).months.length).toBeGreaterThan(0);
  });
});

describe("finance is top management only (FINX-01, user decision 2026-11-25)", () => {
  it("admins, managers, team leads and employees can neither record nor view any expense or finance record", async () => {
    const lead = await makeEmployee({ role: "team_lead" });
    for (const id of [ids.admin, ids.manager, lead.id, ids.employee]) {
      const a = await actorFor(id);
      expect(await failure(svc.listExpenses(a))).toMatch(/finance staff/);
      expect(await failure(svc.createExpense(a, { description: "x", categoryId, incurredOn: "2026-11-05", amount: "5", currency: "USD", paymentMethod: "card", fxRate: "281" }, null))).toMatch(/Forbidden|permission/);
      expect(await failure(svc.getFinanceDashboard(a))).toMatch(/Forbidden|permission/);
      expect(await failure(svc.saveRecurring(a, { description: "x", categoryId, amount: "1", currency: "USD", paymentMethod: "card", dayOfMonth: 1, startMonth: "2026-10-01" }))).toMatch(/Forbidden|permission/);
      expect(await failure(svc.buildFinanceExport(a, { dataset: "expenses", format: "csv", from: "2026-01-01", to: "2026-12-31" }))).toMatch(/Forbidden|permission/);
    }
  });

  it("a recurring template kept by someone below Super Admin no longer records expenses", async () => {
    const { db } = await import("@/platform/db/client");
    const { recurringExpenses, expenses } = await import("./schema");
    await db.insert(recurringExpenses).values({ description: "Old admin template", categoryId, amountMinor: 1000, currency: "USD", startMonth: "2026-11-01", createdBy: ids.admin });
    await svc.generateRecurringExpenses(await actorFor(ids.owner), "2026-11-20");
    expect(await db.select().from(expenses).where(eq(expenses.description, "Old admin template"))).toHaveLength(0);
  });
});

describe("single-currency company (generic config)", () => {
  it("records an expense without any exchange rate when payroll pays out in the base currency", async () => {
    const { db } = await import("@/platform/db/client");
    const { companySettings } = await import("@/modules/settings/schema");
    await db.update(companySettings).set({ baseCurrency: "USD", payoutCurrency: null });
    try {
      const manager = await actorFor(ids.maker);
      const created = await svc.createExpense(manager, { description: "Team lunch", categoryId, incurredOn: "2026-10-05", amount: "84.50", currency: "USD", paymentMethod: "card" }, null);
      const row = (await svc.listExpenses(manager)).find((e) => e.id === created!.id)!;
      expect(row.fxRateSource).toBe("same_currency");
      expect(row.usd).toEqual(row.pkr);
      expect(row.usd.amount).toBe(8_450);
      expect(await failure(svc.createExpense(manager, { description: "x", categoryId, incurredOn: "2026-10-05", amount: "1", currency: "PKR", paymentMethod: "card" }, null))).toMatch(/highlighted/);
    } finally {
      await db.update(companySettings).set({ payoutCurrency: "PKR" });
    }
  });
});

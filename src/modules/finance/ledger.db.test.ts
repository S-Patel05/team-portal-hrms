/**
 * Cash-book integration tests (FINX-01..10): Super-Admin-only access for every service, money
 * maths on transfers, retainer invoice idempotency, receivables and aging, statement import,
 * matching and reconciliation, report totals that tie out, soft delete with undo and history,
 * payroll/expense posting, and export safety.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let ledger: typeof import("./ledger");
let rec: typeof import("./receivables");
let st: typeof import("./statements");
let reports: typeof import("./reports");
let maker: Actor;
let checker: Actor;
let ids: { usd: string; pkr: string; wise: string; client: string; project: string; incomeCat: string; costCat: string };
const others: Record<string, Actor> = {};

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
  // Cross-border example configuration: books in USD, payroll paid out in PKR.
  {
    const { db } = await import("@/platform/db/client");
    const { loadCompanySettings } = await import("@/modules/settings/service");
    await loadCompanySettings();
    const { companySettings } = await import("@/modules/settings/schema");
    await db.update(companySettings).set({ baseCurrency: "USD", payoutCurrency: "PKR" });
  }
  ledger = await import("./ledger");
  rec = await import("./receivables");
  st = await import("./statements");
  reports = await import("./reports");
  maker = await actorFor((await makeEmployee({ role: "super_admin" })).id);
  checker = await actorFor((await makeEmployee({ role: "super_admin" })).id);
  for (const role of ["admin", "manager", "team_lead", "employee"] as const) others[role] = await actorFor((await makeEmployee({ role })).id);

  const { db } = await import("@/platform/db/client");
  const { clients, projects } = await import("@/modules/clients/schema");
  const [c] = await db.insert(clients).values({ name: `Client ${Date.now()}` }).returning();
  const [p] = await db.insert(projects).values({ clientId: c.id, name: "Portal", code: `P-${Date.now()}`, type: "new_build", ownerId: maker.employeeId }).returning();
  // A payroll rate so PKR converts (the reference rate for PKR lines).
  const { payrollRuns, remittances } = await import("@/modules/payroll/schema");
  const [run] = await db.insert(payrollRuns).values({ periodMonth: "2026-09-01", payDate: "2026-09-30", workingDays: 22, preparedBy: maker.employeeId, status: "approved", payoutCurrency: "PKR" }).returning();
  await db.insert(remittances).values({ runId: run.id, sentOn: "2026-09-26", usdSentMinor: 1_000_000, usdFeesMinor: 2_500, receivedOn: "2026-09-27", pkrReceivedMinor: 280_000_000, effectiveRate: "280.000000", bankReference: "REM-1", proofFileId: run.id });

  const usd = await ledger.saveAccount(maker, { name: "Wells", kind: "bank", currency: "USD", openingBalance: "50000.00", openingDate: "2026-01-01" });
  const pkr = await ledger.saveAccount(maker, { name: "Riverstone", kind: "bank", currency: "PKR", openingBalance: "1000000.00", openingDate: "2026-01-01" });
  const wise = await ledger.saveAccount(maker, { name: "Wise", kind: "wallet", currency: "USD", openingBalance: "0", openingDate: "2026-01-01" });
  const cats = await ledger.listFinCategories(maker);
  const costCat = await ledger.saveFinCategory(maker, { name: "Hosting", kind: "expense", monthlyBudget: "500" });
  ids = { usd: usd.id, pkr: pkr.id, wise: wise.id, client: c.id, project: p.id, incomeCat: cats.find((x) => x.name === "Other income")!.id, costCat: costCat.id };
}, 240_000);

afterAll(async () => {
  await t?.drop();
});

describe("forms name the missing field and ask before a likely double entry", () => {
  const someId = "019a6f00-0000-7000-8000-000000000001";
  it("an empty account or category picker is a field error, not an internal error", async () => {
    expect(await failure(rec.recordInvoicePayment(maker, { invoiceId: someId, accountId: "", amount: "10", receivedOn: "2026-11-02" }))).toMatch(/check the highlighted/);
    expect(await failure(rec.payBill(maker, { billId: someId, accountId: "", paidOn: "2026-11-02" }))).toMatch(/check the highlighted/);
    expect(await failure(st.createFromLine(maker, { lineId: someId, categoryId: "" }))).toMatch(/check the highlighted/);
  });

  it("warns on a same-account, same-amount line within two days only when the form asks, and saves when confirmed", async () => {
    const base = { accountId: ids.wise, kind: "income" as const, amount: "321.00", occurredOn: "2026-06-10", description: "Hosting refund" };
    const made = [await ledger.recordTransaction(maker, { ...base, warnIfDuplicate: true })];
    expect(await failure(ledger.recordTransaction(maker, { ...base, occurredOn: "2026-06-11", warnIfDuplicate: true }))).toMatch(/already recorded/);
    made.push(await ledger.recordTransaction(maker, { ...base, occurredOn: "2026-06-11" }));
    made.push(await ledger.recordTransaction(maker, { ...base, occurredOn: "2026-06-20", warnIfDuplicate: true }));
    // Soft-delete them again so later report totals are unaffected.
    for (const x of made) await ledger.deleteTransaction(maker, x.id);
  });

  it("warns on a second active retainer for the same client and project with overlapping dates", async () => {
    const r = { clientId: ids.client, title: "Support", amount: "1500", currency: "USD", cadence: "monthly", startOn: "2030-01-01" };
    const first = await rec.saveRetainer(maker, { ...r, warnIfDuplicate: true });
    expect(await failure(rec.saveRetainer(maker, { ...r, startOn: "2030-02-01", warnIfDuplicate: true }))).toMatch(/already recorded/);
    const second = await rec.saveRetainer(maker, { ...r, startOn: "2030-02-01" });
    const { db } = await import("@/platform/db/client");
    const { finRetainers } = await import("./ledger-schema");
    for (const x of [first, second]) await db.delete(finRetainers).where(eq(finRetainers.id, x.id));
  });
});

describe("FINX-01: the cash book is Super Admin only", () => {
  it("every role below Super Admin is refused every finance read and write", async () => {
    const reads: [string, (a: Actor) => Promise<unknown>][] = [
      ["lookups", (a) => ledger.getLedgerLookups(a)],
      ["accounts", (a) => ledger.listAccounts(a)],
      ["transactions", (a) => ledger.listTransactions(a)],
      ["transfers", (a) => ledger.listTransfers(a)],
      ["categories", (a) => ledger.listFinCategories(a)],
      ["invoices", (a) => rec.listInvoices(a)],
      ["retainers", (a) => rec.listRetainers(a)],
      ["bills", (a) => rec.listBills(a)],
      ["recurring costs", (a) => rec.upcomingRecurringCosts(a)],
      ["reconciliation", (a) => st.getReconciliation(a, ids.usd)],
      ["overview", (a) => reports.getFinanceOverview(a)],
      ["reports", (a) => reports.getFinanceReports(a)],
      ["export", (a) => reports.buildLedgerExport(a, { dataset: "transactions", format: "csv", from: "2026-01-01", to: "2026-12-31" })],
    ];
    const writes: [string, (a: Actor) => Promise<unknown>][] = [
      ["account", (a) => ledger.saveAccount(a, { name: "Sneaky", kind: "bank", currency: "USD", openingBalance: "1", openingDate: "2026-01-01" })],
      ["category", (a) => ledger.saveFinCategory(a, { name: "Sneaky", kind: "expense" })],
      ["transaction", (a) => ledger.recordTransaction(a, { accountId: ids.usd, kind: "expense", amount: "1", occurredOn: "2026-11-01", description: "x" })],
      ["transfer", (a) => ledger.recordTransfer(a, { fromAccountId: ids.usd, toAccountId: ids.wise, sent: "1", sentOn: "2026-11-01" })],
      ["invoice", (a) => rec.createInvoice(a, { clientId: ids.client, kind: "one_off", title: "x", currency: "USD", amount: "1", issuedOn: "2026-11-01" })],
      ["retainer", (a) => rec.saveRetainer(a, { clientId: ids.client, title: "x", amount: "1", currency: "USD", cadence: "monthly", startOn: "2026-11-01" })],
      ["retainer invoices", (a) => rec.generateRetainerInvoices(a, "2026-11-01")],
      ["bill", (a) => rec.saveBill(a, { payee: "x", description: "x", categoryId: ids.costCat, currency: "USD", amount: "1", billDate: "2026-11-01", dueOn: "2026-11-02" })],
      ["import", (a) => st.importStatement(a, { accountId: ids.usd, filename: "x.csv", csv: "Date,Description,Amount\n2026-11-01,x,1" })],
      ["reconcile", (a) => st.reconcileAccount(a, { accountId: ids.usd, through: "2026-11-01", statementBalance: "1" })],
      ["payroll accounts", (a) => ledger.setPayrollAccounts(a, { usdAccountId: null, pkrAccountId: null })],
    ];
    for (const [role, a] of Object.entries(others)) {
      for (const [name, fn] of [...reads, ...writes]) {
        expect(await failure(fn(a)), `${role} → ${name}`).toMatch(/Forbidden|Super Admins only/);
      }
    }
    // A Super Admin in a read-only "view as" session cannot write either.
    expect(await failure(ledger.saveAccount({ ...maker, readOnly: true }, { name: "RO", kind: "bank", currency: "USD", openingBalance: "0", openingDate: "2026-01-01" }))).toMatch(/ReadOnly|read-only|viewing/i);
    // And both Super Admins can read everything.
    for (const a of [maker, checker]) expect((await ledger.listAccounts(a)).length).toBeGreaterThanOrEqual(3);
  });

  it("finance notifications and approvals only ever reach Super Admins", async () => {
    const { employeesWithPermission } = await import("@/platform/approvals");
    const holders = await employeesWithPermission("finance.view");
    for (const a of Object.values(others)) expect(holders).not.toContain(a.employeeId);
    expect(holders).toEqual(expect.arrayContaining([maker.employeeId, checker.employeeId]));
    for (const p of ["expenses.approve", "payroll.approve", "payroll.prepare", "compensation.view"] as const) {
      const h = await employeesWithPermission(p);
      for (const a of Object.values(others)) expect(h, p).not.toContain(a.employeeId);
    }
  });

  it("attachments are readable by Super Admins only", async () => {
    const { fileAccessPolicies } = await import("./files");
    const pol = fileAccessPolicies.find((p) => p.ownerKind === "finance.attachment")!;
    for (const a of Object.values(others)) expect(await pol.canRead(a, {} as never)).toBe(false);
    expect(await pol.canRead(maker, {} as never)).toBe(true);
  });
});

describe("payroll and expenses post into the cash book", () => {
  it("a remittance becomes a USD→PKR transfer pair plus a fee line, idempotently", async () => {
    await ledger.syncLedgerSources(undefined, { force: true });
    await ledger.syncLedgerSources(undefined, { force: true });
    const { db } = await import("@/platform/db/client");
    const { finTransactions } = await import("./ledger-schema");
    const [rem] = await (await import("@/modules/payroll/ledger-feed")).listRemittancesForLedger();
    const rows = await db.select().from(finTransactions).where(and(eq(finTransactions.sourceId, rem.id), isNull(finTransactions.deletedAt)));
    expect(rows.filter((r) => r.kind === "transfer")).toHaveLength(2);
    expect(rows.filter((r) => r.kind === "expense")).toHaveLength(1);
    const out = rows.find((r) => r.direction === "out" && r.kind === "transfer")!;
    const inn = rows.find((r) => r.direction === "in")!;
    expect(out.accountId).toBe(ids.usd);
    expect(out.amountMinor).toBe(1_000_000);
    expect(inn.accountId).toBe(ids.pkr);
    expect(inn.amountMinor).toBe(280_000_000);
    expect(rows.find((r) => r.kind === "expense")!.amountMinor).toBe(2_500);
  });
});

describe("money maths", () => {
  it("a USD→PKR transfer derives the effective rate after the fee and moves the right amounts", async () => {
    const before = await ledger.listAccounts(maker, { asOf: "2026-12-31" });
    const r = await ledger.recordTransfer(maker, { fromAccountId: ids.usd, toAccountId: ids.pkr, sent: "1,000.00", fee: "25.00", received: "277,350.00", sentOn: "2026-10-03", receivedOn: "2026-10-04" });
    expect(r.effectiveRate).toBe("270.585366"); // 277,350 ÷ 1,025
    const after = await ledger.listAccounts(maker, { asOf: "2026-12-31" });
    const bal = (list: typeof before, id: string) => list.find((a) => a.id === id)!.balance;
    expect(bal(before, ids.usd) - bal(after, ids.usd)).toBe(102_500);
    expect(bal(after, ids.pkr) - bal(before, ids.pkr)).toBe(27_735_000);
    // Transfers are not income or cost; only the fee is.
    const { rows } = await ledger.listTransactions(maker, { from: "2026-10-03", to: "2026-10-04" });
    expect(rows.filter((x) => x.kind === "transfer")).toHaveLength(2);
    expect(rows.filter((x) => x.kind === "expense" && x.amount === 2_500)).toHaveLength(1);
  });

  it("refuses a transfer to the same account and an amount of zero", async () => {
    expect(await failure(ledger.recordTransfer(maker, { fromAccountId: ids.usd, toAccountId: ids.usd, sent: "1", sentOn: "2026-10-03" }))).toMatch(/check/);
    expect(await failure(ledger.recordTransaction(maker, { accountId: ids.usd, kind: "expense", amount: "0", occurredOn: "2026-10-03", description: "x" }))).toMatch(/check/);
  });

  it("converts PKR money out at the payroll rate on the day", async () => {
    const { id } = await ledger.recordTransaction(maker, { accountId: ids.pkr, kind: "expense", amount: "28,000.00", occurredOn: "2026-10-10", description: "Generator fuel", categoryId: ids.costCat });
    const { rows } = await ledger.listTransactions(maker, { q: "Generator fuel" });
    expect(rows[0].id).toBe(id);
    expect(rows[0].usdAmount).toBe(10_000); // 28,000 ÷ 280
  });
});

describe("edits keep history; deletes are soft with undo (FINX-07)", () => {
  it("records, edits, deletes and restores with every step in history", async () => {
    const { id } = await ledger.recordTransaction(maker, { accountId: ids.usd, kind: "income", amount: "12.34", occurredOn: "2026-10-31", description: "Interest", categoryId: ids.incomeCat });
    await ledger.updateTransaction(checker, id, { amount: "12.50", notes: "Corrected from the statement" });
    await ledger.deleteTransaction(maker, id);
    expect((await ledger.listTransactions(maker, { q: "Interest" })).rows.find((r) => r.id === id)).toBeUndefined();
    expect((await ledger.listTransactions(maker, { q: "Interest", deleted: true })).rows.find((r) => r.id === id)).toBeDefined();
    await ledger.restoreTransaction(maker, id);
    const history = await ledger.getTransactionHistory(maker, id);
    expect(history.map((h) => h.action)).toEqual(["created", "updated", "deleted", "restored"]);
    expect(history[1].changes.find((c) => c.field === "Amount")).toMatchObject({ before: "USD 12.34", after: "USD 12.50" });
  });

  it("lines that came from payroll cannot be deleted here", async () => {
    const { rows } = await ledger.listTransactions(maker, { kind: "transfer" });
    const payroll = rows.find((r) => r.source === "payroll_remittance")!;
    expect(await failure(ledger.deleteTransaction(maker, payroll.id))).toMatch(/payroll/);
  });
});

describe("retainers (FINX-04)", () => {
  it("creates one invoice per period however often (and however concurrently) it runs", async () => {
    const { id } = await rec.saveRetainer(maker, { clientId: ids.client, projectId: ids.project, title: "Care plan", amount: "4500", currency: "USD", cadence: "monthly", startOn: "2026-08-01", endOn: "2026-12-31", renewalNoticeDays: 45 });
    const [a, b] = await Promise.all([rec.generateRetainerInvoices(maker, "2026-11-25"), rec.generateRetainerInvoices(checker, "2026-11-25")]);
    expect(a.created + b.created).toBe(4); // Aug, Sep, Oct, Nov
    expect((await rec.generateRetainerInvoices(maker, "2026-11-25")).created).toBe(0);
    const list = (await rec.listInvoices(maker, { asOf: "2026-11-25" })).filter((i) => i.retainerId === id);
    expect(list.map((i) => i.issuedOn).sort()).toEqual(["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"]);
    expect(new Set(list.map((i) => i.number)).size).toBe(4);
    const [r] = (await rec.listRetainers(maker, "2026-11-25")).filter((x) => x.id === id);
    expect(r.renewalDue).toBe(true);
    expect(r.monthlyUsd).toBe(450_000);
    expect(r.nextInvoiceOn).toBe("2026-12-01");
    // Paused retainers create nothing.
    await rec.setRetainerStatus(maker, id, "paused");
    expect((await rec.generateRetainerInvoices(maker, "2026-12-02")).created).toBe(0);
    await rec.setRetainerStatus(maker, id, "active");
  });
});

describe("receivables and aging (FINX-03)", () => {
  it("part-pays, refuses overpaying, ages by days late and writes off with undo", async () => {
    const inv = await rec.createInvoice(maker, { clientId: ids.client, projectId: ids.project, kind: "milestone", title: "Milestone 2", currency: "USD", amount: "12,000.00", issuedOn: "2026-09-01", dueOn: "2026-09-16" });
    await rec.recordInvoicePayment(maker, { invoiceId: inv.id, accountId: ids.wise, amount: "6,000.00", receivedOn: "2026-09-24" });
    expect(await failure(rec.recordInvoicePayment(maker, { invoiceId: inv.id, accountId: ids.wise, amount: "6,000.01", receivedOn: "2026-09-25" }))).toMatch(/check/);
    expect(await failure(rec.recordInvoicePayment(maker, { invoiceId: inv.id, accountId: ids.pkr, amount: "1", receivedOn: "2026-09-25" }))).toMatch(/check/);
    let { invoice } = await rec.getInvoice(maker, inv.id, "2026-11-25");
    expect(invoice).toMatchObject({ paid: 600_000, balance: 600_000, state: "overdue", bucket: "61-90", daysLate: 70 });
    await rec.writeOffInvoice(checker, { invoiceId: inv.id, reason: "Agreed discount" });
    ({ invoice } = await rec.getInvoice(maker, inv.id, "2026-11-25"));
    expect(invoice).toMatchObject({ balance: 0, status: "written_off", bucket: null });
    await rec.reopenInvoice(maker, inv.id);
    ({ invoice } = await rec.getInvoice(maker, inv.id, "2026-11-25"));
    expect(invoice.balance).toBe(600_000);
    await rec.recordInvoicePayment(maker, { invoiceId: inv.id, accountId: ids.wise, amount: "6000", receivedOn: "2026-11-20" });
    ({ invoice } = await rec.getInvoice(maker, inv.id, "2026-11-25"));
    expect(invoice.state).toBe("paid");
  });

  it("deleting a payment reopens the invoice; undo pays it again", async () => {
    const inv = await rec.createInvoice(maker, { clientId: ids.client, kind: "one_off", title: "Workshop", currency: "USD", amount: "500", issuedOn: "2026-11-01" });
    const pay = await rec.recordInvoicePayment(maker, { invoiceId: inv.id, accountId: ids.usd, amount: "500", receivedOn: "2026-11-05" });
    expect((await rec.getInvoice(maker, inv.id)).invoice.status).toBe("paid");
    await ledger.deleteTransaction(maker, pay.id);
    expect((await rec.getInvoice(maker, inv.id)).invoice.status).toBe("open");
    await ledger.restoreTransaction(maker, pay.id);
    expect((await rec.getInvoice(maker, inv.id)).invoice.status).toBe("paid");
  });
});

describe("bills (FINX-05)", () => {
  it("pays a bill from an account in its currency and marks it paid", async () => {
    const b = await rec.saveBill(maker, { payee: "AWS", description: "Hosting October", categoryId: ids.costCat, currency: "USD", amount: "486.20", billDate: "2026-11-01", dueOn: "2026-11-08" });
    expect(await failure(rec.payBill(maker, { billId: b.id, accountId: ids.pkr, paidOn: "2026-11-03" }))).toMatch(/check/);
    await rec.payBill(maker, { billId: b.id, accountId: ids.usd, paidOn: "2026-11-03" });
    const [row] = (await rec.listBills(maker, "2026-11-10")).filter((x) => x.id === b.id);
    expect(row).toMatchObject({ status: "paid", paid: 48_620, overdue: false });
  });
});

describe("bank statements and reconciliation (FINX-08)", () => {
  it("imports, matches by amount and date, skips duplicates, and reconciles only when the balance agrees", async () => {
    const one = await ledger.recordTransaction(maker, { accountId: ids.wise, kind: "expense", amount: "45.00", occurredOn: "2026-11-08", description: "Figma Professional" });
    await ledger.recordTransaction(maker, { accountId: ids.wise, kind: "income", amount: "100.00", occurredOn: "2026-11-09", description: "Refund from vendor", categoryId: ids.incomeCat });
    const csv = ["Date,Description,Amount,Reference", '11/10/2026,"FIGMA *PRO",-45.00,R1', '11/09/2026,"REFUND VENDOR",100.00,R2', '11/12/2026,"WISE FEE",-1.20,R3', '11/13/2026,"=HYPERLINK(""x"")",-0.50,R4'].join("\n");
    const first = await st.importStatement(maker, { accountId: ids.wise, filename: "wise.csv", csv, dayFirst: false });
    expect(first).toMatchObject({ imported: 4, matched: 2, unmatched: 2, duplicates: 0 });
    const again = await st.importStatement(maker, { accountId: ids.wise, filename: "wise.csv", csv, dayFirst: false });
    expect(again).toMatchObject({ imported: 0, duplicates: 4 });
    const view = await st.getReconciliation(maker, ids.wise);
    expect(view.lines.find((l) => l.amount === -4_500)?.transactionId).toBe(one.id);
    // Unmatched lines block reconciliation; then a wrong balance is refused with the difference.
    expect(await failure(st.reconcileAccount(maker, { accountId: ids.wise, through: "2026-11-30", statementBalance: "0" }))).toMatch(/unmatched/);
    const fee = view.lines.find((l) => l.description === "WISE FEE")!;
    await st.createFromLine(maker, { lineId: fee.id, categoryId: ids.costCat });
    const odd = view.lines.find((l) => l.amount === -50)!;
    await st.setLineStatus(maker, odd.id, "ignored");
    const [acct] = (await ledger.listAccounts(maker, { asOf: "2026-11-30" })).filter((a) => a.id === ids.wise);
    expect(await failure(st.reconcileAccount(maker, { accountId: ids.wise, through: "2026-11-30", statementBalance: "1.00" }))).toMatch(/difference/);
    await st.reconcileAccount(maker, { accountId: ids.wise, through: "2026-11-30", statementBalance: (acct.balance / 100).toFixed(2) });
    const after = await st.getReconciliation(maker, ids.wise);
    expect(after.account.reconciledThrough).toBe("2026-11-30");
    expect(after.counts.unmatched).toBe(0);
  });

  it("rejects a file without the columns it needs", async () => {
    expect(await failure(st.importStatement(maker, { accountId: ids.usd, filename: "x.csv", csv: "When,What\n2026-11-01,x" }))).toMatch(/header needs/);
  });
});

describe("reports tie out (FINX-09/10)", () => {
  it("profit and loss, cash flow and the transaction list agree to the cent, transfers excluded", async () => {
    const r = await reports.getFinanceReports(maker, { months: 12, endMonth: "2026-11", asOf: "2026-11-30" });
    const income = r.income.reduce((s, l) => s + l.usd, 0);
    const cost = r.expense.reduce((s, l) => s + l.usd, 0);
    expect(income).toBe(r.totals.inUsd);
    expect(cost).toBe(r.totals.outUsd);
    expect(income - cost).toBe(r.totals.netUsd);
    expect(r.flows.reduce((s, f) => s + f.netUsd, 0)).toBe(r.totals.netUsd);
    const list = await ledger.listTransactions(maker, { from: r.from, to: r.to, limit: 1000 });
    expect(list.inUsd).toBe(r.totals.inUsd);
    expect(list.outUsd).toBe(r.totals.outUsd);
    for (const l of [...r.income, ...r.expense]) expect(l.byMonth.reduce((s, v) => s + v, 0)).toBe(l.usd);
    expect(r.byClient.find((c) => c.id === ids.client)?.revenueUsd).toBe(1_250_000); // 6,000 + 6,000 + 500
    const hosting = r.budget.lines.find((b) => b.id === ids.costCat);
    expect(hosting?.budgetUsd).toBe(50_000);
  });

  it("the overview adds account balances into cash and lists overdue work", async () => {
    const o = await reports.getFinanceOverview(maker, "2026-11-25");
    expect(o.cashUsd).toBe(o.accounts.reduce((s, a) => s + (a.balanceUsd ?? 0), 0));
    expect(o.retainers.mrrUsd).toBe(450_000);
    expect(o.alerts.some((a) => a.id === "renew-" + o.retainers.renewing[0]?.id)).toBe(true);
  });
});

describe("exports", () => {
  it("neutralises spreadsheet formulas in CSV and writes a real XLSX", async () => {
    await ledger.recordTransaction(maker, { accountId: ids.usd, kind: "expense", amount: "1.00", occurredOn: "2026-11-15", description: "=cmd|' /C calc'!A0", counterparty: "@SUM(A1)" });
    const csv = (await reports.buildLedgerExport(maker, { dataset: "transactions", format: "csv", from: "2026-11-01", to: "2026-11-30" })).body.toString("utf8");
    expect(csv).toContain("'=cmd");
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).not.toMatch(/(^|,)=cmd/m);
    for (const dataset of ["cashflow", "pnl", "invoices", "clients"] as const) {
      const x = await reports.buildLedgerExport(maker, { dataset, format: "xlsx", from: "2026-01-01", to: "2026-11-30" });
      expect(x.body.subarray(0, 2).toString("latin1")).toBe("PK");
    }
  });
});

describe("one set of books, whoever looks (books timezone)", () => {
  it("two Super Admins in different time zones get identical overview totals", async () => {
    const florida = await actorFor((await makeEmployee({ role: "super_admin", timezone: "America/New_York" })).id);
    const lahore = await actorFor((await makeEmployee({ role: "super_admin", timezone: "Asia/Karachi" })).id);
    const [a, b] = await Promise.all([reports.getFinanceOverview(florida), reports.getFinanceOverview(lahore)]);
    expect(a.cashUsd).toBe(b.cashUsd);
    expect(a.thisMonth).toEqual(b.thisMonth);
    expect(a.runway).toEqual(b.runway);
    expect(a.receivables.overdueCount).toBe(b.receivables.overdueCount);
    expect(a.receivables.aging).toEqual(b.receivables.aging);
  });
});

describe("a bank line that pays an invoice or a bill is recorded as that payment (FINX-08)", () => {
  it("offers the open invoice and unpaid bill with the same amount, and records each in one step", async () => {
    const { db } = await import("@/platform/db/client");
    const { clients } = await import("@/modules/clients/schema");
    const [harbor] = await db.insert(clients).values({ name: `Harbor Point Marine ${Date.now()}` }).returning();
    const inv = await rec.createInvoice(maker, { clientId: harbor.id, kind: "one_off", title: "Dock portal", currency: "USD", amount: "1,234.00", issuedOn: "2026-11-02", dueOn: "2026-11-17" });
    const bill = await rec.saveBill(maker, { payee: "Acme Hosting", description: "Servers November", categoryId: ids.costCat, currency: "USD", amount: "321.00", billDate: "2026-11-01", dueOn: "2026-11-20" });
    const csv = ["Date,Description,Amount,Reference", '11/21/2026,"CHECK DEPOSIT HARBOR POINT MARINE",1234.00,D1', '11/22/2026,"ACH ACME HOSTING",-321.00,D2'].join("\n");
    await st.importStatement(maker, { accountId: ids.usd, filename: "wells-nov.csv", csv, dayFirst: false });
    const view = await st.getReconciliation(maker, ids.usd);
    const deposit = view.lines.find((l) => l.reference === "D1")!;
    const withdrawal = view.lines.find((l) => l.reference === "D2")!;
    expect(view.payments[deposit.id]?.[0]).toMatchObject({ kind: "invoice", id: inv.id });
    expect(view.payments[withdrawal.id]?.[0]).toMatchObject({ kind: "bill", id: bill.id, label: "Acme Hosting" });
    // A deposit cannot pay a bill.
    expect(await failure(st.recordLineAsPayment(maker, { lineId: deposit.id, kind: "bill", documentId: bill.id }))).toMatch(/going out/);

    const paid = await st.recordLineAsPayment(maker, { lineId: deposit.id, kind: "invoice", documentId: inv.id });
    expect((await rec.getInvoice(maker, inv.id)).invoice).toMatchObject({ status: "paid", lastPaidOn: "2026-11-21" });
    await st.recordLineAsPayment(maker, { lineId: withdrawal.id, kind: "bill", documentId: bill.id });
    const [b] = (await rec.listBills(maker, "2026-11-25")).filter((x) => x.id === bill.id);
    expect(b.status).toBe("paid");
    const after = await st.getReconciliation(maker, ids.usd);
    expect(after.lines.find((l) => l.id === deposit.id)).toMatchObject({ status: "matched", transactionId: paid.id });
    expect(after.payments[deposit.id]).toBeUndefined();
    // Done once: the line is not open to record again.
    expect(await failure(st.recordLineAsPayment(maker, { lineId: deposit.id, kind: "invoice", documentId: inv.id }))).toMatch(/already dealt with/);
  });

  it("warns on the invoice when its payment is already in the cash book as other income from the bank", async () => {
    const { db } = await import("@/platform/db/client");
    const { clients } = await import("@/modules/clients/schema");
    const [c] = await db.insert(clients).values({ name: `Bayside ${Date.now()}` }).returning();
    const inv = await rec.createInvoice(maker, { clientId: c.id, kind: "one_off", title: "Audit", currency: "USD", amount: "777.00", issuedOn: "2026-11-03", dueOn: "2026-11-18" });
    expect((await rec.getInvoice(maker, inv.id)).invoice.bankDuplicate).toBeNull();
    const csv = ["Date,Description,Amount,Reference", '11/19/2026,"DEPOSIT BAYSIDE",777.00,D3'].join("\n");
    await st.importStatement(maker, { accountId: ids.usd, filename: "wells-nov-2.csv", csv, dayFirst: false });
    const line = (await st.getReconciliation(maker, ids.usd)).lines.find((l) => l.reference === "D3")!;
    await st.createFromLine(maker, { lineId: line.id, categoryId: ids.incomeCat });
    expect((await rec.getInvoice(maker, inv.id)).invoice.bankDuplicate).toMatchObject({ postedOn: "2026-11-19", description: "DEPOSIT BAYSIDE", accountName: "Wells" });
  });
});

import { and, eq, sql } from "drizzle-orm";
import type { SeedContext, SeedModule } from "@/platform/seed-types";
import { loadActorForEmployee } from "@/platform/authz/load-actor";
import { convert, fromMajor, toMajorString } from "@/platform/money";
import { clients, projects } from "@/modules/clients/schema";
import { finAccounts, finInvoices, finRetainers } from "./ledger-schema";
import { ensureCategory, ensureSystemCategories } from "./ledger-core";
import { addDays } from "./ledger-math";

/**
 * Example Co's cash book (FINX-02..10), visible to Morgan and Ravi M only (the two Super Admins).
 * Accounts in the US and Pakistan, two client retainers with monthly invoices (paid, one overdue),
 * project and milestone invoices (paid, part-paid, overdue, written off), bills, office transfers
 * USD→PKR with fees, and a Wise statement imported, matched and reconciled. Expenses and payroll
 * remittances/disbursements are posted from their own modules by the sync. Idempotent: skipped
 * once any account exists.
 */
/** Expense side of the cash book's chart of accounts (configuration; also `pnpm db:setup:production`). */
export const CHART_EXPENSE_CATEGORIES = ["Software & SaaS", "Office rent & utilities", "Equipment", "Internet & telecom", "Travel", "Contractors", "Bank & transfer fees", "Team & welfare", "Professional services", "Hosting & infrastructure"];

/** The demo bank accounts (production setup refuses a database that holds them). */
export const DEMO_ACCOUNT_NAMES = ["First Example Bank Business Checking", "Riverstone Bank Current, Lahore", "Petty cash, Lahore office"] as const;

export async function seedLedgerData(ctx: SeedContext) {
  const [{ n }] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(finAccounts);
  if (n > 0) return;
  const ravi = (await loadActorForEmployee(ctx.employeeIdByCode.get("EMP-002")!, { userId: null, sessionId: null }))!;
  const ledger = await import("./ledger");
  const rec = await import("./receivables");
  const st = await import("./statements");
  await ensureSystemCategories(ctx.db);

  // ---- chart of accounts + monthly budgets (USD)
  const budgets: [string, string][] = [
    ["Software & SaaS", "1500"],
    ["Office rent & utilities", "1000"],
    ["Equipment", "1200"],
    ["Team & welfare", "250"],
    ["Travel", "400"],
    ["Contractors", "900"],
  ];
  for (const name of CHART_EXPENSE_CATEGORIES) {
    await ensureCategory(ctx.db, "expense", name);
  }
  const cats = await ledger.listFinCategories(ravi);
  for (const [name, amount] of budgets) {
    const c = cats.find((x) => x.kind === "expense" && x.name === name)!;
    await ledger.saveFinCategory(ravi, { id: c.id, name: c.name, kind: "expense", description: c.description, monthlyBudget: amount });
  }
  const catId = (kind: "income" | "expense", name: string) => cats.find((c) => c.kind === kind && c.name === name)?.id ?? null;

  // ---- accounts (last four digits only)
  const wells = await ledger.saveAccount(ravi, { name: DEMO_ACCOUNT_NAMES[0], kind: "bank", currency: "USD", institution: "First Example Bank", country: "United States", last4: "4821", openingBalance: "68000.00", openingDate: "2026-01-01", notes: "Main USD account. The owner's monthly payroll remittance leaves from here." });
  const wise = await ledger.saveAccount(ravi, { name: "Wise USD", kind: "wallet", currency: "USD", institution: "Wise", country: "United States", last4: "0937", openingBalance: "4200.00", openingDate: "2026-01-01", notes: "Client retainer payments land here and are swept to First Example Bank." });
  const riverstone = await ledger.saveAccount(ravi, { name: DEMO_ACCOUNT_NAMES[1], kind: "bank", currency: "PKR", institution: "Riverstone Bank", country: "Pakistan", last4: "7710", openingBalance: "2400000.00", openingDate: "2026-01-01", notes: "Receives the payroll remittance; salaries and office costs are paid from here." });
  const petty = await ledger.saveAccount(ravi, { name: DEMO_ACCOUNT_NAMES[2], kind: "cash", currency: "PKR", institution: null, country: "Pakistan", last4: null, openingBalance: "50000.00", openingDate: "2026-01-01", notes: "Kept by the office administrator." });
  await ledger.setPayrollAccounts(ravi, { usdAccountId: wells.id, pkrAccountId: riverstone.id });

  // Expenses and payroll movements post from their own modules.
  await ledger.syncLedgerSources(ctx.db, { force: true });

  // ---- clients and projects
  const clientRows = await ctx.db.select().from(clients);
  const projectRows = await ctx.db.select().from(projects);
  const client = (name: string) => clientRows.find((c) => c.name === name)?.id;
  const project = (code: string) => projectRows.find((p) => p.code === code)?.id ?? null;
  const hvi = client("Harborview Insurance Group");
  const ckm = client("Coral Key Marine");
  if (!hvi || !ckm) {
    ctx.log("finance: clients not seeded; cash book has accounts only");
    return;
  }

  // ---- retainers (FINX-04)
  const r1 = await rec.saveRetainer(ravi, { clientId: hvi, projectId: project("HVI-LEADS"), title: "Lead distribution support and improvements", amount: "8500.00", currency: "USD", cadence: "monthly", startOn: "2026-01-01", endOn: "2026-12-31", paymentTermsDays: 15, renewalNoticeDays: 45, notes: "Twelve-month term. Renewal conversation with Dana Whitfield in December." });
  const r2 = await rec.saveRetainer(ravi, { clientId: ckm, projectId: project("CKM-CREW"), title: "Crew and fleet platform care", amount: "4500.00", currency: "USD", cadence: "monthly", startOn: "2026-02-01", endOn: null, paymentTermsDays: 15, renewalNoticeDays: 30 });
  await rec.generateRetainerInvoices(ravi, "2026-11-25");
  const retInvoices = await ctx.db.select().from(finInvoices).where(sql`${finInvoices.retainerId} is not null`);
  for (const inv of retInvoices) {
    if (inv.retainerId === r1.id && inv.periodStart! < "2026-11-01") {
      await rec.recordInvoicePayment(ravi, { invoiceId: inv.id, accountId: wise.id, amount: "8500.00", receivedOn: addDays(inv.issuedOn, 9) });
      // Swept to First Example Bank two days later (FINX-06), Wise charges a small fee.
      await ledger.recordTransfer(ravi, { fromAccountId: wise.id, toAccountId: wells.id, sent: "8000.00", fee: "4.50", sentOn: addDays(inv.issuedOn, 11), description: "Sweep Wise to First Example Bank" });
    }
    if (inv.retainerId === r2.id && inv.periodStart! < "2026-10-01") {
      await rec.recordInvoicePayment(ravi, { invoiceId: inv.id, accountId: wells.id, amount: "4500.00", receivedOn: addDays(inv.issuedOn, 12) });
    }
  }

  // ---- project and milestone invoices (FINX-03)
  const lkv = client("Lakeside Venues");
  const hpm = client("Harbor Point Marine");
  const sh = client("Saffron House Restaurants");
  const bw = client("Bluewater Yacht Services");
  const bl = client("Meadowbrook Distribution");
  if (lkv) {
    const i = await rec.createInvoice(ravi, { clientId: lkv, projectId: project("LKV-SYNC"), kind: "one_off", title: "Booking to accounting sync: build and launch", currency: "USD", amount: "14500.00", issuedOn: "2026-03-10", dueOn: "2026-03-25" });
    await rec.recordInvoicePayment(ravi, { invoiceId: i.id, accountId: wells.id, amount: "14500.00", receivedOn: "2026-03-22" });
  }
  if (hpm) {
    const m1 = await rec.createInvoice(ravi, { clientId: hpm, projectId: project("HPM-PORTAL"), kind: "milestone", title: "Service portal milestone 1: discovery and design", currency: "USD", amount: "9000.00", issuedOn: "2026-06-05", dueOn: "2026-06-20" });
    await rec.recordInvoicePayment(ravi, { invoiceId: m1.id, accountId: wells.id, amount: "9000.00", receivedOn: "2026-06-18" });
    const m2 = await rec.createInvoice(ravi, { clientId: hpm, projectId: project("HPM-PORTAL"), kind: "milestone", title: "Service portal milestone 2: build", currency: "USD", amount: "12000.00", issuedOn: "2026-09-01", dueOn: "2026-09-16" });
    await rec.recordInvoicePayment(ravi, { invoiceId: m2.id, accountId: wells.id, amount: "6000.00", receivedOn: "2026-09-24", notes: "Half now, half after the October demo, as agreed by email." });
  }
  if (sh) {
    await rec.createInvoice(ravi, { clientId: sh, projectId: project("SH-TABL"), kind: "milestone", title: "Restaurant System: requirements brief and agreed specification", currency: "PKR", amount: "1350000.00", issuedOn: "2026-10-20", dueOn: "2026-11-04" });
  }
  if (bw) {
    await rec.createInvoice(ravi, { clientId: bw, projectId: project("BWY-01"), kind: "one_off", title: "Operations platform discovery workshop", currency: "USD", amount: "6000.00", issuedOn: "2026-11-10", dueOn: "2026-11-25" });
  }
  if (bl) {
    const w = await rec.createInvoice(ravi, { clientId: bl, projectId: null, kind: "one_off", title: "Warehouse data audit", currency: "USD", amount: "2750.00", issuedOn: "2026-05-12", dueOn: "2026-05-27" });
    await rec.writeOffInvoice(ravi, { invoiceId: w.id, reason: "Meadowbrook closed its US office in July; agreed not to pursue." });
  }

  // ---- other money in
  const other = catId("income", "Other income");
  for (const [m, amt] of [["2026-09-30", "3850.00"], ["2026-10-31", "4120.00"]] as const) {
    await ledger.recordTransaction(ravi, { accountId: riverstone.id, kind: "income", amount: amt, occurredOn: m, description: "Profit on balance (Riverstone)", counterparty: "Riverstone Bank", categoryId: other });
  }
  await ledger.recordTransaction(ravi, { accountId: petty.id, kind: "expense", amount: "6400.00", occurredOn: "2026-11-14", description: "Office tea, milk and water bottles", counterparty: "Al-Fatah Store", categoryId: catId("expense", "Team & welfare") });

  // ---- USD→PKR office running money (FINX-06): fee + effective rate
  const { defaultFxRate } = await import("./service");
  for (const d of ["2026-07-03", "2026-08-03", "2026-09-03", "2026-10-03", "2026-11-03"]) {
    const ref = (await defaultFxRate(ctx.db, d)) ?? "280";
    const bankRate = (Number(ref) - 1.4).toFixed(2);
    const received = convert(fromMajor("1200.00", "USD"), bankRate, "PKR");
    await ledger.recordTransfer(ravi, { fromAccountId: wells.id, toAccountId: riverstone.id, sent: "1200.00", fee: "25.00", received: toMajorString(received), sentOn: d, receivedOn: addDays(d, 1), description: "Office running money to Lahore", notes: `Bank rate ${bankRate} PKR per USD before fees.` });
  }
  await ledger.recordTransfer(ravi, { fromAccountId: riverstone.id, toAccountId: petty.id, sent: "40000.00", sentOn: "2026-11-04", description: "Petty cash top-up" });

  // ---- bills (FINX-05)
  const contractors = catId("expense", "Contractors")!;
  const prof = catId("expense", "Professional services")!;
  const hosting = catId("expense", "Hosting & infrastructure")!;
  await rec.saveBill(ravi, { payee: "Hassan Raza (contractor)", description: "QA automation sprint, November", categoryId: contractors, currency: "PKR", amount: "180000.00", billDate: "2026-11-15", dueOn: "2026-11-30", projectId: project("HVI-LEADS"), clientId: hvi });
  await rec.saveBill(ravi, { payee: "Cloudflare", description: "Annual domains and DNS renewal", categoryId: hosting, currency: "USD", amount: "312.00", billDate: "2026-11-20", dueOn: "2026-12-05" });
  await rec.saveBill(ravi, { payee: "Riaz Ahmad & Co.", description: "Q3 tax filing and withholding statements", categoryId: prof, currency: "PKR", amount: "95000.00", billDate: "2026-10-25", dueOn: "2026-11-10", notes: "Includes 16% Punjab sales tax on services." });
  const aws = await rec.saveBill(ravi, { payee: "Amazon Web Services", description: "AWS hosting, October", categoryId: hosting, currency: "USD", amount: "486.20", billDate: "2026-11-01", dueOn: "2026-11-08", projectId: project("CKM-CREW"), clientId: ckm });
  await rec.payBill(ravi, { billId: aws.id, accountId: wells.id, paidOn: "2026-11-03" });

  // ---- a Wise statement imported, matched and reconciled (FINX-08)
  const wiseBook = await ledger.listTransactions(ravi, { accountId: wise.id, from: "2026-10-01", to: "2026-11-20" });
  const lines = wiseBook.rows
    .slice()
    .reverse()
    .map((t) => {
      const sign = t.direction === "in" ? "" : "-";
      const [y, m, d] = t.occurredOn.split("-");
      return `${m}/${d}/${y},"${t.direction === "in" ? "Received from Harborview Insurance Group" : t.description.startsWith("Transfer fee") ? "Wise fee" : "Sent to First Example Bank ****4821"}",${sign}${(t.amount / 100).toFixed(2)},WISE-${t.id.slice(-6).toUpperCase()}`;
    });
  if (lines.length) {
    await st.importStatement(ravi, { accountId: wise.id, filename: "wise-statement-oct-nov-2026.csv", csv: ["Date,Description,Amount,Reference", ...lines].join("\n"), dayFirst: false });
    const [acct] = (await ledger.listAccounts(ravi, { asOf: "2026-11-20" })).filter((a) => a.id === wise.id);
    await st.reconcileAccount(ravi, { accountId: wise.id, through: "2026-11-20", statementBalance: (acct.balance / 100).toFixed(2) });
  }
  // A First Example Bank statement for November with two lines nobody recorded yet.
  const wellsBook = await ledger.listTransactions(ravi, { accountId: wells.id, from: "2026-11-01", to: "2026-11-24" });
  const wl = wellsBook.rows
    .slice()
    .reverse()
    .map((t) => `${t.occurredOn},"${t.description.toUpperCase().slice(0, 40)}",${t.direction === "in" ? "" : "-"}${(t.amount / 100).toFixed(2)},`);
  wl.push(`2026-11-21,"MONTHLY SERVICE FEE",-15.00,`, `2026-11-24,"INTEREST PAYMENT",2.31,`);
  await st.importStatement(ravi, { accountId: wells.id, filename: "wells-fargo-november-2026.csv", csv: ["Date,Description,Amount,Reference", ...wl].join("\n"), dayFirst: false });

  const [{ inv }] = await ctx.db.select({ inv: sql<number>`count(*)::int` }).from(finInvoices);
  const [{ ret }] = await ctx.db.select({ ret: sql<number>`count(*)::int` }).from(finRetainers).where(and(eq(finRetainers.status, "active")));
  ctx.log(`finance: cash book with 4 accounts, ${ret} retainers, ${inv} invoices, bills, transfers and a reconciled Wise statement`);
}

export const ledgerSeed: SeedModule = { name: "finance-ledger", run: seedLedgerData };

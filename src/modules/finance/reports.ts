import "server-only";
import { and, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { booksToday } from "./books-zone";
import { clients, projects } from "@/modules/clients/schema";
import { expenses } from "./schema";
import { finAccounts, finCategories, finInvoices, finTransactions } from "./ledger-schema";
import { requireFinanceView } from "./ledger-core";
import { listAccounts, syncLedgerSources, unpostedExpenseCount, type AccountRow } from "./ledger";
import { listBills, listInvoices, listRetainers, upcomingRecurringCosts, type BillRow, type InvoiceRow, type RetainerRow, type UpcomingCost } from "./receivables";
import { AGING_BUCKETS, addDays, daysBetween, monthRange, runwayMonths, type AgingBucket } from "./ledger-math";
import { day, num, text, toCsv, type ExportCell } from "./fx";
import { toXlsx } from "./service";
import { loadRegion } from "@/modules/settings/region";
import { payoutCurrencyOf } from "@/platform/region";


export interface MonthFlow {
  month: string;
  inUsd: number;
  outUsd: number;
  netUsd: number;
  payrollUsd: number;
  invoicedUsd: number;
}

async function monthlyFlows(from: string, to: string, months: string[]): Promise<MonthFlow[]> {
  const rows = await db
    .select({
      month: sql<string>`to_char(${finTransactions.occurredOn}, 'YYYY-MM')`,
      inUsd: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'in' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
      outUsd: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'out' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
      payrollUsd: sql<string>`coalesce(sum(case when ${finTransactions.source} in ('payroll_disbursement', 'payroll_remittance_fee') then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
    })
    .from(finTransactions)
    .where(and(isNull(finTransactions.deletedAt), ne(finTransactions.kind, "transfer"), gte(finTransactions.occurredOn, from), lte(finTransactions.occurredOn, to)))
    .groupBy(sql`1`);
  // Invoiced (accrual view): what was billed each month, at the issue-date rate when known.
  const inv = await db
    .select({ month: sql<string>`to_char(${finInvoices.issuedOn}, 'YYYY-MM')`, currency: finInvoices.currency, amount: sql<string>`sum(${finInvoices.amountMinor})::text` })
    .from(finInvoices)
    .where(and(ne(finInvoices.status, "void"), ne(finInvoices.status, "draft"), gte(finInvoices.issuedOn, from), lte(finInvoices.issuedOn, to)))
    .groupBy(sql`1`, finInvoices.currency);
  const by = new Map(rows.map((r) => [r.month, r]));
  const invBy = new Map<string, number>();
  const base = (await loadRegion()).baseCurrency;
  for (const i of inv) if (i.currency === base) invBy.set(i.month, (invBy.get(i.month) ?? 0) + Number(i.amount));
  return months.map((m) => {
    const r = by.get(m);
    const inUsd = Number(r?.inUsd ?? 0);
    const outUsd = Number(r?.outUsd ?? 0);
    return { month: m, inUsd, outUsd, netUsd: inUsd - outUsd, payrollUsd: Number(r?.payrollUsd ?? 0), invoicedUsd: invBy.get(m) ?? 0 };
  });
}

// ============================================================ dashboard (FINX-10)

export interface FinanceAlert {
  id: string;
  tone: "bad" | "wait" | "info";
  text: string;
  href: string;
  action: string;
}

export interface FinanceOverview {
  asOf: string;
  accounts: AccountRow[];
  cashUsd: number;
  cashUnknown: number;
  thisMonth: { inUsd: number; outUsd: number; lastMonthOutUsd: number; lastMonthInUsd: number };
  receivables: { openUsd: number; overdueUsd: number; overdueCount: number; dueSoonUsd: number; aging: Record<AgingBucket, number>; top: InvoiceRow[] };
  bills: { upcoming: BillRow[]; overdue: BillRow[]; recurring: UpcomingCost[] };
  retainers: { mrrUsd: number; active: number; renewing: RetainerRow[] };
  runway: { months: number | null; burnUsd: number };
  flows: MonthFlow[];
  alerts: FinanceAlert[];
}

export async function getFinanceOverview(actor: Actor, asOfIn?: string): Promise<FinanceOverview> {
  const base = (await loadRegion()).baseCurrency;
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceView(actor);
  await syncLedgerSources(db);
  const endMonth = asOf.slice(0, 7);
  const months = monthRange(endMonth, 7);
  const [accounts, invoices, bills, recurring, retainers, flows, unposted, pending] = await Promise.all([
    listAccounts(actor, { asOf }),
    listInvoices(actor, { asOf }),
    listBills(actor, asOf),
    upcomingRecurringCosts(actor, asOf, 30),
    listRetainers(actor, asOf),
    monthlyFlows(`${months[0]}-01`, asOf, months),
    unpostedExpenseCount(),
    db.select({ n: sql<number>`count(*)::int` }).from(expenses).where(eq(expenses.status, "pending_approval")),
  ]);
  const cashUsd = accounts.reduce((a, x) => a + (x.balanceUsd ?? 0), 0);
  const cashUnknown = accounts.filter((x) => x.balanceUsd === null).length;
  const open = invoices.filter((i) => i.balance > 0);
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucket, number>;
  for (const i of open) if (i.bucket) aging[i.bucket] += i.balanceUsd ?? 0;
  const overdue = open.filter((i) => i.state === "overdue");
  const soon = addDays(asOf, 14);
  const openBills = bills.filter((b) => b.status === "open");
  // Burn: the three complete months before this one.
  const complete = flows.slice(-4, -1);
  const burn = complete.length ? Math.round(complete.reduce((a, m) => a + (m.outUsd - m.inUsd), 0) / complete.length) : 0;
  const cur = flows[flows.length - 1];
  const prev = flows[flows.length - 2];
  const active = retainers.filter((r) => r.status === "active");
  const renewing = retainers.filter((r) => r.renewalDue);

  const alerts: FinanceAlert[] = [];
  if (overdue.length) {
    const worst = [...overdue].sort((a, b) => b.daysLate - a.daysLate)[0];
    alerts.push({ id: "overdue", tone: "bad", text: `${overdue.length} ${overdue.length === 1 ? "invoice is" : "invoices are"} overdue. The oldest is ${worst.number} from ${worst.clientName}, ${worst.daysLate} days late.`, href: "/finance/invoices?state=overdue", action: "See overdue invoices" });
  }
  const lateBills = openBills.filter((b) => b.overdue);
  if (lateBills.length) alerts.push({ id: "bills", tone: "bad", text: `${lateBills.length} ${lateBills.length === 1 ? "bill is" : "bills are"} past the due date.`, href: "/finance/bills", action: "Pay bills" });
  for (const r of renewing) alerts.push({ id: `renew-${r.id}`, tone: "wait", text: `${r.clientName}'s retainer ${r.renewsInDays !== null && r.renewsInDays < 0 ? "has ended" : `ends in ${r.renewsInDays} days`}. Renew it or plan for ${fmtUsd(r.monthlyUsd ?? 0, base)} less a month.`, href: "/finance/retainers", action: "Open retainers" });
  const unmatched = accounts.reduce((a, x) => a + x.unmatchedLines, 0);
  if (unmatched) alerts.push({ id: "unmatched", tone: "wait", text: `${unmatched} bank statement ${unmatched === 1 ? "line is" : "lines are"} not matched to the cash book.`, href: `/finance/accounts/${accounts.find((x) => x.unmatchedLines)?.id}`, action: "Match lines" });
  if (pending[0].n) alerts.push({ id: "approvals", tone: "wait", text: `${pending[0].n} ${pending[0].n === 1 ? "expense is" : "expenses are"} waiting for a second Super Admin to approve.`, href: "/finance/expenses", action: "Open expenses" });
  if (unposted) alerts.push({ id: "unposted", tone: "info", text: `${unposted} ${unposted === 1 ? "expense has" : "expenses have"} no account in their currency, so ${unposted === 1 ? "it is" : "they are"} not in the cash book yet.`, href: "/finance/accounts", action: "Add an account" });
  const stale = accounts.filter((a) => a.kind !== "cash" && (!a.reconciledThrough || daysBetween(a.reconciledThrough, asOf) > 45));
  if (stale.length) alerts.push({ id: "reconcile", tone: "info", text: `${stale.length} ${stale.length === 1 ? "account has" : "accounts have"} not been checked against the bank for over 45 days.`, href: `/finance/accounts/${stale[0].id}`, action: "Reconcile" });
  if (cashUnknown) alerts.push({ id: "rate", tone: "info", text: `${cashUnknown} ${cashUnknown === 1 ? "account has" : "accounts have"} no exchange rate yet, so ${cashUnknown === 1 ? "it is" : "they are"} left out of the USD total.`, href: "/finance/accounts", action: "Open accounts" });

  return {
    asOf,
    accounts,
    cashUsd,
    cashUnknown,
    thisMonth: { inUsd: cur?.inUsd ?? 0, outUsd: cur?.outUsd ?? 0, lastMonthInUsd: prev?.inUsd ?? 0, lastMonthOutUsd: prev?.outUsd ?? 0 },
    receivables: {
      openUsd: open.reduce((a, i) => a + (i.balanceUsd ?? 0), 0),
      overdueUsd: overdue.reduce((a, i) => a + (i.balanceUsd ?? 0), 0),
      overdueCount: overdue.length,
      dueSoonUsd: open.filter((i) => i.dueOn >= asOf && i.dueOn <= soon).reduce((a, i) => a + (i.balanceUsd ?? 0), 0),
      aging,
      top: [...open].sort((a, b) => b.daysLate - a.daysLate || a.dueOn.localeCompare(b.dueOn)).slice(0, 5),
    },
    bills: { upcoming: openBills.filter((b) => !b.overdue && b.dueInDays <= 30), overdue: lateBills, recurring },
    retainers: { mrrUsd: active.reduce((a, r) => a + (r.monthlyUsd ?? 0), 0), active: active.length, renewing },
    runway: { months: runwayMonths(cashUsd, complete), burnUsd: burn },
    flows: flows.slice(-6),
    alerts,
  };
}

function fmtUsd(minor: number, currency: string) {
  return `${currency} ${(minor / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

// ============================================================ reports (FINX-09)

export interface CategoryLine {
  id: string | null;
  name: string;
  kind: "income" | "expense";
  usd: number;
  /** Per month in the range, same order as `months`. */
  byMonth: number[];
  budgetUsd: number | null;
}

export interface PartyLine {
  id: string;
  name: string;
  clientName?: string;
  revenueUsd: number;
  retainerUsd: number;
  projectUsd: number;
  costUsd: number;
  marginUsd: number;
}

export interface FinanceReports {
  months: string[];
  from: string;
  to: string;
  flows: MonthFlow[];
  totals: { inUsd: number; outUsd: number; netUsd: number; payrollUsd: number; invoicedUsd: number };
  income: CategoryLine[];
  expense: CategoryLine[];
  byClient: PartyLine[];
  byProject: PartyLine[];
  retainerVsProject: { retainerUsd: number; projectUsd: number; otherUsd: number };
  payroll: { month: string; usd: number; pkr: number }[];
  runway: { months: number | null; burnUsd: number; cashUsd: number };
  budget: { month: string; lines: { id: string; name: string; budgetUsd: number; actualUsd: number; averageUsd: number }[] };
}

export async function getFinanceReports(actor: Actor, opts: { months?: number; endMonth?: string; asOf?: string } = {}): Promise<FinanceReports> {
  requireFinanceView(actor);
  await syncLedgerSources(db);
  const asOf = opts.asOf ?? (await booksToday());
  const count = Math.min(Math.max(opts.months ?? 12, 1), 36);
  const endMonth = opts.endMonth && /^\d{4}-\d{2}$/.test(opts.endMonth) ? opts.endMonth : asOf.slice(0, 7);
  const months = monthRange(endMonth, count);
  const from = `${months[0]}-01`;
  const lastDay = new Date(Date.UTC(Number(endMonth.slice(0, 4)), Number(endMonth.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const to = lastDay < asOf || endMonth !== asOf.slice(0, 7) ? lastDay : asOf;
  const flows = await monthlyFlows(from, to, months);
  const range = and(isNull(finTransactions.deletedAt), ne(finTransactions.kind, "transfer"), gte(finTransactions.occurredOn, from), lte(finTransactions.occurredOn, to));

  const cats = await db
    .select({
      id: finTransactions.categoryId,
      name: finCategories.name,
      catKind: finCategories.kind,
      budget: finCategories.monthlyBudgetUsdMinor,
      direction: finTransactions.direction,
      month: sql<string>`to_char(${finTransactions.occurredOn}, 'YYYY-MM')`,
      usd: sql<string>`sum(${finTransactions.usdAmountMinor})::text`,
    })
    .from(finTransactions)
    .leftJoin(finCategories, eq(finCategories.id, finTransactions.categoryId))
    .where(range)
    .groupBy(finTransactions.categoryId, finCategories.name, finCategories.kind, finCategories.monthlyBudgetUsdMinor, finTransactions.direction, sql`6`);
  const lines = new Map<string, CategoryLine>();
  for (const c of cats) {
    const kind: "income" | "expense" = c.direction === "in" ? "income" : "expense";
    const key = `${kind}:${c.id ?? "none"}`;
    const line = lines.get(key) ?? { id: c.id, name: c.name ?? (kind === "income" ? "Uncategorised money in" : "Uncategorised money out"), kind, usd: 0, byMonth: months.map(() => 0), budgetUsd: kind === "expense" ? (c.budget ?? null) : null };
    const v = Number(c.usd);
    line.usd += v;
    const idx = months.indexOf(c.month);
    if (idx >= 0) line.byMonth[idx] += v;
    lines.set(key, line);
  }
  const all = [...lines.values()].sort((a, b) => b.usd - a.usd);

  // Revenue and cost by client / project (income tagged + costs tagged).
  const party = async (col: typeof finTransactions.clientId | typeof finTransactions.projectId) =>
    db
      .select({
        id: col,
        retainer: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'in' and ${finCategories.name} = 'Retainer revenue' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
        revenue: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'in' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
        cost: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'out' then ${finTransactions.usdAmountMinor} else 0 end), 0)::text`,
      })
      .from(finTransactions)
      .leftJoin(finCategories, eq(finCategories.id, finTransactions.categoryId))
      .where(and(range, sql`${col} is not null`))
      .groupBy(col);
  const [cRows, pRows, clientNames, projectNames] = await Promise.all([
    party(finTransactions.clientId),
    party(finTransactions.projectId),
    db.select({ id: clients.id, name: clients.name }).from(clients),
    db.select({ id: projects.id, name: projects.name, clientName: clients.name }).from(projects).innerJoin(clients, eq(clients.id, projects.clientId)),
  ]);
  const cn = new Map(clientNames.map((c) => [c.id, c.name]));
  const pn = new Map(projectNames.map((p) => [p.id, p]));
  const toParty = (r: (typeof cRows)[number], name: string, clientName?: string): PartyLine => {
    const revenueUsd = Number(r.revenue);
    const retainerUsd = Number(r.retainer);
    const costUsd = Number(r.cost);
    return { id: r.id!, name, clientName, revenueUsd, retainerUsd, projectUsd: revenueUsd - retainerUsd, costUsd, marginUsd: revenueUsd - costUsd };
  };
  const byClient = cRows.map((r) => toParty(r, cn.get(r.id!) ?? "Unknown client")).sort((a, b) => b.revenueUsd - a.revenueUsd);
  const byProject = pRows.map((r) => toParty(r, pn.get(r.id!)?.name ?? "Unknown project", pn.get(r.id!)?.clientName)).sort((a, b) => b.revenueUsd - a.revenueUsd);
  const income = all.filter((l) => l.kind === "income");
  const sumName = (n: string) => income.filter((l) => l.name === n).reduce((a, l) => a + l.usd, 0);
  const retainerUsd = sumName("Retainer revenue");
  const projectUsd = sumName("Project revenue") + sumName("Milestone revenue");
  const otherUsd = income.reduce((a, l) => a + l.usd, 0) - retainerUsd - projectUsd;

  // Payroll trend in both currencies (the reporting currency and the payroll payout currency).
  const payoutCur = payoutCurrencyOf(await loadRegion());
  const pay = await db
    .select({
      month: sql<string>`to_char(${finTransactions.occurredOn}, 'YYYY-MM')`,
      usd: sql<string>`sum(${finTransactions.usdAmountMinor})::text`,
      pkr: sql<string>`sum(case when ${finTransactions.currency} = ${payoutCur} then ${finTransactions.amountMinor} else 0 end)::text`,
    })
    .from(finTransactions)
    .where(and(range, sql`${finTransactions.source} in ('payroll_disbursement', 'payroll_remittance_fee')`))
    .groupBy(sql`1`);
  const payBy = new Map(pay.map((p) => [p.month, p]));

  // Budget vs actual for the last month in the range (and the range average).
  const accounts = await listAccounts(actor, { asOf: to });
  const cashUsd = accounts.reduce((a, x) => a + (x.balanceUsd ?? 0), 0);
  const complete = flows.filter((f) => f.month < asOf.slice(0, 7)).slice(-3);
  const budgetCats = await db.select().from(finCategories).where(and(eq(finCategories.kind, "expense"), sql`${finCategories.monthlyBudgetUsdMinor} is not null`, isNull(finCategories.archivedAt)));
  const lastIdx = months.length - 1;
  const budgetLines = budgetCats.map((c) => {
    const line = all.find((l) => l.kind === "expense" && l.id === c.id);
    return { id: c.id, name: c.name, budgetUsd: c.monthlyBudgetUsdMinor!, actualUsd: line?.byMonth[lastIdx] ?? 0, averageUsd: line ? Math.round(line.usd / months.length) : 0 };
  });

  const totals = flows.reduce((a, f) => ({ inUsd: a.inUsd + f.inUsd, outUsd: a.outUsd + f.outUsd, netUsd: a.netUsd + f.netUsd, payrollUsd: a.payrollUsd + f.payrollUsd, invoicedUsd: a.invoicedUsd + f.invoicedUsd }), { inUsd: 0, outUsd: 0, netUsd: 0, payrollUsd: 0, invoicedUsd: 0 });
  const burnUsd = complete.length ? Math.round(complete.reduce((a, m) => a + (m.outUsd - m.inUsd), 0) / complete.length) : 0;
  return {
    months,
    from,
    to,
    flows,
    totals,
    income,
    expense: all.filter((l) => l.kind === "expense"),
    byClient,
    byProject,
    retainerVsProject: { retainerUsd, projectUsd, otherUsd },
    payroll: months.map((m) => ({ month: m, usd: Number(payBy.get(m)?.usd ?? 0), pkr: Number(payBy.get(m)?.pkr ?? 0) })),
    runway: { months: runwayMonths(cashUsd, complete), burnUsd, cashUsd },
    budget: { month: months[lastIdx], lines: budgetLines.sort((a, b) => b.actualUsd / Math.max(1, b.budgetUsd) - a.actualUsd / Math.max(1, a.budgetUsd)) },
  };
}

// ============================================================ exports (FINX-09)

export const LEDGER_DATASETS = ["transactions", "cashflow", "pnl", "invoices", "clients"] as const;
export type LedgerDataset = (typeof LEDGER_DATASETS)[number];

const usd2 = (minor: number) => Math.round(minor) / 100;

/** CSV / XLSX of the cash book and reports. Text cells are formula-neutralised; no bank numbers. Audited. */
export async function buildLedgerExport(actor: Actor, input: { dataset: LedgerDataset; format: "csv" | "xlsx"; from: string; to: string }) {
  const base = (await loadRegion()).baseCurrency;
  requireFinanceView(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.from) || !/^\d{4}-\d{2}-\d{2}$/.test(input.to) || input.to < input.from) throw new DomainError("Choose a valid date range.");
  await syncLedgerSources(db);
  let header: string[] = [];
  let rows: ExportCell[][] = [];
  let widths: number[] = [];
  if (input.dataset === "transactions") {
    const list = await db
      .select({ t: finTransactions, account: finAccounts.name, category: finCategories.name, client: clients.name, project: projects.name })
      .from(finTransactions)
      .innerJoin(finAccounts, eq(finAccounts.id, finTransactions.accountId))
      .leftJoin(finCategories, eq(finCategories.id, finTransactions.categoryId))
      .leftJoin(clients, eq(clients.id, finTransactions.clientId))
      .leftJoin(projects, eq(projects.id, finTransactions.projectId))
      .where(and(isNull(finTransactions.deletedAt), gte(finTransactions.occurredOn, input.from), lte(finTransactions.occurredOn, input.to)))
      .orderBy(finTransactions.occurredOn);
    header = ["Date", "Account", "In or out", "Type", "Description", "Paid to or from", "Category", "Client", "Project", "Currency", "Amount", `Rate per ${base}`, base];
    widths = [11, 26, 8, 10, 40, 24, 22, 22, 26, 8, 14, 12, 14];
    rows = list.map(({ t, account, category, client, project }) => [
      day(t.occurredOn),
      text(account),
      text(t.direction === "in" ? "In" : "Out"),
      text(t.kind),
      text(t.description),
      text(t.counterparty),
      text(category),
      text(client),
      text(project),
      text(t.currency),
      num((t.direction === "in" ? 1 : -1) * usd2(t.amountMinor)),
      text(t.fxRate.replace(/0+$/, "").replace(/\.$/, "")),
      num((t.direction === "in" ? 1 : -1) * usd2(t.usdAmountMinor)),
    ]);
  } else if (input.dataset === "cashflow" || input.dataset === "pnl") {
    const startMonth = input.from.slice(0, 7);
    const endMonth = input.to.slice(0, 7);
    const span = (Number(endMonth.slice(0, 4)) - Number(startMonth.slice(0, 4))) * 12 + Number(endMonth.slice(5)) - Number(startMonth.slice(5)) + 1;
    const r = await getFinanceReports(actor, { months: Math.min(36, Math.max(1, span)), endMonth });
    if (input.dataset === "cashflow") {
      header = ["Month", `Money in ${base}`, `Money out ${base}`, `Net ${base}`, `Of which payroll ${base}`, `Invoiced ${base}`];
      widths = [10, 14, 14, 14, 18, 14];
      rows = r.flows.map((f) => [text(f.month), num(usd2(f.inUsd)), num(usd2(f.outUsd)), num(usd2(f.netUsd)), num(usd2(f.payrollUsd)), num(usd2(f.invoicedUsd))]);
    } else {
      header = ["Line", "Kind", ...r.months, `Total ${base}`];
      widths = [30, 9, ...r.months.map(() => 11), 13];
      rows = [...r.income, ...r.expense].map((l) => [text(l.name), text(l.kind === "income" ? "Income" : "Expense"), ...l.byMonth.map((v) => num(usd2(v))), num(usd2(l.usd))]);
      rows.push([text("Net"), text(""), ...r.flows.map((f) => num(usd2(f.netUsd))), num(usd2(r.totals.netUsd))]);
    }
  } else if (input.dataset === "invoices") {
    const list = (await listInvoices(actor, { asOf: input.to })).filter((i) => i.issuedOn >= input.from && i.issuedOn <= input.to);
    header = ["Number", "Client", "Project", "Type", "For", "Issued", "Due", "Currency", "Amount", "Paid", "Written off", "Balance", "Status", "Days late"];
    widths = [15, 24, 26, 10, 36, 11, 11, 8, 12, 12, 12, 12, 12, 9];
    rows = list.map((i) => [text(i.number), text(i.clientName), text(i.projectName), text(i.kind.replace("_", " ")), text(i.title), day(i.issuedOn), day(i.dueOn), text(i.currency), num(usd2(i.amount)), num(usd2(i.paid)), num(usd2(i.writtenOff)), num(usd2(i.balance)), text(i.state.replace("_", " ")), num(i.daysLate)]);
  } else {
    const startMonth = input.from.slice(0, 7);
    const endMonth = input.to.slice(0, 7);
    const span = (Number(endMonth.slice(0, 4)) - Number(startMonth.slice(0, 4))) * 12 + Number(endMonth.slice(5)) - Number(startMonth.slice(5)) + 1;
    const r = await getFinanceReports(actor, { months: Math.min(36, Math.max(1, span)), endMonth });
    header = ["Client", `Revenue ${base}`, `Retainer ${base}`, `Project ${base}`, `Costs tagged ${base}`, `Margin ${base}`];
    widths = [28, 14, 14, 14, 16, 14];
    rows = r.byClient.map((c) => [text(c.name), num(usd2(c.revenueUsd)), num(usd2(c.retainerUsd)), num(usd2(c.projectUsd)), num(usd2(c.costUsd)), num(usd2(c.marginUsd))]);
  }
  await audit(actor, "finance.export", { type: "export", id: input.dataset }, { dataset: input.dataset, format: input.format, from: input.from, to: input.to, rows: rows.length }, { sensitive: true });
  const filename = `${input.dataset}-${input.from}-to-${input.to}.${input.format}`;
  if (input.format === "csv") return { filename, contentType: "text/csv; charset=utf-8", body: Buffer.from(toCsv(header, rows), "utf8") };
  const sheet = { transactions: "Transactions", cashflow: "Cash flow", pnl: "Profit and loss", invoices: "Invoices", clients: "Revenue by client" }[input.dataset];
  return { filename, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: await toXlsx({ sheet, header, widths, rows }) };
}

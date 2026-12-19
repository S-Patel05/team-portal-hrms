import "server-only";
import { and, asc, desc, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { employeesWithPermission } from "@/platform/approvals";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { notify } from "@/platform/notifications";
import { money, type Currency } from "@/platform/money";
import { booksToday } from "./books-zone";
import { clients, projects } from "@/modules/clients/schema";
import { proposals } from "@/modules/proposals/schema";
import { recurringExpenses, vendors, expenseCategories } from "./schema";
import { finAccounts, finBills, finCategories, finInvoices, finRetainers, finStatementLines, finTransactions } from "./ledger-schema";
import { ensureCategory, INVOICE_KIND_CATEGORY, latestRate, parseAmount, parseCurrency, rateFor, recordHistory, requireDate, requireFinanceManage, requireFinanceView, reportingCurrency, usdOf } from "./ledger-core";
import {
  addDays,
  agingBucket,
  CADENCE_MONTHS,
  daysBetween,
  invoiceBalance,
  invoiceState,
  monthlyValue,
  nextRetainerPeriod,
  retainerPeriodsDue,
  type AgingBucket,
  type Cadence,
  type InvoiceState,
} from "./ledger-math";


// ============================================================ invoices (FINX-03)

export interface InvoiceRow {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  projectId: string | null;
  projectName: string | null;
  proposalId: string | null;
  retainerId: string | null;
  kind: "one_off" | "milestone" | "retainer";
  title: string;
  currency: Currency;
  amount: number;
  paid: number;
  writtenOff: number;
  balance: number;
  issuedOn: string;
  dueOn: string;
  status: string;
  state: InvoiceState;
  bucket: AgingBucket | null;
  daysLate: number;
  balanceUsd: number | null;
  lastPaidOn: string | null;
  notes: string | null;
  writeOffReason: string | null;
  /**
   * A bank-statement deposit of exactly the amount still owed that is already in the cash book
   * as other income (not as a payment on any invoice). Recording this invoice's payment as well
   * would count the money twice, so the payment form warns about it.
   */
  bankDuplicate: { postedOn: string; description: string; accountName: string } | null;
}

/** Statement deposits recorded as other income (no invoice), keyed by currency and amount. */
async function bankIncomeLines(conn: DbOrTx, amounts: number[]) {
  if (!amounts.length) return [];
  return conn
    .select({ postedOn: finStatementLines.postedOn, description: finStatementLines.description, amount: finStatementLines.amountMinor, accountName: finAccounts.name, currency: finAccounts.currency })
    .from(finStatementLines)
    .innerJoin(finTransactions, eq(finTransactions.id, finStatementLines.transactionId))
    .innerJoin(finAccounts, eq(finAccounts.id, finStatementLines.accountId))
    .where(
      and(
        inArray(finStatementLines.status, ["matched", "created"]),
        inArray(finStatementLines.amountMinor, amounts),
        isNull(finTransactions.invoiceId),
        isNull(finTransactions.deletedAt),
        eq(finTransactions.kind, "income"),
      ),
    )
    .orderBy(desc(finStatementLines.postedOn));
}

async function invoiceRows(conn: DbOrTx, where: ReturnType<typeof and> | undefined, asOf: string): Promise<InvoiceRow[]> {
  const rows = await conn
    .select({
      i: finInvoices,
      clientName: clients.name,
      projectName: projects.name,
      paid: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.invoice_id = fin_invoices.id and t.deleted_at is null), 0)::text`,
      lastPaidOn: sql<string | null>`(select max(t.occurred_on)::text from fin_transactions t where t.invoice_id = fin_invoices.id and t.deleted_at is null)`,
    })
    .from(finInvoices)
    .innerJoin(clients, eq(clients.id, finInvoices.clientId))
    .leftJoin(projects, eq(projects.id, finInvoices.projectId))
    .where(where)
    .orderBy(desc(finInvoices.issuedOn), desc(finInvoices.number));
  const rates = new Map<string, string | null>();
  const rc = await reportingCurrency();
  for (const r of rows) if (!rates.has(r.i.currency)) rates.set(r.i.currency, await latestRate(conn, r.i.currency as Currency, asOf));
  const openBalance = (i: (typeof rows)[number]["i"], paid: string) => (i.status === "open" ? invoiceBalance({ amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor }) : 0);
  const bank = await bankIncomeLines(conn, [...new Set(rows.map((r) => openBalance(r.i, r.paid)).filter((x) => x > 0))]);
  return rows.map(({ i, clientName, projectName, paid, lastPaidOn }) => {
    const b = { amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor };
    const balance = invoiceBalance(b);
    const state = invoiceState({ ...b, status: i.status, dueOn: i.dueOn }, asOf);
    const open = balance > 0 && i.status !== "void" && i.status !== "draft" && i.status !== "written_off";
    const rate = rates.get(i.currency) ?? null;
    const dup = open ? bank.find((l) => l.currency === i.currency && l.amount === balance && daysBetween(i.issuedOn, l.postedOn) >= -10) : undefined;
    return {
      id: i.id,
      number: i.number,
      clientId: i.clientId,
      clientName,
      projectId: i.projectId,
      projectName,
      proposalId: i.proposalId,
      retainerId: i.retainerId,
      kind: i.kind,
      title: i.title,
      currency: i.currency as Currency,
      amount: i.amountMinor,
      paid: b.paidMinor,
      writtenOff: i.writtenOffMinor,
      balance: open ? balance : 0,
      issuedOn: i.issuedOn,
      dueOn: i.dueOn,
      status: i.status,
      state,
      bucket: open ? agingBucket(i.dueOn, asOf) : null,
      daysLate: open ? Math.max(0, daysBetween(i.dueOn, asOf)) : 0,
      balanceUsd: open && rate ? usdOf(money(balance, i.currency as Currency), rate, rc).amount : open ? null : 0,
      lastPaidOn,
      notes: i.notes,
      writeOffReason: i.writeOffReason,
      bankDuplicate: dup ? { postedOn: dup.postedOn, description: dup.description, accountName: dup.accountName } : null,
    };
  });
}

export async function listInvoices(actor: Actor, f: { clientId?: string | null; state?: string | null; asOf?: string } = {}): Promise<InvoiceRow[]> {
  requireFinanceView(actor);
  const asOf = f.asOf ?? (await booksToday());
  const rows = await invoiceRows(db, f.clientId ? eq(finInvoices.clientId, f.clientId) : undefined, asOf);
  if (!f.state) return rows;
  if (f.state === "unpaid") return rows.filter((r) => r.balance > 0);
  return rows.filter((r) => r.state === f.state);
}

export async function getInvoice(actor: Actor, id: string, asOfIn?: string) {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceView(actor);
  const [row] = await invoiceRows(db, eq(finInvoices.id, id), asOf);
  if (!row) throw new NotFoundError("Invoice not found.");
  const payments = await db
    .select({ id: finTransactions.id, on: finTransactions.occurredOn, amount: finTransactions.amountMinor, account: finAccounts.name, notes: finTransactions.notes, deleted: finTransactions.deletedAt })
    .from(finTransactions)
    .innerJoin(finAccounts, eq(finAccounts.id, finTransactions.accountId))
    .where(eq(finTransactions.invoiceId, id))
    .orderBy(asc(finTransactions.occurredOn));
  return { invoice: row, payments: payments.map((p) => ({ ...p, deleted: Boolean(p.deleted) })) };
}

async function nextInvoiceNumber(conn: DbOrTx, issuedOn: string): Promise<string> {
  const year = issuedOn.slice(0, 4);
  // Serialize numbering per year so two invoices never share a number.
  await conn.execute(sql`select pg_advisory_xact_lock(hashtext(${"fin_invoice_number:" + year}))`);
  const [r] = await conn
    .select({ max: sql<string | null>`max(${finInvoices.number})` })
    .from(finInvoices)
    .where(like(finInvoices.number, `INV-${year}-%`));
  const n = r.max ? Number(r.max.split("-")[2]) + 1 : 1;
  return `INV-${year}-${String(n).padStart(4, "0")}`;
}

export interface InvoiceInput {
  clientId: string;
  projectId?: string | null;
  proposalId?: string | null;
  kind: string;
  title: string;
  currency: string;
  amount: string;
  issuedOn: string;
  dueOn?: string | null;
  notes?: string | null;
}

export async function createInvoice(actor: Actor, input: InvoiceInput, conn?: DbOrTx) {
  requireFinanceManage(actor);
  const fieldErrors: Record<string, string[]> = {};
  if (!input.clientId) fieldErrors.clientId = ["Choose a client"];
  if (!input.title?.trim()) fieldErrors.title = ["Say what it is for"];
  if (!["one_off", "milestone", "retainer"].includes(input.kind)) fieldErrors.kind = ["Choose a type"];
  if (input.kind === "milestone" && !input.proposalId && !input.projectId) fieldErrors.proposalId = ["Choose the proposal or project this milestone belongs to"];
  if (Object.keys(fieldErrors).length) throw new DomainError("Please check the highlighted fields.", fieldErrors);
  const currency = parseCurrency(input.currency);
  const amount = parseAmount(input.amount, currency);
  const issuedOn = requireDate(input.issuedOn, "issuedOn");
  const dueOn = input.dueOn ? requireDate(input.dueOn, "dueOn") : addDays(issuedOn, 15);
  if (dueOn < issuedOn) throw new DomainError("Please check the highlighted fields.", { dueOn: ["Due date is before the invoice date"] });
  const run = async (tx: DbOrTx) => {
    const [client] = await tx.select().from(clients).where(eq(clients.id, input.clientId));
    if (!client) throw new DomainError("Please check the highlighted fields.", { clientId: ["Unknown client"] });
    let projectId = input.projectId || null;
    if (input.proposalId) {
      const [p] = await tx.select({ projectId: proposals.projectId, clientId: projects.clientId }).from(proposals).innerJoin(projects, eq(projects.id, proposals.projectId)).where(eq(proposals.id, input.proposalId));
      if (!p || p.clientId !== client.id) throw new DomainError("Please check the highlighted fields.", { proposalId: ["This proposal belongs to another client"] });
      projectId = projectId ?? p.projectId;
    }
    if (projectId) {
      const [p] = await tx.select().from(projects).where(eq(projects.id, projectId));
      if (!p || p.clientId !== client.id) throw new DomainError("Please check the highlighted fields.", { projectId: ["This project belongs to another client"] });
    }
    const number = await nextInvoiceNumber(tx, issuedOn);
    const [row] = await tx
      .insert(finInvoices)
      .values({ number, clientId: client.id, projectId, proposalId: input.proposalId || null, kind: input.kind as "one_off", title: input.title.trim(), currency, amountMinor: amount.amount, issuedOn, dueOn, status: "open", notes: input.notes?.trim() || null, createdBy: actor.employeeId })
      .returning({ id: finInvoices.id, number: finInvoices.number });
    await audit(actor, "finance.invoice.create", { type: "fin_invoice", id: row.id }, { kind: input.kind, currency }, { tx });
    return row;
  };
  return conn ? run(conn) : db.transaction(run);
}

/** Paid amount, write-off and status agree after any payment change. */
export async function refreshInvoiceStatus(conn: DbOrTx, invoiceId: string) {
  const [i] = await conn.select().from(finInvoices).where(eq(finInvoices.id, invoiceId));
  if (!i || i.status === "void" || i.status === "draft") return;
  const [{ paid }] = await conn.select({ paid: sql<string>`coalesce(sum(${finTransactions.amountMinor}), 0)::text` }).from(finTransactions).where(and(eq(finTransactions.invoiceId, invoiceId), isNull(finTransactions.deletedAt)));
  const balance = invoiceBalance({ amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor });
  const status = balance === 0 ? (i.writtenOffMinor > 0 && Number(paid) === 0 ? "written_off" : "paid") : i.writtenOffMinor > 0 ? "written_off" : "open";
  if (status !== i.status) await conn.update(finInvoices).set({ status }).where(eq(finInvoices.id, invoiceId));
}

export interface PaymentInput {
  invoiceId: string;
  accountId: string;
  amount: string;
  receivedOn: string;
  fxRate?: string | null;
  notes?: string | null;
}

/** Record money received against an invoice (partial payments allowed, never more than the balance). */
export async function recordInvoicePayment(actor: Actor, input: PaymentInput, conn?: DbOrTx) {
  requireFinanceManage(actor);
  // A missed picker posts "": name the field instead of letting the uuid query fail as INTERNAL.
  if (!isUuid(input.accountId)) throw new DomainError("Please check the highlighted fields.", { accountId: ["Choose the account the money went into"] });
  const receivedOn = requireDate(input.receivedOn, "receivedOn");
  const run = async (tx: DbOrTx) => {
    const [i] = await tx.select().from(finInvoices).where(eq(finInvoices.id, input.invoiceId)).for("update");
    if (!i) throw new NotFoundError("Invoice not found.");
    if (i.status === "void" || i.status === "draft") throw new ConflictError("This invoice is not open.");
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, input.accountId));
    if (!a || a.archivedAt) throw new DomainError("Please check the highlighted fields.", { accountId: ["Choose an active account"] });
    if (a.currency !== i.currency) throw new DomainError("Please check the highlighted fields.", { accountId: [`Choose a ${i.currency} account; this invoice is in ${i.currency}`] });
    const currency = i.currency as Currency;
    const amount = parseAmount(input.amount, currency);
    const [{ paid }] = await tx.select({ paid: sql<string>`coalesce(sum(${finTransactions.amountMinor}), 0)::text` }).from(finTransactions).where(and(eq(finTransactions.invoiceId, i.id), isNull(finTransactions.deletedAt)));
    const balance = invoiceBalance({ amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor });
    if (amount.amount > balance) throw new DomainError("Please check the highlighted fields.", { amount: [`Only ${currency} ${(balance / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} is left to pay`] });
    const rate = await rateFor(tx, currency, receivedOn, input.fxRate);
    const [client] = await tx.select({ name: clients.name }).from(clients).where(eq(clients.id, i.clientId));
    const categoryId = await ensureCategory(tx, "income", INVOICE_KIND_CATEGORY[i.kind], { system: true });
    const [row] = await tx
      .insert(finTransactions)
      .values({
        accountId: a.id,
        direction: "in",
        kind: "income",
        amountMinor: amount.amount,
        currency,
        usdAmountMinor: usdOf(amount, rate, await reportingCurrency()).amount,
        fxRate: rate,
        occurredOn: receivedOn,
        description: `Payment for ${i.number}: ${i.title}`,
        counterparty: client?.name ?? null,
        categoryId,
        clientId: i.clientId,
        projectId: i.projectId,
        invoiceId: i.id,
        source: "invoice_payment",
        notes: input.notes?.trim() || null,
        createdBy: actor.employeeId,
        updatedBy: actor.employeeId,
      })
      .returning();
    await recordHistory(tx, actor.employeeId, row.id, "created", null, row);
    await refreshInvoiceStatus(tx, i.id);
    await audit(actor, "finance.invoice.payment", { type: "fin_invoice", id: i.id }, { currency }, { tx });
    return { id: row.id, fullyPaid: amount.amount === balance };
  };
  return conn ? run(conn) : db.transaction(run);
}

export async function writeOffInvoice(actor: Actor, input: { invoiceId: string; reason: string }) {
  requireFinanceManage(actor);
  const reason = input.reason?.trim();
  if (!reason) throw new DomainError("Please check the highlighted fields.", { reason: ["Say why it will not be paid"] });
  return db.transaction(async (tx) => {
    const [i] = await tx.select().from(finInvoices).where(eq(finInvoices.id, input.invoiceId)).for("update");
    if (!i) throw new NotFoundError("Invoice not found.");
    const [{ paid }] = await tx.select({ paid: sql<string>`coalesce(sum(${finTransactions.amountMinor}), 0)::text` }).from(finTransactions).where(and(eq(finTransactions.invoiceId, i.id), isNull(finTransactions.deletedAt)));
    const balance = invoiceBalance({ amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor });
    if (balance === 0 || i.status === "void") throw new ConflictError("Nothing is left to write off on this invoice.");
    await tx.update(finInvoices).set({ writtenOffMinor: i.writtenOffMinor + balance, writeOffReason: reason, status: "written_off" }).where(eq(finInvoices.id, i.id));
    await audit(actor, "finance.invoice.write_off", { type: "fin_invoice", id: i.id }, { currency: i.currency, amountMinor: balance }, { tx });
    return { writtenOff: balance };
  });
}

/** Undo a write-off: the balance is owed again. */
export async function reopenInvoice(actor: Actor, invoiceId: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [i] = await tx.select().from(finInvoices).where(eq(finInvoices.id, invoiceId)).for("update");
    if (!i) throw new NotFoundError("Invoice not found.");
    if (i.status !== "written_off" && i.status !== "void") throw new ConflictError("This invoice is already open.");
    await tx.update(finInvoices).set({ writtenOffMinor: 0, writeOffReason: null, status: "open" }).where(eq(finInvoices.id, i.id));
    await refreshInvoiceStatus(tx, i.id);
    await audit(actor, "finance.invoice.reopen", { type: "fin_invoice", id: i.id }, {}, { tx });
  });
}

export async function voidInvoice(actor: Actor, invoiceId: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [i] = await tx.select().from(finInvoices).where(eq(finInvoices.id, invoiceId)).for("update");
    if (!i) throw new NotFoundError("Invoice not found.");
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(finTransactions).where(and(eq(finTransactions.invoiceId, i.id), isNull(finTransactions.deletedAt)));
    if (n > 0) throw new ConflictError("This invoice has payments. Delete the payments first, or write off the balance instead.");
    await tx.update(finInvoices).set({ status: "void" }).where(eq(finInvoices.id, i.id));
    await audit(actor, "finance.invoice.void", { type: "fin_invoice", id: i.id }, {}, { tx });
  });
}

// ============================================================ retainers (FINX-04)

export interface RetainerRow {
  id: string;
  clientId: string;
  clientName: string;
  projectId: string | null;
  projectName: string | null;
  title: string;
  amount: number;
  currency: Currency;
  cadence: Cadence;
  startOn: string;
  endOn: string | null;
  paymentTermsDays: number;
  renewalNoticeDays: number;
  status: "active" | "paused" | "ended";
  monthly: number;
  monthlyUsd: number | null;
  nextInvoiceOn: string | null;
  invoices: number;
  unpaid: number;
  renewsInDays: number | null;
  renewalDue: boolean;
  notes: string | null;
}

export async function listRetainers(actor: Actor, asOfIn?: string): Promise<RetainerRow[]> {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceView(actor);
  const rows = await db
    .select({
      r: finRetainers,
      clientName: clients.name,
      projectName: projects.name,
      invoices: sql<number>`(select count(*)::int from fin_invoices i where i.retainer_id = fin_retainers.id and i.status <> 'void')`,
      unpaid: sql<string>`coalesce((select sum(i.amount_minor - i.written_off_minor - coalesce((select sum(t.amount_minor) from fin_transactions t where t.invoice_id = i.id and t.deleted_at is null), 0)) from fin_invoices i where i.retainer_id = fin_retainers.id and i.status = 'open'), 0)::text`,
    })
    .from(finRetainers)
    .innerJoin(clients, eq(clients.id, finRetainers.clientId))
    .leftJoin(projects, eq(projects.id, finRetainers.projectId))
    .orderBy(asc(finRetainers.status), asc(clients.name));
  const rates = new Map<string, string | null>();
  const rc = await reportingCurrency();
  for (const x of rows) if (!rates.has(x.r.currency)) rates.set(x.r.currency, await latestRate(db, x.r.currency as Currency, asOf));
  return rows.map(({ r, clientName, projectName, invoices, unpaid }) => {
    const monthly = monthlyValue(r.amountMinor, r.cadence);
    const rate = rates.get(r.currency) ?? null;
    const renewsInDays = r.endOn ? daysBetween(asOf, r.endOn) : null;
    return {
      id: r.id,
      clientId: r.clientId,
      clientName,
      projectId: r.projectId,
      projectName,
      title: r.title,
      amount: r.amountMinor,
      currency: r.currency as Currency,
      cadence: r.cadence,
      startOn: r.startOn,
      endOn: r.endOn,
      paymentTermsDays: r.paymentTermsDays,
      renewalNoticeDays: r.renewalNoticeDays,
      status: r.status,
      monthly,
      monthlyUsd: rate ? usdOf(money(monthly, r.currency as Currency), rate, rc).amount : null,
      nextInvoiceOn: r.status === "active" ? nextRetainerPeriod(r, asOf) : null,
      invoices,
      unpaid: Number(unpaid),
      renewsInDays,
      renewalDue: r.status !== "ended" && renewsInDays !== null && renewsInDays <= r.renewalNoticeDays,
      notes: r.notes,
    };
  });
}

export interface RetainerInput {
  id?: string | null;
  clientId: string;
  projectId?: string | null;
  title: string;
  amount: string;
  currency: string;
  cadence: string;
  startOn: string;
  endOn?: string | null;
  paymentTermsDays?: string | number | null;
  renewalNoticeDays?: string | number | null;
  notes?: string | null;
  /** Ask before adding a second active retainer for the same client and project with overlapping dates. Forms set it. */
  warnIfDuplicate?: boolean;
}

function intField(v: string | number | null | undefined, def: number, field: string, max: number) {
  if (v === null || v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new DomainError("Please check the highlighted fields.", { [field]: [`A whole number from 0 to ${max}`] });
  return n;
}

export async function saveRetainer(actor: Actor, input: RetainerInput) {
  requireFinanceManage(actor);
  const fieldErrors: Record<string, string[]> = {};
  if (!input.clientId) fieldErrors.clientId = ["Choose a client"];
  if (!input.title?.trim()) fieldErrors.title = ["Name the retainer"];
  if (!(input.cadence in CADENCE_MONTHS)) fieldErrors.cadence = ["Choose how often it is billed"];
  if (Object.keys(fieldErrors).length) throw new DomainError("Please check the highlighted fields.", fieldErrors);
  const currency = parseCurrency(input.currency);
  const amount = parseAmount(input.amount, currency);
  const startOn = requireDate(input.startOn, "startOn");
  const endOn = input.endOn ? requireDate(input.endOn, "endOn") : null;
  if (endOn && endOn < startOn) throw new DomainError("Please check the highlighted fields.", { endOn: ["Ends before it starts"] });
  const [client] = await db.select().from(clients).where(eq(clients.id, input.clientId));
  if (!client) throw new DomainError("Please check the highlighted fields.", { clientId: ["Unknown client"] });
  if (input.projectId) {
    const [p] = await db.select().from(projects).where(eq(projects.id, input.projectId));
    if (!p || p.clientId !== client.id) throw new DomainError("Please check the highlighted fields.", { projectId: ["This project belongs to another client"] });
  }
  if (!input.id && input.warnIfDuplicate) {
    const [twin] = await db
      .select({ title: finRetainers.title, amountMinor: finRetainers.amountMinor, currency: finRetainers.currency, startOn: finRetainers.startOn })
      .from(finRetainers)
      .where(
        and(
          eq(finRetainers.clientId, client.id),
          input.projectId ? eq(finRetainers.projectId, input.projectId) : isNull(finRetainers.projectId),
          eq(finRetainers.status, "active"),
          sql`${finRetainers.startOn} <= coalesce(${endOn}::date, 'infinity'::date)`,
          sql`coalesce(${finRetainers.endOn}, 'infinity'::date) >= ${startOn}::date`,
        ),
      )
      .limit(1);
    if (twin) {
      throw new DomainError(
        `This looks like one already recorded: “${twin.title}”, ${twin.currency} ${(twin.amountMinor / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} from ${twin.startOn}. A second one would raise a second invoice each time. Save anyway?`,
        { confirmDuplicate: ["Possible double entry"] },
      );
    }
  }
  const values = {
    clientId: client.id,
    projectId: input.projectId || null,
    title: input.title.trim(),
    amountMinor: amount.amount,
    currency,
    cadence: input.cadence as Cadence,
    startOn,
    endOn,
    paymentTermsDays: intField(input.paymentTermsDays, 15, "paymentTermsDays", 120),
    renewalNoticeDays: intField(input.renewalNoticeDays, 30, "renewalNoticeDays", 365),
    notes: input.notes?.trim() || null,
  };
  if (input.id) {
    const [existing] = await db.select().from(finRetainers).where(eq(finRetainers.id, input.id));
    if (!existing) throw new NotFoundError("Retainer not found.");
    // A new end date re-arms the renewal alert.
    await db.update(finRetainers).set({ ...values, renewalAlertedFor: existing.endOn === endOn ? existing.renewalAlertedFor : null }).where(eq(finRetainers.id, input.id));
    await audit(actor, "finance.retainer.update", { type: "fin_retainer", id: input.id }, { currency, cadence: values.cadence });
    return { id: input.id };
  }
  const [row] = await db.insert(finRetainers).values({ ...values, createdBy: actor.employeeId }).returning({ id: finRetainers.id });
  await audit(actor, "finance.retainer.create", { type: "fin_retainer", id: row.id }, { currency, cadence: values.cadence });
  return { id: row.id };
}

export async function setRetainerStatus(actor: Actor, id: string, status: "active" | "paused" | "ended") {
  requireFinanceManage(actor);
  const [r] = await db.select().from(finRetainers).where(eq(finRetainers.id, id));
  if (!r) throw new NotFoundError("Retainer not found.");
  const today = await booksToday();
  await db.update(finRetainers).set({ status, endOn: status === "ended" && (!r.endOn || r.endOn > today) ? today : r.endOn }).where(eq(finRetainers.id, id));
  await audit(actor, `finance.retainer.${status === "active" ? "resume" : status === "paused" ? "pause" : "end"}`, { type: "fin_retainer", id });
}

/**
 * Create one invoice per due retainer period (FINX-04), idempotent on (retainer, period start):
 * running it twice, or from two workers at once, never bills a period twice. Paused and ended
 * retainers are skipped. Returns how many invoices were created.
 */
export async function generateRetainerInvoices(actor: Actor, asOfIn?: string): Promise<{ created: number; invoiceIds: string[] }> {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceManage(actor);
  const active = await db.select().from(finRetainers).where(eq(finRetainers.status, "active"));
  const ids: string[] = [];
  for (const r of active) {
    const periods = retainerPeriodsDue(r, asOf);
    if (!periods.length) continue;
    const have = new Set((await db.select({ p: finInvoices.periodStart }).from(finInvoices).where(eq(finInvoices.retainerId, r.id))).map((x) => x.p));
    for (const p of periods) {
      if (have.has(p)) continue;
      const id = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"fin_retainer:" + r.id + ":" + p}))`);
        const [dup] = await tx.select({ id: finInvoices.id }).from(finInvoices).where(and(eq(finInvoices.retainerId, r.id), eq(finInvoices.periodStart, p)));
        if (dup) return null;
        const number = await nextInvoiceNumber(tx, p);
        const end = addDays(addDaysMonths(p, CADENCE_MONTHS[r.cadence]), -1);
        const label = periodLabel(p, end, r.cadence);
        const [row] = await tx
          .insert(finInvoices)
          .values({
            number,
            clientId: r.clientId,
            projectId: r.projectId,
            retainerId: r.id,
            periodStart: p,
            kind: "retainer",
            title: `${r.title}, ${label}`,
            currency: r.currency,
            amountMinor: r.amountMinor,
            issuedOn: p,
            dueOn: addDays(p, r.paymentTermsDays),
            status: "open",
            createdBy: actor.kind === "user" ? actor.employeeId : null,
          })
          .onConflictDoNothing()
          .returning({ id: finInvoices.id });
        return row?.id ?? null;
      });
      if (id) ids.push(id);
    }
  }
  if (ids.length && actor.kind === "user") await audit(actor, "finance.retainer.invoices", { type: "fin_retainer" }, { created: ids.length });
  if (ids.length) {
    const to = await employeesWithPermission("finance.view");
    await notify({ to, type: "finance.retainer.invoiced", title: `${ids.length} retainer ${ids.length === 1 ? "invoice" : "invoices"} created`, body: "Send them to the clients from your accounting email.", href: "/finance/invoices", dedupeKey: `retainer-invoices:${asOf}:${ids.length}` });
  }
  return { created: ids.length, invoiceIds: ids };
}

function addDaysMonths(iso: string, months: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

function periodLabel(start: string, end: string, cadence: Cadence) {
  const f = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  if (cadence === "monthly" && start.endsWith("-01")) return f(start, { month: "long", year: "numeric" });
  return `${f(start, { day: "numeric", month: "short" })} to ${f(end, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** Renewal alerts and overdue reminders to Super Admins (daily job). Each fires once per subject. */
export async function sendFinanceReminders(actor: Actor, asOfIn?: string): Promise<{ renewals: number; overdue: number }> {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceManage(actor);
  const to = await employeesWithPermission("finance.view");
  let renewals = 0;
  const rets = await db.select({ r: finRetainers, client: clients.name }).from(finRetainers).innerJoin(clients, eq(clients.id, finRetainers.clientId)).where(eq(finRetainers.status, "active"));
  for (const { r, client } of rets) {
    if (!r.endOn || r.renewalAlertedFor === r.endOn) continue;
    const days = daysBetween(asOf, r.endOn);
    if (days > r.renewalNoticeDays) continue;
    await notify({ to, type: "finance.retainer.renewal", title: `${client}'s retainer ${days < 0 ? "has ended" : `ends in ${days} ${days === 1 ? "day" : "days"}`}`, body: `${r.title}. Renew it or plan for the gap.`, href: "/finance/retainers", entity: { type: "fin_retainer", id: r.id }, dedupeKey: `retainer-renewal:${r.id}:${r.endOn}` });
    await db.update(finRetainers).set({ renewalAlertedFor: r.endOn }).where(eq(finRetainers.id, r.id));
    renewals++;
  }
  let overdue = 0;
  const open = await invoiceRows(db, eq(finInvoices.status, "open"), asOf);
  for (const i of open) {
    if (i.state !== "overdue") continue;
    const [row] = await db.select({ last: finInvoices.lastReminderOn }).from(finInvoices).where(eq(finInvoices.id, i.id));
    if (row.last && daysBetween(row.last, asOf) < 7) continue;
    await notify({ to, type: "finance.invoice.overdue", title: `${i.number} from ${i.clientName} is ${i.daysLate} ${i.daysLate === 1 ? "day" : "days"} late`, body: i.title, href: `/finance/invoices?invoice=${i.id}`, entity: { type: "fin_invoice", id: i.id }, dedupeKey: `invoice-overdue:${i.id}:${asOf}` });
    await db.update(finInvoices).set({ lastReminderOn: asOf }).where(eq(finInvoices.id, i.id));
    overdue++;
  }
  return { renewals, overdue };
}

// ============================================================ bills (FINX-05)

export interface BillRow {
  id: string;
  payee: string;
  vendorId: string | null;
  description: string;
  categoryId: string;
  categoryName: string;
  currency: Currency;
  amount: number;
  paid: number;
  billDate: string;
  dueOn: string;
  status: "open" | "paid" | "void";
  overdue: boolean;
  dueInDays: number;
  clientId: string | null;
  projectId: string | null;
  notes: string | null;
  paidOn: string | null;
}

export async function listBills(actor: Actor, asOfIn?: string): Promise<BillRow[]> {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceView(actor);
  const rows = await db
    .select({
      b: finBills,
      categoryName: finCategories.name,
      paid: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.bill_id = fin_bills.id and t.deleted_at is null), 0)::text`,
      paidOn: sql<string | null>`(select max(t.occurred_on)::text from fin_transactions t where t.bill_id = fin_bills.id and t.deleted_at is null)`,
    })
    .from(finBills)
    .innerJoin(finCategories, eq(finCategories.id, finBills.categoryId))
    .orderBy(asc(finBills.status), asc(finBills.dueOn));
  return rows.map(({ b, categoryName, paid, paidOn }) => ({
    id: b.id,
    payee: b.payee,
    vendorId: b.vendorId,
    description: b.description,
    categoryId: b.categoryId,
    categoryName,
    currency: b.currency as Currency,
    amount: b.amountMinor,
    paid: Number(paid),
    billDate: b.billDate,
    dueOn: b.dueOn,
    status: b.status,
    overdue: b.status === "open" && b.dueOn < asOf,
    dueInDays: daysBetween(asOf, b.dueOn),
    clientId: b.clientId,
    projectId: b.projectId,
    notes: b.notes,
    paidOn,
  }));
}

export interface UpcomingCost {
  id: string;
  description: string;
  vendorName: string | null;
  categoryName: string;
  amount: number;
  currency: Currency;
  dueOn: string;
}

/** Recurring costs (SaaS, rent, contractors) falling due in the next `days` days (from Expenses → Recurring). */
export async function upcomingRecurringCosts(actor: Actor, asOfIn?: string, days = 30): Promise<UpcomingCost[]> {
  const asOf = asOfIn ?? (await booksToday());
  requireFinanceView(actor);
  const rows = await db
    .select({ r: recurringExpenses, vendorName: vendors.name, categoryName: expenseCategories.name })
    .from(recurringExpenses)
    .innerJoin(expenseCategories, eq(expenseCategories.id, recurringExpenses.categoryId))
    .leftJoin(vendors, eq(vendors.id, recurringExpenses.vendorId))
    .where(isNull(recurringExpenses.pausedAt));
  const until = addDays(asOf, days);
  const out: UpcomingCost[] = [];
  for (const { r, vendorName, categoryName } of rows) {
    for (const monthOffset of [0, 1, 2]) {
      const base = addDaysMonths(`${asOf.slice(0, 7)}-01`, monthOffset);
      const due = `${base.slice(0, 7)}-${String(r.dayOfMonth).padStart(2, "0")}`;
      if (due < asOf || due > until || due < r.startMonth || (r.endMonth && due.slice(0, 7) > r.endMonth.slice(0, 7))) continue;
      out.push({ id: `${r.id}:${due}`, description: r.description, vendorName, categoryName, amount: r.amountMinor, currency: r.currency as Currency, dueOn: due });
    }
  }
  return out.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

export interface BillInput {
  id?: string | null;
  payee: string;
  vendorId?: string | null;
  description: string;
  categoryId: string;
  currency: string;
  amount: string;
  billDate: string;
  dueOn: string;
  clientId?: string | null;
  projectId?: string | null;
  notes?: string | null;
}

export async function saveBill(actor: Actor, input: BillInput) {
  requireFinanceManage(actor);
  const fieldErrors: Record<string, string[]> = {};
  if (!input.payee?.trim()) fieldErrors.payee = ["Who is it to be paid to?"];
  if (!input.description?.trim()) fieldErrors.description = ["Say what it is for"];
  if (!input.categoryId) fieldErrors.categoryId = ["Choose a category"];
  if (Object.keys(fieldErrors).length) throw new DomainError("Please check the highlighted fields.", fieldErrors);
  const currency = parseCurrency(input.currency);
  const amount = parseAmount(input.amount, currency);
  const billDate = requireDate(input.billDate, "billDate");
  const dueOn = requireDate(input.dueOn, "dueOn");
  if (dueOn < billDate) throw new DomainError("Please check the highlighted fields.", { dueOn: ["Due before the bill date"] });
  const [cat] = await db.select().from(finCategories).where(eq(finCategories.id, input.categoryId));
  if (!cat || cat.kind !== "expense") throw new DomainError("Please check the highlighted fields.", { categoryId: ["Choose a money-out category"] });
  const values = { payee: input.payee.trim(), vendorId: input.vendorId || null, description: input.description.trim(), categoryId: cat.id, currency, amountMinor: amount.amount, billDate, dueOn, clientId: input.clientId || null, projectId: input.projectId || null, notes: input.notes?.trim() || null };
  if (input.id) {
    const [b] = await db.select().from(finBills).where(eq(finBills.id, input.id));
    if (!b) throw new NotFoundError("Bill not found.");
    if (b.status !== "open") throw new ConflictError("Only an unpaid bill can be edited.");
    await db.update(finBills).set(values).where(eq(finBills.id, b.id));
    await audit(actor, "finance.bill.update", { type: "fin_bill", id: b.id }, { currency });
    return { id: b.id };
  }
  const [row] = await db.insert(finBills).values({ ...values, createdBy: actor.employeeId }).returning({ id: finBills.id });
  await audit(actor, "finance.bill.create", { type: "fin_bill", id: row.id }, { currency });
  return { id: row.id };
}

export async function refreshBillStatus(conn: DbOrTx, billId: string) {
  const [b] = await conn.select().from(finBills).where(eq(finBills.id, billId));
  if (!b || b.status === "void") return;
  const [{ paid }] = await conn.select({ paid: sql<string>`coalesce(sum(${finTransactions.amountMinor}), 0)::text` }).from(finTransactions).where(and(eq(finTransactions.billId, billId), isNull(finTransactions.deletedAt)));
  const status = Number(paid) >= b.amountMinor ? "paid" : "open";
  if (status !== b.status) await conn.update(finBills).set({ status }).where(eq(finBills.id, billId));
}

/** Pay a bill from an account in the bill's currency: posts a money-out line tagged to the bill. */
export async function payBill(actor: Actor, input: { billId: string; accountId: string; paidOn: string; fxRate?: string | null }, conn?: DbOrTx) {
  requireFinanceManage(actor);
  if (!isUuid(input.accountId)) throw new DomainError("Please check the highlighted fields.", { accountId: ["Choose the account the money is paid from"] });
  const paidOn = requireDate(input.paidOn, "paidOn");
  const run = async (tx: DbOrTx) => {
    const [b] = await tx.select().from(finBills).where(eq(finBills.id, input.billId)).for("update");
    if (!b) throw new NotFoundError("Bill not found.");
    if (b.status !== "open") throw new ConflictError("This bill is already paid or cancelled.");
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, input.accountId));
    if (!a || a.archivedAt) throw new DomainError("Please check the highlighted fields.", { accountId: ["Choose an active account"] });
    if (a.currency !== b.currency) throw new DomainError("Please check the highlighted fields.", { accountId: [`Choose a ${b.currency} account; this bill is in ${b.currency}`] });
    const [{ paid }] = await tx.select({ paid: sql<string>`coalesce(sum(${finTransactions.amountMinor}), 0)::text` }).from(finTransactions).where(and(eq(finTransactions.billId, b.id), isNull(finTransactions.deletedAt)));
    const left = money(b.amountMinor - Number(paid), b.currency as Currency);
    const rate = await rateFor(tx, left.currency, paidOn, input.fxRate);
    const [row] = await tx
      .insert(finTransactions)
      .values({ accountId: a.id, direction: "out", kind: "expense", amountMinor: left.amount, currency: left.currency, usdAmountMinor: usdOf(left, rate, await reportingCurrency()).amount, fxRate: rate, occurredOn: paidOn, description: b.description, counterparty: b.payee, categoryId: b.categoryId, clientId: b.clientId, projectId: b.projectId, vendorId: b.vendorId, billId: b.id, source: "bill_payment", createdBy: actor.employeeId, updatedBy: actor.employeeId })
      .returning();
    await recordHistory(tx, actor.employeeId, row.id, "created", null, row);
    await refreshBillStatus(tx, b.id);
    await audit(actor, "finance.bill.pay", { type: "fin_bill", id: b.id }, { currency: left.currency }, { tx });
    return { id: row.id };
  };
  return conn ? run(conn) : db.transaction(run);
}

export async function voidBill(actor: Actor, billId: string) {
  requireFinanceManage(actor);
  const [b] = await db.select().from(finBills).where(eq(finBills.id, billId));
  if (!b) throw new NotFoundError("Bill not found.");
  if (b.status !== "open") throw new ConflictError("Only an unpaid bill can be cancelled.");
  await db.update(finBills).set({ status: "void" }).where(eq(finBills.id, billId));
  await audit(actor, "finance.bill.void", { type: "fin_bill", id: billId });
}


import "server-only";
import { and, asc, desc, eq, inArray, isNull, lte, notInArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { isUuid } from "@/platform/ids";
import { CURRENCIES, money, toMajorString, type Currency } from "@/platform/money";
import { clients } from "@/modules/clients/schema";
import { finAccounts, finBills, finCategories, finInvoices, finStatementImports, finStatementLines, finTransactions } from "./ledger-schema";
import { rateFor, recordHistory, requireDate, requireFinanceManage, requireFinanceView, reportingCurrency, usdOf } from "./ledger-core";
import { invoiceBalance, matchStatement, parseStatementCsv, statementFingerprint, suggestDocuments, type BookEntry, type OpenDocument } from "./ledger-math";
import { syncLedgerSources } from "./ledger";
import { payBill, recordInvoicePayment } from "./receivables";

export interface StatementLineRow {
  id: string;
  postedOn: string;
  description: string;
  amount: number;
  reference: string | null;
  status: "unmatched" | "matched" | "ignored" | "created";
  transactionId: string | null;
  transactionDescription: string | null;
}

export interface ReconciliationView {
  account: { id: string; name: string; currency: Currency; reconciledThrough: string | null; reconciledBalance: number | null };
  lines: StatementLineRow[];
  counts: { unmatched: number; matched: number; ignored: number };
  /** Book entries on this account that no statement line covers yet (newest first). */
  unmatchedBook: { id: string; occurredOn: string; description: string; amount: number }[];
  imports: { id: string; filename: string; at: string; lines: number; duplicates: number }[];
  /** Unmatched line id → open invoices (deposits) or unpaid bills (withdrawals) it could be paying, best first. */
  payments: Record<string, PaymentSuggestion[]>;
}

/** "Record as payment for INV-2026-0028": an open invoice or unpaid bill a statement line settles exactly. */
export interface PaymentSuggestion {
  kind: "invoice" | "bill";
  id: string;
  /** The invoice number, or the bill's payee. */
  label: string;
  /** The client, or what the bill is for. */
  detail: string;
  dueOn: string;
}

type OpenDoc = OpenDocument & { label: string; party: string };

/** Open invoices and unpaid bills in one currency, with what is still owed on each. */
async function openDocuments(conn: DbOrTx, currency: Currency): Promise<OpenDoc[]> {
  const invoices = await conn
    .select({
      i: finInvoices,
      clientName: clients.name,
      paid: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.invoice_id = fin_invoices.id and t.deleted_at is null), 0)::text`,
    })
    .from(finInvoices)
    .innerJoin(clients, eq(clients.id, finInvoices.clientId))
    .where(and(eq(finInvoices.status, "open"), eq(finInvoices.currency, currency)));
  const bills = await conn
    .select({
      b: finBills,
      paid: sql<string>`coalesce((select sum(t.amount_minor) from fin_transactions t where t.bill_id = fin_bills.id and t.deleted_at is null), 0)::text`,
    })
    .from(finBills)
    .where(and(eq(finBills.status, "open"), eq(finBills.currency, currency)));
  const docs: OpenDoc[] = [
    ...invoices.map(({ i, clientName, paid }) => ({
      kind: "invoice" as const,
      id: i.id,
      leftMinor: invoiceBalance({ amountMinor: i.amountMinor, paidMinor: Number(paid), writtenOffMinor: i.writtenOffMinor }),
      currency,
      issuedOn: i.issuedOn,
      dueOn: i.dueOn,
      words: `${clientName} ${i.number} ${i.title}`,
      label: i.number,
      party: clientName,
    })),
    ...bills.map(({ b, paid }) => ({
      kind: "bill" as const,
      id: b.id,
      leftMinor: b.amountMinor - Number(paid),
      currency,
      issuedOn: b.billDate,
      dueOn: b.dueOn,
      words: `${b.payee} ${b.description}`,
      label: b.payee,
      party: b.description,
    })),
  ];
  return docs.filter((d) => d.leftMinor > 0);
}

export async function getReconciliation(actor: Actor, accountId: string): Promise<ReconciliationView> {
  requireFinanceView(actor);
  const [a] = await db.select().from(finAccounts).where(eq(finAccounts.id, accountId));
  if (!a) throw new NotFoundError("Account not found.");
  const lines = await db
    .select({ l: finStatementLines, txnDesc: finTransactions.description })
    .from(finStatementLines)
    .leftJoin(finTransactions, eq(finTransactions.id, finStatementLines.transactionId))
    .where(eq(finStatementLines.accountId, accountId))
    .orderBy(desc(finStatementLines.postedOn), asc(finStatementLines.description));
  const matchedIds = lines.map((x) => x.l.transactionId).filter((x): x is string => Boolean(x));
  const book = await db
    .select({ id: finTransactions.id, occurredOn: finTransactions.occurredOn, description: finTransactions.description, amount: finTransactions.amountMinor, direction: finTransactions.direction })
    .from(finTransactions)
    .where(and(eq(finTransactions.accountId, accountId), isNull(finTransactions.deletedAt), matchedIds.length ? notInArray(finTransactions.id, matchedIds) : undefined))
    .orderBy(desc(finTransactions.occurredOn))
    .limit(60);
  const imports = await db.select().from(finStatementImports).where(eq(finStatementImports.accountId, accountId)).orderBy(desc(finStatementImports.createdAt)).limit(10);
  const currency = a.currency as Currency;
  const unmatchedLines = lines.filter(({ l }) => l.status === "unmatched");
  const docs = unmatchedLines.length ? await openDocuments(db, currency) : [];
  const payments: Record<string, PaymentSuggestion[]> = {};
  for (const { l } of unmatchedLines) {
    const hits = suggestDocuments({ postedOn: l.postedOn, description: l.description, amountMinor: l.amountMinor, reference: l.reference, currency }, docs) as OpenDoc[];
    if (hits.length) payments[l.id] = hits.map((d) => ({ kind: d.kind, id: d.id, label: d.label, detail: d.party, dueOn: d.dueOn }));
  }
  const counts = { unmatched: 0, matched: 0, ignored: 0 };
  for (const { l } of lines) {
    if (l.status === "unmatched") counts.unmatched++;
    else if (l.status === "ignored") counts.ignored++;
    else counts.matched++;
  }
  return {
    account: { id: a.id, name: a.name, currency: a.currency as Currency, reconciledThrough: a.reconciledThrough, reconciledBalance: a.reconciledBalanceMinor },
    lines: lines.map(({ l, txnDesc }) => ({ id: l.id, postedOn: l.postedOn, description: l.description, amount: l.amountMinor, reference: l.reference, status: l.status, transactionId: l.transactionId, transactionDescription: txnDesc })),
    counts,
    unmatchedBook: book.map((b) => ({ id: b.id, occurredOn: b.occurredOn, description: b.description, amount: b.direction === "in" ? b.amount : -b.amount })),
    imports: imports.map((i) => ({ id: i.id, filename: i.filename, at: i.createdAt.toISOString(), lines: i.lineCount, duplicates: i.duplicateCount })),
    payments,
  };
}

async function bookEntries(conn: DbOrTx, accountId: string): Promise<BookEntry[]> {
  const rows = await conn
    .select({ id: finTransactions.id, occurredOn: finTransactions.occurredOn, amount: finTransactions.amountMinor, direction: finTransactions.direction, description: finTransactions.description })
    .from(finTransactions)
    .where(
      and(
        eq(finTransactions.accountId, accountId),
        isNull(finTransactions.deletedAt),
        sql`not exists (select 1 from fin_statement_lines l where l.transaction_id = fin_transactions.id)`,
      ),
    );
  return rows.map((r) => ({ id: r.id, occurredOn: r.occurredOn, amountMinor: r.direction === "in" ? r.amount : -r.amount, description: r.description }));
}

/**
 * Import a bank's CSV statement (FINX-08). Lines already imported (same date, amount,
 * description and reference) are skipped, so importing the same file twice adds nothing; new
 * lines are matched to recorded transactions automatically (same amount, dates within 5 days).
 */
export async function importStatement(actor: Actor, input: { accountId: string; filename: string; csv: string; dayFirst?: boolean }) {
  requireFinanceManage(actor);
  if (input.csv.length > 2_000_000) throw new DomainError("The file is larger than 2 MB. Export a shorter date range.");
  const [a] = await db.select().from(finAccounts).where(eq(finAccounts.id, input.accountId));
  if (!a) throw new NotFoundError("Account not found.");
  const currency = a.currency as Currency;
  const parsed = parseStatementCsv(input.csv, { dayFirst: input.dayFirst ?? currency !== "USD", exponent: CURRENCIES[currency].exponent });
  if (!parsed.lines.length) {
    throw new DomainError(parsed.errors[0]?.message ?? "No lines found in that file.", { file: parsed.errors.slice(0, 3).map((e) => `Row ${e.row}: ${e.message}`) });
  }
  await syncLedgerSources(db);
  return db.transaction(async (tx) => {
    const [imp] = await tx.insert(finStatementImports).values({ accountId: a.id, filename: input.filename.slice(0, 200) || "statement.csv", importedBy: actor.employeeId }).returning();
    const inserted: { id: string; line: (typeof parsed.lines)[number] }[] = [];
    for (const line of parsed.lines) {
      const [row] = await tx
        .insert(finStatementLines)
        .values({ importId: imp.id, accountId: a.id, postedOn: line.postedOn, description: line.description, amountMinor: line.amountMinor, reference: line.reference, fingerprint: statementFingerprint(line) })
        .onConflictDoNothing()
        .returning({ id: finStatementLines.id });
      if (row) inserted.push({ id: row.id, line });
    }
    const pairs = matchStatement(
      inserted.map((x) => x.line),
      await bookEntries(tx, a.id),
    );
    for (const [idx, txnId] of pairs) await tx.update(finStatementLines).set({ status: "matched", transactionId: txnId }).where(eq(finStatementLines.id, inserted[idx].id));
    const duplicates = parsed.lines.length - inserted.length;
    await tx.update(finStatementImports).set({ lineCount: inserted.length, duplicateCount: duplicates }).where(eq(finStatementImports.id, imp.id));
    await audit(actor, "finance.statement.import", { type: "fin_account", id: a.id }, { lines: inserted.length, duplicates, matched: pairs.size, skipped: parsed.errors.length }, { tx });
    return { imported: inserted.length, duplicates, matched: pairs.size, unmatched: inserted.length - pairs.size, skipped: parsed.errors };
  });
}

/** Run matching again over every unmatched line of an account. */
export async function autoMatch(actor: Actor, accountId: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const lines = await tx.select().from(finStatementLines).where(and(eq(finStatementLines.accountId, accountId), eq(finStatementLines.status, "unmatched")));
    const pairs = matchStatement(
      lines.map((l) => ({ postedOn: l.postedOn, description: l.description, amountMinor: l.amountMinor, reference: l.reference })),
      await bookEntries(tx, accountId),
    );
    for (const [idx, txnId] of pairs) await tx.update(finStatementLines).set({ status: "matched", transactionId: txnId }).where(eq(finStatementLines.id, lines[idx].id));
    if (pairs.size) await audit(actor, "finance.statement.match", { type: "fin_account", id: accountId }, { matched: pairs.size }, { tx });
    return { matched: pairs.size };
  });
}

/** Pair one line with a recorded transaction by hand. Amounts must agree exactly. */
export async function matchLine(actor: Actor, lineId: string, transactionId: string) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(finStatementLines).where(eq(finStatementLines.id, lineId)).for("update");
    if (!l) throw new NotFoundError("Statement line not found.");
    const [t] = await tx.select().from(finTransactions).where(eq(finTransactions.id, transactionId));
    if (!t || t.deletedAt || t.accountId !== l.accountId) throw new DomainError("Choose a transaction on the same account.");
    const signed = t.direction === "in" ? t.amountMinor : -t.amountMinor;
    if (signed !== l.amountMinor) throw new DomainError("The amounts are different. Fix the transaction first, or record the difference.");
    const [taken] = await tx.select({ id: finStatementLines.id }).from(finStatementLines).where(eq(finStatementLines.transactionId, transactionId));
    if (taken && taken.id !== lineId) throw new ConflictError("That transaction is already matched to another statement line.");
    await tx.update(finStatementLines).set({ status: "matched", transactionId }).where(eq(finStatementLines.id, lineId));
    await audit(actor, "finance.statement.match", { type: "fin_statement_line", id: lineId }, {}, { tx });
  });
}

export async function setLineStatus(actor: Actor, lineId: string, status: "unmatched" | "ignored") {
  requireFinanceManage(actor);
  const [l] = await db.update(finStatementLines).set({ status, transactionId: null }).where(eq(finStatementLines.id, lineId)).returning({ id: finStatementLines.id });
  if (!l) throw new NotFoundError("Statement line not found.");
  await audit(actor, status === "ignored" ? "finance.statement.ignore" : "finance.statement.unmatch", { type: "fin_statement_line", id: lineId });
}

/** A line with no recorded transaction (a bank charge, interest): record it from the line and match it. */
export async function createFromLine(actor: Actor, input: { lineId: string; categoryId: string; description?: string | null }) {
  requireFinanceManage(actor);
  if (!isUuid(input.categoryId)) throw new DomainError("Please check the highlighted fields.", { categoryId: ["Choose a category for this line"] });
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(finStatementLines).where(eq(finStatementLines.id, input.lineId)).for("update");
    if (!l) throw new NotFoundError("Statement line not found.");
    if (l.status !== "unmatched") throw new ConflictError("This line is already dealt with.");
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, l.accountId));
    const [cat] = await tx.select().from(finCategories).where(eq(finCategories.id, input.categoryId));
    const kind = l.amountMinor > 0 ? "income" : "expense";
    if (!cat || cat.kind !== kind) throw new DomainError("Please check the highlighted fields.", { categoryId: [kind === "income" ? "Choose a money-in category" : "Choose a money-out category"] });
    const currency = a.currency as Currency;
    const amount = money(Math.abs(l.amountMinor), currency);
    const rate = await rateFor(tx, currency, l.postedOn);
    const [row] = await tx
      .insert(finTransactions)
      .values({ accountId: a.id, direction: l.amountMinor > 0 ? "in" : "out", kind, amountMinor: amount.amount, currency, usdAmountMinor: usdOf(amount, rate, await reportingCurrency()).amount, fxRate: rate, occurredOn: l.postedOn, description: input.description?.trim() || l.description, categoryId: cat.id, source: "statement", sourceId: l.id, createdBy: actor.employeeId, updatedBy: actor.employeeId })
      .returning();
    await recordHistory(tx, actor.employeeId, row.id, "created", null, row);
    await tx.update(finStatementLines).set({ status: "created", transactionId: row.id }).where(eq(finStatementLines.id, l.id));
    await audit(actor, "finance.statement.create", { type: "fin_statement_line", id: l.id }, { kind }, { tx });
    return { id: row.id };
  });
}

/**
 * A deposit that pays an open invoice, or a withdrawal that pays a bill: record it as that
 * payment (dated the day the bank posted it, into this account) and match the line to it in
 * one step, so the money is counted once, against the invoice, and not again as other income.
 * The line's amount must equal what is still owed; the invoice's and bill's own payment rules
 * (open, same currency, active account) still apply.
 */
export async function recordLineAsPayment(actor: Actor, input: { lineId: string; kind: "invoice" | "bill"; documentId: string }) {
  requireFinanceManage(actor);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(finStatementLines).where(eq(finStatementLines.id, input.lineId)).for("update");
    if (!l) throw new NotFoundError("Statement line not found.");
    if (l.status !== "unmatched") throw new ConflictError("This line is already dealt with.");
    if (input.kind === "invoice" ? l.amountMinor <= 0 : l.amountMinor >= 0) {
      throw new DomainError(input.kind === "invoice" ? "Only money coming in can pay an invoice." : "Only money going out can pay a bill.");
    }
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, l.accountId));
    const currency = a.currency as Currency;
    const doc = (await openDocuments(tx, currency)).find((d) => d.kind === input.kind && d.id === input.documentId);
    if (!doc) throw new ConflictError(input.kind === "invoice" ? "That invoice is no longer open in this account's currency." : "That bill is no longer unpaid in this account's currency.");
    if (doc.leftMinor !== Math.abs(l.amountMinor)) {
      throw new DomainError(`The line is ${fmt(Math.abs(l.amountMinor), currency)} but ${fmt(doc.leftMinor, currency)} is still owed. Record the payment on the ${input.kind} instead.`);
    }
    const paid =
      input.kind === "invoice"
        ? await recordInvoicePayment(actor, { invoiceId: doc.id, accountId: a.id, amount: toMajorString(money(doc.leftMinor, currency)), receivedOn: l.postedOn }, tx)
        : await payBill(actor, { billId: doc.id, accountId: a.id, paidOn: l.postedOn }, tx);
    await tx.update(finStatementLines).set({ status: "matched", transactionId: paid.id }).where(eq(finStatementLines.id, l.id));
    await audit(actor, "finance.statement.match", { type: "fin_statement_line", id: l.id }, { as: input.kind }, { tx });
    return { id: paid.id, label: doc.label };
  });
}

/**
 * Confirm the account agrees with the bank through a date (FINX-08). The book balance on that
 * date must equal the statement balance typed from the bank, and no statement line on or before
 * it may be unmatched; matched transactions on or before it are marked reconciled.
 */
export async function reconcileAccount(actor: Actor, input: { accountId: string; through: string; statementBalance: string }) {
  requireFinanceManage(actor);
  const through = requireDate(input.through, "through");
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(finAccounts).where(eq(finAccounts.id, input.accountId)).for("update");
    if (!a) throw new NotFoundError("Account not found.");
    const currency = a.currency as Currency;
    const raw = (input.statementBalance ?? "").replace(/,/g, "").trim();
    const neg = raw.startsWith("-");
    const digits = neg ? raw.slice(1) : raw;
    if (!/^\d+(\.\d{1,2})?$/.test(digits)) throw new DomainError("Please check the highlighted fields.", { statementBalance: ["Enter the closing balance shown on the statement"] });
    const [w, f = ""] = digits.split(".");
    const statement = (Number(w) * 100 + Number(f.padEnd(2, "0"))) * (neg ? -1 : 1);
    const [{ book }] = await tx
      .select({ book: sql<string>`coalesce(sum(case when ${finTransactions.direction} = 'in' then ${finTransactions.amountMinor} else -${finTransactions.amountMinor} end), 0)::text` })
      .from(finTransactions)
      .where(and(eq(finTransactions.accountId, a.id), isNull(finTransactions.deletedAt), lte(finTransactions.occurredOn, through)));
    const bookBalance = a.openingBalanceMinor + Number(book);
    const [{ unmatched }] = await tx.select({ unmatched: sql<number>`count(*)::int` }).from(finStatementLines).where(and(eq(finStatementLines.accountId, a.id), eq(finStatementLines.status, "unmatched"), lte(finStatementLines.postedOn, through)));
    if (unmatched > 0) throw new DomainError(`${unmatched} statement ${unmatched === 1 ? "line is" : "lines are"} still unmatched on or before that date. Match, record or ignore ${unmatched === 1 ? "it" : "them"} first.`);
    if (bookBalance !== statement) {
      const diff = statement - bookBalance;
      throw new DomainError(`The statement says ${fmt(statement, currency)} but the cash book says ${fmt(bookBalance, currency)} on that date: a difference of ${fmt(diff, currency)}. Find the missing or wrong transaction first.`, { statementBalance: ["Does not agree with the cash book"] });
    }
    const matched = await tx.select({ id: finStatementLines.transactionId }).from(finStatementLines).where(and(eq(finStatementLines.accountId, a.id), inArray(finStatementLines.status, ["matched", "created"]), lte(finStatementLines.postedOn, through)));
    const ids = matched.map((m) => m.id).filter((x): x is string => Boolean(x));
    if (ids.length) await tx.update(finTransactions).set({ reconciledAt: new Date() }).where(and(inArray(finTransactions.id, ids), isNull(finTransactions.reconciledAt)));
    await tx.update(finAccounts).set({ reconciledThrough: through, reconciledBalanceMinor: statement }).where(eq(finAccounts.id, a.id));
    await audit(actor, "finance.account.reconcile", { type: "fin_account", id: a.id }, { through }, { tx });
    return { through, balance: statement };
  });
}

function fmt(minor: number, currency: Currency) {
  const sign = minor < 0 ? "−" : "";
  return `${sign}${currency} ${(Math.abs(minor) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

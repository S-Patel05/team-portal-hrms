"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, FileClock, History, MoreHorizontal, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { CURRENCY_CODES, fromMajor, ratio, type Currency } from "@/platform/money";
import type { ActionResult } from "@/platform/http/result";
import { useDrawerSide } from "@/modules/payroll/components/form-kit";
import type { LedgerLookups, TxnHistoryRow, TxnRow } from "../ledger";
import type { BillRow, InvoiceRow, RetainerRow } from "../receivables";
import type { PaymentSuggestion, StatementLineRow } from "../statements";
import {
  recordLineAsPaymentAction,
  archiveAccountAction,
  attachmentUrlAction,
  autoMatchAction,
  createFromLineAction,
  createInvoiceAction,
  deleteTransactionAction,
  generateRetainerInvoicesAction,
  importStatementAction,
  matchLineAction,
  payBillAction,
  reconcileAccountAction,
  recordPaymentAction,
  recordTransactionAction,
  recordTransferAction,
  reopenInvoiceAction,
  restoreTransactionAction,
  saveAccountAction,
  saveBillAction,
  saveFinCategoryAction,
  saveRetainerAction,
  setLineStatusAction,
  setPayrollAccountsAction,
  setRetainerStatusAction,
  transactionHistoryAction,
  updateTransactionAction,
  voidBillAction,
  voidInvoiceAction,
  writeOffInvoiceAction,
} from "../ledger-actions";
import { FormSheet, type Field, type FieldOption } from "./form-sheet";
import { financeToday } from "../books-tz";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";

/** Today in the books zone (the company's primary time zone) and the company currencies. */
function useBooks() {
  const region = useRegion();
  return { today: () => financeToday(region.defaultTimezone), base: region.baseCurrency, payout: payoutCurrencyOf(region) };
}
import { cn } from "@/lib/utils";

const currencyOptions: FieldOption[] = CURRENCY_CODES.map((c) => ({ value: c, label: c }));
const toMajor = (minor: number) => (minor / 100).toFixed(2);

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = <T,>(fn: () => Promise<ActionResult<T>>, ok?: string | ((d: T) => string), after?: (d: T) => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      if (ok) toast.success(typeof ok === "function" ? ok(r.data) : ok);
      after?.(r.data);
      router.refresh();
    });
  return { run, pending };
}

const accountOptions = (l: LedgerLookups, currency?: string) => l.accounts.filter((a) => !a.archived && (!currency || a.currency === currency)).map((a) => ({ value: a.id, label: a.name, hint: a.currency }));
const projectOptions = (l: LedgerLookups) => (v: Record<string, string>) => l.projects.filter((p) => !v.clientId || p.clientId === v.clientId).map((p) => ({ value: p.id, label: p.name, hint: p.hint }));
const clientOptions = (l: LedgerLookups) => l.clients.map((c) => ({ value: c.id, label: c.name }));

function tagFields(l: LedgerLookups): Field[] {
  return [
    { kind: "select", name: "clientId", label: "Client", none: "No client", options: clientOptions(l), half: true, onChange: () => ({ projectId: "" }) },
    { kind: "select", name: "projectId", label: "Project", none: "No project", options: projectOptions(l), half: true },
  ];
}

function rateHint(l: LedgerLookups, payout: string, base: string) {
  return (v: Record<string, string>) => {
    const a = l.accounts.find((x) => x.id === v.accountId);
    if (!a || a.currency === base) return undefined;
    return a.currency === payout ? "Leave empty to use the latest payroll rate." : `${a.currency} per 1 ${base}. Leave empty to reuse the last rate recorded.`;
  };
}

// ============================================================ new money in / out / transfer

export type EntryKind = "income" | "expense" | "transfer";

function entryFields(l: LedgerLookups, kind: "income" | "expense", payout: string, base: string): Field[] {
  return [
    { kind: "hidden", name: "kind", value: kind },
    { kind: "select", name: "accountId", label: kind === "income" ? "Into account" : "From account", options: accountOptions(l), required: true, requiredMessage: kind === "income" ? "Choose the account the money went into" : "Choose the account the money came out of" },
    { kind: "amount", name: "amount", label: "Amount", required: true, half: true, hint: (v) => (l.accounts.find((a) => a.id === v.accountId)?.currency ? `In ${l.accounts.find((a) => a.id === v.accountId)?.currency}, the account's currency` : undefined) },
    { kind: "date", name: "occurredOn", label: "Date", required: true, half: true },
    { kind: "text", name: "description", label: "What was it?", required: true, requiredMessage: "Describe it in a few words", placeholder: kind === "income" ? "Interest for October" : "Domain renewal" },
    { kind: "text", name: "counterparty", label: kind === "income" ? "Received from" : "Paid to", optional: true, half: true },
    { kind: "select", name: "categoryId", label: "Category", options: (kind === "income" ? l.incomeCategories : l.expenseCategories).map((c) => ({ value: c.id, label: c.name })), half: true, none: "No category yet" },
    ...tagFields(l),
    { kind: "amount", name: "fxRate", label: `Rate per ${base}`, optional: true, hint: rateHint(l, payout, base), showIf: (v) => Boolean(v.accountId) && l.accounts.find((a) => a.id === v.accountId)?.currency !== base },
    { kind: "file", name: "attachment", label: "Receipt or invoice", optional: true, accept: "application/pdf,image/png,image/jpeg,image/webp", hint: "PDF or image, up to 10 MB. Kept as evidence; it cannot be replaced." },
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
}

function transferFields(l: LedgerLookups): Field[] {
  return [
    { kind: "select", name: "fromAccountId", label: "From", options: accountOptions(l), required: true, half: true },
    { kind: "select", name: "toAccountId", label: "To", options: accountOptions(l), required: true, half: true },
    { kind: "amount", name: "sent", label: "Amount sent", required: true, half: true, hint: (v) => cur(l, v.fromAccountId) && `In ${cur(l, v.fromAccountId)}` },
    { kind: "amount", name: "fee", label: "Fee charged", optional: true, half: true, hint: "Paid on top by the sender" },
    { kind: "amount", name: "received", label: "Amount received", half: true, showIf: (v) => Boolean(v.fromAccountId && v.toAccountId) && cur(l, v.fromAccountId) !== cur(l, v.toAccountId), hint: (v) => `In ${cur(l, v.toAccountId)}, as on the bank's confirmation` },
    { kind: "date", name: "sentOn", label: "Sent on", required: true, half: true },
    { kind: "date", name: "receivedOn", label: "Arrived on", optional: true, half: true },
    { kind: "text", name: "description", label: "Description", optional: true, placeholder: "Office running money to the branch" },
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
}

function cur(l: LedgerLookups, id?: string) {
  return l.accounts.find((a) => a.id === id)?.currency;
}

function TransferPreview({ l, v }: { l: LedgerLookups; v: Record<string, string> }) {
  const from = cur(l, v.fromAccountId);
  const to = cur(l, v.toAccountId);
  if (!from || !to || from === to) return null;
  let rate: string | null = null;
  try {
    const sent = fromMajor((v.sent ?? "").replace(/,/g, ""), from);
    const fee = v.fee ? fromMajor(v.fee.replace(/,/g, ""), from) : fromMajor("0", from);
    const received = fromMajor((v.received ?? "").replace(/,/g, ""), to);
    rate = ratio(received, { amount: sent.amount + fee.amount, currency: from }, 4);
  } catch {
    rate = null;
  }
  if (!rate) return <p className="text-cell text-ink-muted">Enter the amount sent and what arrived to see the effective rate.</p>;
  return (
    <p className="rounded-md bg-slab-2 px-3 py-2 text-cell text-ink">
      Effective rate <span className="tabular font-semibold">{rate}</span> {to} per {from}, fee included. It is worked out from what arrived, never typed.
    </p>
  );
}

/**
 * ⌘K deep links: `?new=income|expense|transfer|invoice` opens that form once, then the
 * param is dropped so the same palette action works again from the same page.
 */
function useNewParam<K extends string>(kinds: readonly K[], onOpen: (kind: K) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const asked = params.get("new");
  useEffect(() => {
    if (!asked || !(kinds as readonly string[]).includes(asked)) return;
    onOpen(asked as K);
    const next = new URLSearchParams(params.toString());
    next.delete("new");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    // Only a new `?new=` value should open a form; the callbacks are stable enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
}

const ENTRY_KINDS = ["income", "expense", "transfer"] as const satisfies readonly EntryKind[];
const INVOICE_KINDS = ["invoice"] as const;

export function NewEntryButtons({ lookups, compact, mobileNode = true }: { lookups: LedgerLookups; compact?: boolean; mobileNode?: boolean }) {
  const { today, payout, base } = useBooks();
  const [open, setOpen] = useState<EntryKind | null>(null);
  useNewParam(ENTRY_KINDS, setOpen);
  useMobileNode(mobileNode ? { label: "Money out", icon: ArrowUpRight, onSelect: () => setOpen("expense") } : null);
  const init = { occurredOn: today(), sentOn: today() };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size={compact ? "sm" : "default"} onClick={() => setOpen("income")}>
          <ArrowDownLeft data-icon="inline-start" aria-hidden />
          Money in
        </Button>
        <Button variant="outline" size={compact ? "sm" : "default"} onClick={() => setOpen("transfer")}>
          <ArrowLeftRight data-icon="inline-start" aria-hidden />
          Transfer
        </Button>
        <Button variant="node" size={compact ? "sm" : "default"} className={mobileNode ? "max-md:hidden" : undefined} onClick={() => setOpen("expense")}>
          <ArrowUpRight data-icon="inline-start" aria-hidden />
          Money out
        </Button>
      </div>
      <FormSheet
        open={open === "income" || open === "expense"}
        onOpenChange={(o) => !o && setOpen(null)}
        title={open === "income" ? "Record money in" : "Record money out"}
        description={open === "income" ? "Client payments are recorded on their invoice. Use this for anything else coming in." : "Bills and payroll post on their own. Use this for anything else going out."}
        fields={entryFields(lookups, open === "income" ? "income" : "expense", payout, base)}
        initial={init}
        action={recordTransactionAction}
        submitLabel={open === "income" ? "Record money in" : "Record money out"}
        success="Recorded in the cash book"
      />
      <FormSheet
        open={open === "transfer"}
        onOpenChange={(o) => !o && setOpen(null)}
        title="Move money between accounts"
        description="Both sides are recorded together. A fee becomes its own line under Bank and transfer fees."
        fields={transferFields(lookups)}
        initial={init}
        action={recordTransferAction}
        submitLabel="Record transfer"
        success="Transfer recorded"
        aside={(v) => <TransferPreview l={lookups} v={v} />}
      />
    </>
  );
}

// ============================================================ one transaction

const ACTION_WORD: Record<string, string> = { created: "Recorded", updated: "Changed", deleted: "Deleted", restored: "Restored", synced: "Updated from its source" };

export function TransactionActions({ t, lookups }: { t: TxnRow; lookups: LedgerLookups }) {
  const [edit, setEdit] = useState(false);
  const [history, setHistory] = useState<TxnHistoryRow[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { run, pending } = useRun();
  const side = useDrawerSide();
  const manual = (t.source === "manual" || t.source === "statement") && t.kind !== "transfer";
  const linked = t.source.startsWith("payroll") || t.source === "expense";
  const kind = t.direction === "in" ? "income" : "expense";
  const fields: Field[] = [
    { kind: "hidden", name: "id", value: t.id },
    ...(manual
      ? ([
          { kind: "select", name: "accountId", label: "Account", options: accountOptions(lookups), required: true },
          { kind: "amount", name: "amount", label: "Amount", required: true, half: true },
          { kind: "date", name: "occurredOn", label: "Date", required: true, half: true },
          { kind: "text", name: "description", label: "What was it?", required: true, requiredMessage: "Describe it in a few words" },
          { kind: "text", name: "counterparty", label: kind === "income" ? "Received from" : "Paid to", optional: true },
        ] as Field[])
      : []),
    ...(t.kind !== "transfer"
      ? ([
          { kind: "select", name: "categoryId", label: "Category", options: (kind === "income" ? lookups.incomeCategories : lookups.expenseCategories).map((c) => ({ value: c.id, label: c.name })), none: "No category" },
          ...tagFields(lookups),
        ] as Field[])
      : []),
    ...(!t.hasAttachment ? ([{ kind: "file", name: "attachment", label: "Attach a receipt or invoice", optional: true, accept: "application/pdf,image/png,image/jpeg,image/webp" }] as Field[]) : []),
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
  const initial = { accountId: t.accountId, amount: toMajor(t.amount), occurredOn: t.occurredOn, description: t.description, counterparty: t.counterparty ?? "", categoryId: t.categoryId ?? "", clientId: t.clientId ?? "", projectId: t.projectId ?? "", notes: t.notes ?? "" };
  const del = () =>
    run(
      () => deleteTransactionAction({ id: t.id }),
      undefined,
      () =>
        toast.success(t.kind === "transfer" ? "Transfer deleted (both sides)" : "Transaction deleted", {
          action: { label: "Undo", onClick: () => run(() => restoreTransactionAction({ id: t.id }), "Restored") },
          duration: 8000,
        }),
    );
  if (t.deleted) {
    return (
      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => restoreTransactionAction({ id: t.id }), "Restored")}>
        Restore
      </Button>
    );
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="quiet" className="coarse:size-11" aria-label={`Actions for ${t.description}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => setEdit(true)}>
            <Pencil aria-hidden /> {manual ? "Edit" : "Edit category, tags and notes"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run(() => transactionHistoryAction({ id: t.id }), undefined, (h) => setHistory(h))}>
            <History aria-hidden /> History of changes
          </DropdownMenuItem>
          {t.hasAttachment && (
            <DropdownMenuItem onSelect={() => run(() => attachmentUrlAction({ id: t.id }), undefined, (d) => window.open(d.url, "_blank", "noopener"))}>
              <Paperclip aria-hidden /> Open attachment
            </DropdownMenuItem>
          )}
          {!linked && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setConfirm(true)}>
                <Trash2 aria-hidden /> Delete{t.kind === "transfer" ? " transfer" : ""}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t.kind === "transfer" ? "Delete this transfer?" : "Delete this transaction?"}
        description={t.kind === "transfer" ? "Both sides and any fee line are removed from the balances. You can undo this right after, or restore it later from Deleted." : t.invoiceId ? "The invoice goes back to unpaid by this amount. You can undo this right after." : "It is removed from balances and reports. You can undo this right after, or restore it later from Deleted."}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          setConfirm(false);
          del();
        }}
      />
      <FormSheet
        open={edit}
        onOpenChange={setEdit}
        title={manual ? "Edit transaction" : "Edit category, tags and notes"}
        description={linked ? (t.source === "expense" ? "The amount, account and date come from Expenses; change them there." : "The amount, account and date come from the payroll run; change them there.") : "Every change is kept in the history."}
        fields={fields}
        initial={initial}
        action={updateTransactionAction}
        submitLabel="Save changes"
        success="Saved"
      />
      <Sheet open={history !== null} onOpenChange={(o) => !o && setHistory(null)}>
        <SheetContent side={side} className={side === "bottom" ? "h-[70dvh]" : "w-full sm:max-w-md"}>
          <SheetHeader className="border-b border-line">
            <SheetTitle>History of changes</SheetTitle>
            <SheetDescription>{t.description}</SheetDescription>
          </SheetHeader>
          <ol className="space-y-4 overflow-y-auto px-5 py-5">
            {(history ?? []).map((h) => (
              <li key={h.id} className="flex gap-3">
                <FileClock className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden />
                <div className="min-w-0 text-cell">
                  <p className="text-ink">
                    <span className="font-medium">{ACTION_WORD[h.action] ?? h.action}</span>
                    {h.by ? ` by ${h.by}` : " automatically"}
                  </p>
                  <p className="text-ink-muted">{new Date(h.at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</p>
                  {h.changes.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {h.changes.map((c) => (
                        <li key={c.field} className="text-ink-2">
                          {c.field}: <span className="line-through decoration-ink-muted">{c.before}</span> → {c.after}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </SheetContent>
      </Sheet>
    </>
  );
}

// ============================================================ accounts

export interface AccountDraft {
  id: string;
  name: string;
  kind: string;
  currency: string;
  institution: string | null;
  country: string | null;
  last4: string | null;
  openingBalance: number;
  openingDate: string;
  notes: string | null;
  archived: boolean;
}

function accountFields(existing?: AccountDraft): Field[] {
  return [
    ...(existing ? ([{ kind: "hidden", name: "id", value: existing.id }] as Field[]) : []),
    { kind: "text", name: "name", label: "Name", required: true, placeholder: "Main operating account, City Bank" },
    { kind: "select", name: "kind", label: "Type", required: true, half: true, options: [
      { value: "bank", label: "Bank account" },
      { value: "wallet", label: "Online wallet (Wise, Payoneer, PayPal)" },
      { value: "card", label: "Company card" },
      { value: "cash", label: "Cash" },
    ] },
    { kind: "select", name: "currency", label: "Currency", required: true, half: true, options: currencyOptions },
    { kind: "text", name: "institution", label: "Bank or provider", optional: true, half: true },
    { kind: "text", name: "country", label: "Country", optional: true, half: true },
    { kind: "text", name: "last4", label: "Last four digits", optional: true, half: true, hint: "Never the full account number" },
    { kind: "amount", name: "openingBalance", label: "Opening balance", half: true, hint: "What it held on the opening date" },
    { kind: "date", name: "openingDate", label: "Opening date", required: true, half: true },
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
}

export function AddAccountButton() {
  const { today, base } = useBooks();
  const [open, setOpen] = useState(false);
  useMobileNode({ label: "Add account", icon: Plus, onSelect: () => setOpen(true) });
  return (
    <>
      <Button variant="node" className="max-md:hidden" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" aria-hidden />
        Add account
      </Button>
      <FormSheet open={open} onOpenChange={setOpen} title="Add an account" description="A bank account, wallet, card or cash box the company holds money in." fields={accountFields()} initial={{ currency: base, kind: "bank", openingDate: today(), openingBalance: "0.00" }} action={saveAccountAction} submitLabel="Add account" success="Account added" />
    </>
  );
}

export function AccountMenu({ a }: { a: AccountDraft }) {
  const [open, setOpen] = useState(false);
  const { run, pending } = useRun();
  return (
    <>
      <div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Edit
        </Button>
        <Button size="sm" variant="quiet" disabled={pending} onClick={() => run(() => archiveAccountAction({ id: a.id, archived: !a.archived }), a.archived ? "Account restored" : "Account archived. Its history stays in reports.")}>
          {a.archived ? "Restore" : "Archive"}
        </Button>
      </div>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title={`Edit ${a.name}`}
        fields={accountFields(a)}
        initial={{ name: a.name, kind: a.kind, currency: a.currency, institution: a.institution ?? "", country: a.country ?? "", last4: a.last4 ?? "", openingBalance: toMajor(a.openingBalance), openingDate: a.openingDate, notes: a.notes ?? "" }}
        action={saveAccountAction}
        submitLabel="Save changes"
        success="Saved"
      />
    </>
  );
}

// ============================================================ invoices

export function NewInvoiceButton({ lookups }: { lookups: LedgerLookups }) {
  const { today, base } = useBooks();
  const [open, setOpen] = useState(false);
  useNewParam(INVOICE_KINDS, () => setOpen(true));
  useMobileNode({ label: "New invoice", icon: Plus, onSelect: () => setOpen(true) });
  const fields: Field[] = [
    { kind: "select", name: "kind", label: "Type", required: true, options: [
      { value: "one_off", label: "Project (one-off)" },
      { value: "milestone", label: "Milestone from a proposal" },
      { value: "retainer", label: "Retainer (one extra period)" },
    ] },
    { kind: "select", name: "clientId", label: "Client", required: true, options: clientOptions(lookups), onChange: () => ({ projectId: "", proposalId: "" }) },
    { kind: "select", name: "proposalId", label: "Proposal", options: (v) => lookups.proposals.filter((p) => !v.clientId || p.clientId === v.clientId).map((p) => ({ value: p.id, label: p.name, hint: p.hint })), none: "No proposal", showIf: (v) => v.kind === "milestone", hint: "The milestone is billed against this proposal's project." },
    { kind: "select", name: "projectId", label: "Project", options: projectOptions(lookups), none: "No project" },
    { kind: "text", name: "title", label: "What it is for", required: true, placeholder: "Milestone 2: build" },
    { kind: "amount", name: "amount", label: "Amount", required: true, half: true },
    { kind: "select", name: "currency", label: "Currency", required: true, half: true, options: currencyOptions },
    { kind: "date", name: "issuedOn", label: "Invoice date", required: true, half: true },
    { kind: "date", name: "dueOn", label: "Due", optional: true, half: true, hint: "15 days after the invoice date if empty" },
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
  return (
    <>
      <Button variant="node" className="max-md:hidden" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" aria-hidden />
        New invoice
      </Button>
      <FormSheet open={open} onOpenChange={setOpen} title="New invoice" description="Retainer invoices are created automatically each period. Use this for projects, milestones and extras." fields={fields} initial={{ kind: "one_off", currency: base, issuedOn: today() }} action={createInvoiceAction} submitLabel="Create invoice" success="Invoice created" />
    </>
  );
}

export function InvoiceActions({ i, lookups }: { i: InvoiceRow; lookups: LedgerLookups }) {
  const { today } = useBooks();
  const [pay, setPay] = useState(false);
  const [writeOff, setWriteOff] = useState(false);
  const [voidIt, setVoidIt] = useState(false);
  const { run, pending } = useRun();
  if (i.status === "written_off" || i.status === "void") {
    return (
      <Button size="sm" variant="quiet" disabled={pending} onClick={() => run(() => reopenInvoiceAction({ id: i.id }), "Invoice reopened")}>
        Reopen
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-1">
      {i.balance > 0 && (
        <Button size="sm" variant="outline" onClick={() => setPay(true)} aria-label={`Payment received for ${i.number}`}>
          Payment
        </Button>
      )}
      {i.balance > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="quiet" className="coarse:size-11" aria-label={`More for ${i.number}`}>
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setWriteOff(true)}>Write off what is left</DropdownMenuItem>
            {i.paid === 0 && (
              <DropdownMenuItem variant="destructive" onSelect={() => setVoidIt(true)}>
                Cancel invoice
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <FormSheet
        open={pay}
        onOpenChange={setPay}
        title={`Payment for ${i.number}`}
        description={
          i.bankDuplicate ? (
            <span className="block space-y-3">
              <span className="block">{`${i.clientName} · ${i.title}. ${i.currency} ${toMajor(i.balance)} is left to pay.`}</span>
              <span role="note" className="block rounded-md border border-[color-mix(in_oklab,var(--wait-solid)_35%,transparent)] bg-wait-bg px-3 py-2.5 text-cell text-ink">
                {`Check first: a deposit of exactly ${i.currency} ${toMajor(i.balance)} on ${dayLabel(i.bankDuplicate.postedOn)} ("${i.bankDuplicate.description}", ${i.bankDuplicate.accountName}) is already in the cash book as other income. If that was this payment, recording it here counts the money twice. Delete that entry instead: its bank line then offers to record it as this invoice's payment.`}
              </span>
            </span>
          ) : (
            `${i.clientName} · ${i.title}. ${i.currency} ${toMajor(i.balance)} is left to pay.`
          )
        }
        fields={[
          { kind: "hidden", name: "invoiceId", value: i.id },
          { kind: "select", name: "accountId", label: "Received into", required: true, requiredMessage: "Choose the account the money went into", options: accountOptions(lookups, i.currency), hint: `Only ${i.currency} accounts are listed` },
          { kind: "amount", name: "amount", label: "Amount received", required: true, half: true },
          { kind: "date", name: "receivedOn", label: "Received on", required: true, half: true },
          { kind: "textarea", name: "notes", label: "Notes", optional: true },
        ]}
        initial={{ amount: toMajor(i.balance), receivedOn: today() }}
        action={recordPaymentAction}
        submitLabel="Record payment"
        success="Payment recorded"
      />
      <FormSheet
        open={writeOff}
        onOpenChange={setWriteOff}
        title={`Write off ${i.number}?`}
        description={`${i.currency} ${toMajor(i.balance)} will no longer be expected from ${i.clientName}. You can reopen it later.`}
        fields={[
          { kind: "hidden", name: "invoiceId", value: i.id },
          { kind: "textarea", name: "reason", label: "Why it will not be paid", required: true },
        ]}
        action={writeOffInvoiceAction}
        submitLabel="Write off"
        success="Written off"
      />
      <ConfirmDialog
        open={voidIt}
        onOpenChange={setVoidIt}
        title={`Cancel ${i.number}?`}
        description="Use this for an invoice sent by mistake. It stays in the list as cancelled; nothing is owed."
        confirmLabel="Cancel invoice"
        destructive
        onConfirm={() => {
          setVoidIt(false);
          run(() => voidInvoiceAction({ id: i.id }), "Invoice cancelled");
        }}
      />
    </div>
  );
}

// ============================================================ retainers

function retainerFields(l: LedgerLookups, id?: string): Field[] {
  return [
    ...(id ? ([{ kind: "hidden", name: "id", value: id }] as Field[]) : []),
    { kind: "select", name: "clientId", label: "Client", required: true, options: clientOptions(l), onChange: () => ({ projectId: "" }) },
    { kind: "select", name: "projectId", label: "Project", options: projectOptions(l), none: "No project" },
    { kind: "text", name: "title", label: "What it covers", required: true, placeholder: "Platform care and improvements" },
    { kind: "amount", name: "amount", label: "Amount each period", required: true, half: true },
    { kind: "select", name: "currency", label: "Currency", required: true, half: true, options: currencyOptions },
    { kind: "select", name: "cadence", label: "Billed", required: true, half: true, options: [
      { value: "monthly", label: "Every month" },
      { value: "quarterly", label: "Every quarter" },
      { value: "annual", label: "Every year" },
    ] },
    { kind: "number", name: "paymentTermsDays", label: "Days to pay", half: true, hint: "After each invoice date" },
    { kind: "date", name: "startOn", label: "Starts", required: true, half: true, hint: "The first invoice is dated this day" },
    { kind: "date", name: "endOn", label: "Ends", optional: true, half: true },
    { kind: "number", name: "renewalNoticeDays", label: "Remind me before it ends (days)", half: true },
    { kind: "textarea", name: "notes", label: "Notes", optional: true },
  ];
}

export function NewRetainerButton({ lookups }: { lookups: LedgerLookups }) {
  const { today, base } = useBooks();
  const [open, setOpen] = useState(false);
  const { run, pending } = useRun();
  useMobileNode({ label: "New retainer", icon: Plus, onSelect: () => setOpen(true) });
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={pending} onClick={() => run(() => generateRetainerInvoicesAction({}), (d) => (d.created ? `${d.created} ${d.created === 1 ? "invoice" : "invoices"} created` : "Every period that has started is already invoiced"))}>
        Create due invoices now
      </Button>
      <Button variant="node" className="max-md:hidden" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" aria-hidden />
        New retainer
      </Button>
      <FormSheet open={open} onOpenChange={setOpen} title="New retainer" description="An invoice is created automatically at the start of every period." fields={retainerFields(lookups)} initial={{ currency: base, cadence: "monthly", startOn: today(), paymentTermsDays: "15", renewalNoticeDays: "30" }} action={saveRetainerAction} submitLabel="Add retainer" success="Retainer added" />
    </div>
  );
}

export function RetainerActions({ r, lookups }: { r: RetainerRow; lookups: LedgerLookups }) {
  const [open, setOpen] = useState(false);
  const [end, setEnd] = useState(false);
  const { run, pending } = useRun();
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Edit
      </Button>
      {r.status !== "ended" && (
        <Button size="sm" variant="quiet" disabled={pending} onClick={() => run(() => setRetainerStatusAction({ id: r.id, status: r.status === "active" ? "paused" : "active" }), r.status === "active" ? "Paused. No invoices until you resume it." : "Resumed")}>
          {r.status === "active" ? "Pause" : "Resume"}
        </Button>
      )}
      {r.status !== "ended" && (
        <Button size="sm" variant="quiet" onClick={() => setEnd(true)}>
          End
        </Button>
      )}
      <ConfirmDialog
        open={end}
        onOpenChange={setEnd}
        title={`End ${r.clientName}'s retainer?`}
        description="No further invoices are created. Invoices already sent stay as they are."
        confirmLabel="End retainer"
        destructive
        onConfirm={() => {
          setEnd(false);
          run(() => setRetainerStatusAction({ id: r.id, status: "ended" }), "Retainer ended");
        }}
      />
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title={`Edit ${r.clientName}'s retainer`}
        description="Changes apply to invoices created from now on."
        fields={retainerFields(lookups, r.id)}
        initial={{ clientId: r.clientId, projectId: r.projectId ?? "", title: r.title, amount: toMajor(r.amount), currency: r.currency, cadence: r.cadence, startOn: r.startOn, endOn: r.endOn ?? "", paymentTermsDays: String(r.paymentTermsDays), renewalNoticeDays: String(r.renewalNoticeDays), notes: r.notes ?? "" }}
        action={saveRetainerAction}
        submitLabel="Save changes"
        success="Saved"
      />
    </div>
  );
}

// ============================================================ bills

function billFields(l: LedgerLookups): Field[] {
  return [
    { kind: "text", name: "payee", label: "Pay to", required: true, placeholder: "Riaz Ahmad & Co." },
    { kind: "select", name: "vendorId", label: "Vendor", none: "Not a listed vendor", options: l.vendors.map((x) => ({ value: x.id, label: x.name })) },
    { kind: "text", name: "description", label: "What it is for", required: true },
    { kind: "select", name: "categoryId", label: "Category", required: true, options: l.expenseCategories.map((c) => ({ value: c.id, label: c.name })) },
    { kind: "amount", name: "amount", label: "Amount", required: true, half: true },
    { kind: "select", name: "currency", label: "Currency", required: true, half: true, options: currencyOptions },
    { kind: "date", name: "billDate", label: "Bill date", required: true, half: true },
    { kind: "date", name: "dueOn", label: "Due", required: true, half: true },
    ...tagFields(l),
    { kind: "textarea", name: "notes", label: "Notes and tax", optional: true, placeholder: "Includes 16% Punjab sales tax" },
  ];
}

export function NewBillButton({ lookups }: { lookups: LedgerLookups }) {
  const { today, payout } = useBooks();
  const [open, setOpen] = useState(false);
  useMobileNode({ label: "New bill", icon: Plus, onSelect: () => setOpen(true) });
  return (
    <>
      <Button variant="node" className="max-md:hidden" onClick={() => setOpen(true)}>
        <Plus data-icon="inline-start" aria-hidden />
        New bill
      </Button>
      <FormSheet open={open} onOpenChange={setOpen} title="New bill to pay" description="Something the company owes, with a due date. Paying it records the money out." fields={billFields(lookups)} initial={{ currency: payout, billDate: today() }} action={saveBillAction} submitLabel="Add bill" success="Bill added" />
    </>
  );
}

export function BillActions({ b, lookups }: { b: BillRow; lookups: LedgerLookups }) {
  const { today } = useBooks();
  const [pay, setPay] = useState(false);
  const [cancel, setCancel] = useState(false);
  const { run } = useRun();
  if (b.status !== "open") return null;
  return (
    <div className="flex items-center gap-1">
      <Button size="sm" variant={b.overdue ? "node" : "outline"} onClick={() => setPay(true)}>
        Pay
      </Button>
      <Button size="sm" variant="quiet" onClick={() => setCancel(true)}>
        Cancel
      </Button>
      <FormSheet
        open={pay}
        onOpenChange={setPay}
        title={`Pay ${b.payee}`}
        description={`${b.description} · ${b.currency} ${toMajor(b.amount - b.paid)}`}
        fields={[
          { kind: "hidden", name: "billId", value: b.id },
          { kind: "select", name: "accountId", label: "Pay from", required: true, requiredMessage: "Choose the account the money is paid from", options: accountOptions(lookups, b.currency), hint: `Only ${b.currency} accounts are listed` },
          { kind: "date", name: "paidOn", label: "Paid on", required: true },
        ]}
        initial={{ paidOn: today() }}
        action={payBillAction}
        submitLabel={`Record ${b.currency} ${toMajor(b.amount - b.paid)} paid`}
        success="Bill paid"
      />
      <ConfirmDialog
        open={cancel}
        onOpenChange={setCancel}
        title="Cancel this bill?"
        description="Use this when it was entered by mistake or the vendor withdrew it. Nothing is paid."
        confirmLabel="Cancel bill"
        destructive
        onConfirm={() => {
          setCancel(false);
          run(() => voidBillAction({ id: b.id }), "Bill cancelled");
        }}
      />
    </div>
  );
}

// ============================================================ statements and reconciliation

export function StatementTools({ accountId, currency, lookups, defaultThrough, bookBalance }: { accountId: string; currency: Currency; lookups: LedgerLookups; defaultThrough: string; bookBalance: number }) {
  const [imp, setImp] = useState(false);
  const [rec, setRec] = useState(false);
  const { run, pending } = useRun();
  void lookups;
  return (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={pending} onClick={() => run(() => autoMatchAction({ accountId }), (d) => (d.matched ? `${d.matched} ${d.matched === 1 ? "line" : "lines"} matched` : "Nothing new to match"))}>
        Match again
      </Button>
      <Button variant="outline" onClick={() => setRec(true)}>
        Reconcile
      </Button>
      <Button variant="node" onClick={() => setImp(true)}>
        Import statement
      </Button>
      <FormSheet
        open={imp}
        onOpenChange={setImp}
        title="Import a bank statement"
        description="Upload the CSV your bank or wallet exports. Lines already imported are skipped, and each new line is matched to a recorded transaction with the same amount within five days."
        fields={[
          { kind: "hidden", name: "accountId", value: accountId },
          { kind: "file", name: "file", label: "Statement file (CSV)", required: true, accept: ".csv,text/csv" },
          { kind: "select", name: "dateOrder", label: "Dates in the file look like", required: true, options: [
            { value: "day-first", label: "25/11/2026 (day first)" },
            { value: "month-first", label: "11/25/2026 (month first)" },
          ], hint: "Dates like 2026-11-25 work either way." },
        ]}
        initial={{ dateOrder: currency === "USD" ? "month-first" : "day-first" }}
        action={importStatementAction}
        submitLabel="Import"
        onSuccess={(d) => {
          const r = d as { imported: number; matched: number; duplicates: number; skipped: number };
          toast.success(`${r.imported} ${r.imported === 1 ? "line" : "lines"} imported · ${r.matched} matched${r.duplicates ? ` · ${r.duplicates} already imported` : ""}${r.skipped ? ` · ${r.skipped} rows could not be read` : ""}`);
        }}
      />
      <FormSheet
        open={rec}
        onOpenChange={setRec}
        title="Reconcile with the bank"
        description={`Type the closing balance from your statement. The cash book says ${currency} ${toMajor(bookBalance)} today.`}
        fields={[
          { kind: "hidden", name: "accountId", value: accountId },
          { kind: "date", name: "through", label: "Statement ends on", required: true, half: true },
          { kind: "amount", name: "statementBalance", label: `Closing balance (${currency})`, required: true, half: true },
        ]}
        initial={{ through: defaultThrough }}
        action={reconcileAccountAction}
        submitLabel="Confirm it agrees"
        success="Reconciled. Matched transactions are marked as checked."
      />
    </div>
  );
}

const dayLabel = (iso: string) => new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/**
 * "Record as payment for INV-2026-0028": a deposit equal to an open invoice (or a withdrawal
 * equal to an unpaid bill) is offered as that payment first, so it is not counted as other
 * income and then again when the invoice is marked paid.
 */
function PaymentChoices({ line, payments, onDone, tone = "inline" }: { line: StatementLineRow; payments: PaymentSuggestion[]; onDone?: () => void; tone?: "inline" | "sheet" }) {
  const { run, pending } = useRun();
  if (!payments.length) return null;
  const record = (p: PaymentSuggestion) =>
    run(() => recordLineAsPaymentAction({ lineId: line.id, kind: p.kind, documentId: p.id }), p.kind === "invoice" ? `Recorded as payment for ${p.label} and matched` : `Recorded as payment of the ${p.label} bill and matched`, () => onDone?.());
  const first = payments[0];
  // Spans only: in a sheet this sits inside the description paragraph.
  return (
    <span className={cn("block min-w-0 max-w-full rounded-md border border-[color-mix(in_oklab,var(--info-solid)_30%,transparent)] bg-info-bg px-3 py-2.5 text-cell", tone === "inline" && "basis-full sm:ml-24")}>
      <span className="block text-pretty text-ink">
        {first.kind === "invoice"
          ? `${first.label} from ${first.detail} still has exactly this amount owed (due ${dayLabel(first.dueOn)}). If this deposit is that payment, record it on the invoice so it is counted once.`
          : `The bill from ${first.label} for ${first.detail} still has exactly this amount unpaid (due ${dayLabel(first.dueOn)}). If this is that payment, record it on the bill.`}
      </span>
      <span className="mt-2 flex flex-wrap gap-2">
        {payments.map((p) => (
          <Button key={p.id} size="sm" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left coarse:min-h-11" variant={p !== first ? "outline" : tone === "sheet" ? "tonal" : "default"} disabled={pending} onClick={() => record(p)}>
            <span>
              {p.kind === "invoice" ? "Record as payment for " : "Record as payment of "}
              <span className="whitespace-nowrap">{p.label}</span>
              {p === first ? "" : ` (${p.detail})`}
            </span>
          </Button>
        ))}
      </span>
    </span>
  );
}

export function StatementLineActions({ line, candidates, lookups, payments = [] }: { line: StatementLineRow; candidates: { id: string; occurredOn: string; description: string; amount: number }[]; lookups: LedgerLookups; payments?: PaymentSuggestion[] }) {
  const [match, setMatch] = useState(false);
  const [create, setCreate] = useState(false);
  const { run, pending } = useRun();
  if (line.status !== "unmatched") {
    return (
      <Button size="sm" variant="quiet" disabled={pending || line.status === "created"} onClick={() => run(() => setLineStatusAction({ lineId: line.id, status: "unmatched" }), "Unmatched")}>
        {line.status === "ignored" ? "Undo ignore" : line.status === "created" ? "Recorded" : "Unmatch"}
      </Button>
    );
  }
  const same = candidates.filter((c) => c.amount === line.amount);
  const cats = line.amount > 0 ? lookups.incomeCategories : lookups.expenseCategories;
  return (
    <>
    <div className="flex items-center gap-1">
      <Button size="sm" variant="outline" onClick={() => setMatch(true)}>
        Match
      </Button>
      <Button size="sm" variant="outline" onClick={() => setCreate(true)}>
        Record it
      </Button>
      <Button size="sm" variant="quiet" disabled={pending} onClick={() => run(() => setLineStatusAction({ lineId: line.id, status: "ignored" }), "Ignored")}>
        Ignore
      </Button>
      <FormSheet
        open={match}
        onOpenChange={setMatch}
        title="Match to a recorded transaction"
        description={
          payments.length ? (
            <span className="block space-y-3">
              <span className="block">{`${line.description} · ${dayLabel(line.postedOn)}`}</span>
              <PaymentChoices line={line} payments={payments} tone="sheet" onDone={() => setMatch(false)} />
            </span>
          ) : (
            `${line.description} · ${dayLabel(line.postedOn)}`
          )
        }
        fields={[
          { kind: "select", name: "transactionId", label: "Transaction", required: true, options: (same.length ? same : candidates).map((c) => ({ value: c.id, label: `${c.occurredOn} · ${c.description}`, hint: (c.amount / 100).toFixed(2) })), hint: same.length ? "Showing transactions with the same amount" : "No recorded transaction has this exact amount; the amounts must agree to match." },
        ]}
        action={async (data) => matchLineAction({ lineId: line.id, transactionId: String(data.get("transactionId") ?? "") })}
        submitLabel="Match"
        success="Matched"
      />
      <FormSheet
        open={create}
        onOpenChange={setCreate}
        title="Record this line in the cash book"
        description={
          payments.length ? (
            <span className="block space-y-3">
              <PaymentChoices line={line} payments={payments} tone="sheet" onDone={() => setCreate(false)} />
              <span className="block">Otherwise, record it under a category: for bank charges, interest and anything else only the bank recorded.</span>
            </span>
          ) : (
            "For bank charges, interest and anything else only the bank recorded."
          )
        }
        fields={[
          { kind: "hidden", name: "lineId", value: line.id },
          { kind: "text", name: "description", label: "Description", required: true },
          { kind: "select", name: "categoryId", label: "Category", required: true, requiredMessage: "Choose a category for this line", options: cats.map((c) => ({ value: c.id, label: c.name })) },
        ]}
        initial={{ description: line.description }}
        action={createFromLineAction}
        submitLabel="Record and match"
        success="Recorded and matched"
      />
    </div>
    <PaymentChoices line={line} payments={payments} />
    </>
  );
}

// ============================================================ settings: categories, budgets, payroll accounts

export function CategoryButton({ c }: { c?: { id: string; name: string; kind: string; description: string | null; monthlyBudgetUsd: number | null; system: boolean; archived: boolean } }) {
  const [open, setOpen] = useState(false);
  const { base } = useBooks();
  const fields: Field[] = [
    ...(c ? ([{ kind: "hidden", name: "id", value: c.id }] as Field[]) : []),
    { kind: "text", name: "name", label: "Name", required: true },
    { kind: "select", name: "kind", label: "Money in or out", required: true, options: [
      { value: "income", label: "Money in (income)" },
      { value: "expense", label: "Money out (expense)" },
    ] },
    { kind: "text", name: "description", label: "Description", optional: true },
    { kind: "amount", name: "monthlyBudget", label: `Monthly budget (${base})`, optional: true, showIf: (v) => v.kind === "expense", hint: "Reports compare each month against it" },
    ...(c && !c.system ? ([{ kind: "select", name: "archived", label: "Status", options: [
      { value: "0", label: "Active" },
      { value: "1", label: "Archived (hidden from new entries)" },
    ] }] as Field[]) : []),
  ];
  return (
    <>
      {c ? (
        <Button size="sm" variant="quiet" onClick={() => setOpen(true)} aria-label={`Edit ${c.name}`}>
          Edit
        </Button>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          <Plus data-icon="inline-start" aria-hidden />
          Add category
        </Button>
      )}
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title={c ? `Edit ${c.name}` : "Add a category"}
        description={c?.system ? "Used by payroll or invoices, so it keeps its name." : undefined}
        fields={fields}
        initial={c ? { name: c.name, kind: c.kind, description: c.description ?? "", monthlyBudget: c.monthlyBudgetUsd ? toMajor(c.monthlyBudgetUsd) : "", archived: c.archived ? "1" : "0" } : { kind: "expense" }}
        action={saveFinCategoryAction}
        submitLabel={c ? "Save changes" : "Add category"}
        success="Saved"
      />
    </>
  );
}

export function PayrollAccountsButton({ lookups, usdAccountId, pkrAccountId }: { lookups: LedgerLookups; usdAccountId: string | null; pkrAccountId: string | null }) {
  const { base, payout } = useBooks();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Change
      </Button>
      <FormSheet
        open={open}
        onOpenChange={setOpen}
        title="Where payroll money moves"
        description={`Each funded payroll run posts the owner's remittance out of the ${base} account and into the ${payout} account, and the salaries paid out of the ${payout} account.`}
        fields={[
          { kind: "select", name: "usdAccountId", label: `Owner sends ${base} from`, options: accountOptions(lookups, base), none: `First ${base} bank account` },
          { kind: "select", name: "pkrAccountId", label: "Salaries are paid from", options: accountOptions(lookups, payout), none: `First ${payout} bank account` },
        ]}
        initial={{ usdAccountId: usdAccountId ?? "", pkrAccountId: pkrAccountId ?? "" }}
        action={setPayrollAccountsAction}
        submitLabel="Save"
        success="Saved"
      />
    </>
  );
}

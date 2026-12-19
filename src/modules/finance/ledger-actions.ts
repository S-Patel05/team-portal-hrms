"use server";

/**
 * Cash-book server actions (FINX-02..10). Thin wrappers: every rule and the Super-Admin-only
 * check (FINX-01) live in the services; `finance.manage` is also required here so a refusal is
 * audited before any input is parsed.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import * as ledger from "./ledger";
import * as rec from "./receivables";
import * as st from "./statements";

const uuid = z.string().uuid();
const fd = z.instanceof(FormData);

function s(form: FormData, key: string): string {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
}
const opt = (form: FormData, key: string) => s(form, key) || null;

function refresh() {
  revalidatePath("/finance", "layout");
}

export const saveAccountAction = defineAction({
  name: "finance.account.save",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await ledger.saveAccount(actor, {
      id: opt(input, "id"),
      name: s(input, "name"),
      kind: s(input, "kind"),
      currency: s(input, "currency"),
      institution: opt(input, "institution"),
      country: opt(input, "country"),
      last4: opt(input, "last4"),
      openingBalance: s(input, "openingBalance"),
      openingDate: s(input, "openingDate"),
      notes: opt(input, "notes"),
    });
    refresh();
    return r;
  },
});

export const archiveAccountAction = defineAction({
  name: "finance.account.archive",
  permission: "finance.manage",
  input: z.object({ id: uuid, archived: z.boolean() }),
  handler: async ({ actor, input }) => {
    await ledger.setAccountArchived(actor, input.id, input.archived);
    refresh();
    return { ok: true };
  },
});

export const setPayrollAccountsAction = defineAction({
  name: "finance.settings.payroll_accounts",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    await ledger.setPayrollAccounts(actor, { usdAccountId: opt(input, "usdAccountId"), pkrAccountId: opt(input, "pkrAccountId") });
    refresh();
    return { ok: true };
  },
});

export const saveFinCategoryAction = defineAction({
  name: "finance.category.save",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await ledger.saveFinCategory(actor, { id: opt(input, "id"), name: s(input, "name"), kind: s(input, "kind"), description: opt(input, "description"), monthlyBudget: opt(input, "monthlyBudget"), archived: s(input, "archived") === "1" });
    refresh();
    return r;
  },
});

export const recordTransactionAction = defineAction({
  name: "finance.transaction.create",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const kind = s(input, "kind") === "income" ? "income" : "expense";
    const r = await ledger.recordTransaction(
      actor,
      {
        accountId: s(input, "accountId"),
        kind,
        warnIfDuplicate: opt(input, "confirmDuplicate") !== "1",
        amount: s(input, "amount"),
        occurredOn: s(input, "occurredOn"),
        description: s(input, "description"),
        counterparty: opt(input, "counterparty"),
        categoryId: opt(input, "categoryId"),
        clientId: opt(input, "clientId"),
        projectId: opt(input, "projectId"),
        fxRate: opt(input, "fxRate"),
        notes: opt(input, "notes"),
      },
      await fileFromFormData(input, "attachment"),
    );
    refresh();
    return r;
  },
});

export const updateTransactionAction = defineAction({
  name: "finance.transaction.update",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const has = (k: string) => input.has(k);
    const r = await ledger.updateTransaction(actor, s(input, "id"), {
      ...(has("accountId") ? { accountId: s(input, "accountId") } : {}),
      ...(has("amount") ? { amount: s(input, "amount") } : {}),
      ...(has("occurredOn") ? { occurredOn: s(input, "occurredOn") } : {}),
      ...(has("description") ? { description: s(input, "description") } : {}),
      ...(has("counterparty") ? { counterparty: opt(input, "counterparty") } : {}),
      ...(has("categoryId") ? { categoryId: opt(input, "categoryId") } : {}),
      ...(has("clientId") ? { clientId: opt(input, "clientId") } : {}),
      ...(has("projectId") ? { projectId: opt(input, "projectId") } : {}),
      ...(has("notes") ? { notes: opt(input, "notes") } : {}),
      ...(has("fxRate") ? { fxRate: opt(input, "fxRate") } : {}),
    });
    const file = await fileFromFormData(input, "attachment");
    if (file) await ledger.attachToTransaction(actor, r.id, file);
    refresh();
    return r;
  },
});

export const deleteTransactionAction = defineAction({
  name: "finance.transaction.delete",
  permission: "finance.manage",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => {
    const r = await ledger.deleteTransaction(actor, input.id);
    refresh();
    return r;
  },
});

export const restoreTransactionAction = defineAction({
  name: "finance.transaction.restore",
  permission: "finance.manage",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => {
    const r = await ledger.restoreTransaction(actor, input.id);
    refresh();
    return r;
  },
});

export const transactionHistoryAction = defineAction({
  name: "finance.transaction.history",
  permission: "finance.view",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => ledger.getTransactionHistory(actor, input.id),
});

export const attachmentUrlAction = defineAction({
  name: "finance.transaction.attachment",
  permission: "finance.view",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => ({ url: await ledger.getAttachmentUrl(actor, input.id) }),
});

export const recordTransferAction = defineAction({
  name: "finance.transfer.create",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await ledger.recordTransfer(actor, {
      fromAccountId: s(input, "fromAccountId"),
      toAccountId: s(input, "toAccountId"),
      sent: s(input, "sent"),
      fee: opt(input, "fee"),
      received: opt(input, "received"),
      sentOn: s(input, "sentOn"),
      receivedOn: opt(input, "receivedOn"),
      description: opt(input, "description"),
      notes: opt(input, "notes"),
    });
    refresh();
    return r;
  },
});

export const createInvoiceAction = defineAction({
  name: "finance.invoice.create",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.createInvoice(actor, {
      clientId: s(input, "clientId"),
      projectId: opt(input, "projectId"),
      proposalId: opt(input, "proposalId"),
      kind: s(input, "kind"),
      title: s(input, "title"),
      currency: s(input, "currency"),
      amount: s(input, "amount"),
      issuedOn: s(input, "issuedOn"),
      dueOn: opt(input, "dueOn"),
      notes: opt(input, "notes"),
    });
    refresh();
    return r;
  },
});

export const recordPaymentAction = defineAction({
  name: "finance.invoice.payment",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.recordInvoicePayment(actor, { invoiceId: s(input, "invoiceId"), accountId: s(input, "accountId"), amount: s(input, "amount"), receivedOn: s(input, "receivedOn"), fxRate: opt(input, "fxRate"), notes: opt(input, "notes") });
    refresh();
    return r;
  },
});

export const writeOffInvoiceAction = defineAction({
  name: "finance.invoice.write_off",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.writeOffInvoice(actor, { invoiceId: s(input, "invoiceId"), reason: s(input, "reason") });
    refresh();
    return r;
  },
});

export const reopenInvoiceAction = defineAction({
  name: "finance.invoice.reopen",
  permission: "finance.manage",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => {
    await rec.reopenInvoice(actor, input.id);
    refresh();
    return { ok: true };
  },
});

export const voidInvoiceAction = defineAction({
  name: "finance.invoice.void",
  permission: "finance.manage",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => {
    await rec.voidInvoice(actor, input.id);
    refresh();
    return { ok: true };
  },
});

export const saveRetainerAction = defineAction({
  name: "finance.retainer.save",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.saveRetainer(actor, {
      warnIfDuplicate: opt(input, "confirmDuplicate") !== "1",
      id: opt(input, "id"),
      clientId: s(input, "clientId"),
      projectId: opt(input, "projectId"),
      title: s(input, "title"),
      amount: s(input, "amount"),
      currency: s(input, "currency"),
      cadence: s(input, "cadence"),
      startOn: s(input, "startOn"),
      endOn: opt(input, "endOn"),
      paymentTermsDays: opt(input, "paymentTermsDays"),
      renewalNoticeDays: opt(input, "renewalNoticeDays"),
      notes: opt(input, "notes"),
    });
    refresh();
    return r;
  },
});

export const setRetainerStatusAction = defineAction({
  name: "finance.retainer.status",
  permission: "finance.manage",
  input: z.object({ id: uuid, status: z.enum(["active", "paused", "ended"]) }),
  handler: async ({ actor, input }) => {
    await rec.setRetainerStatus(actor, input.id, input.status);
    refresh();
    return { ok: true };
  },
});

export const generateRetainerInvoicesAction = defineAction({
  name: "finance.retainer.invoices",
  permission: "finance.manage",
  input: z.object({}),
  handler: async ({ actor }) => {
    const r = await rec.generateRetainerInvoices(actor);
    refresh();
    return r;
  },
});

export const saveBillAction = defineAction({
  name: "finance.bill.save",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.saveBill(actor, {
      id: opt(input, "id"),
      payee: s(input, "payee"),
      vendorId: opt(input, "vendorId"),
      description: s(input, "description"),
      categoryId: s(input, "categoryId"),
      currency: s(input, "currency"),
      amount: s(input, "amount"),
      billDate: s(input, "billDate"),
      dueOn: s(input, "dueOn"),
      clientId: opt(input, "clientId"),
      projectId: opt(input, "projectId"),
      notes: opt(input, "notes"),
    });
    refresh();
    return r;
  },
});

export const payBillAction = defineAction({
  name: "finance.bill.pay",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await rec.payBill(actor, { billId: s(input, "billId"), accountId: s(input, "accountId"), paidOn: s(input, "paidOn"), fxRate: opt(input, "fxRate") });
    refresh();
    return r;
  },
});

export const voidBillAction = defineAction({
  name: "finance.bill.void",
  permission: "finance.manage",
  input: z.object({ id: uuid }),
  handler: async ({ actor, input }) => {
    await rec.voidBill(actor, input.id);
    refresh();
    return { ok: true };
  },
});

export const importStatementAction = defineAction({
  name: "finance.statement.import",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const file = input.get("file");
    if (!file || typeof file === "string" || (file as File).size === 0) {
      const { DomainError } = await import("@/platform/errors");
      throw new DomainError("Choose the CSV file your bank gave you.", { file: ["Choose a file"] });
    }
    const f = file as File;
    const r = await st.importStatement(actor, { accountId: s(input, "accountId"), filename: f.name, csv: await f.text(), dayFirst: s(input, "dateOrder") === "day-first" });
    refresh();
    return { ...r, skipped: r.skipped.length };
  },
});

export const autoMatchAction = defineAction({
  name: "finance.statement.automatch",
  permission: "finance.manage",
  input: z.object({ accountId: uuid }),
  handler: async ({ actor, input }) => {
    const r = await st.autoMatch(actor, input.accountId);
    refresh();
    return r;
  },
});

export const matchLineAction = defineAction({
  name: "finance.statement.match",
  permission: "finance.manage",
  input: z.object({ lineId: uuid, transactionId: uuid }),
  handler: async ({ actor, input }) => {
    await st.matchLine(actor, input.lineId, input.transactionId);
    refresh();
    return { ok: true };
  },
});

export const setLineStatusAction = defineAction({
  name: "finance.statement.status",
  permission: "finance.manage",
  input: z.object({ lineId: uuid, status: z.enum(["unmatched", "ignored"]) }),
  handler: async ({ actor, input }) => {
    await st.setLineStatus(actor, input.lineId, input.status);
    refresh();
    return { ok: true };
  },
});

export const createFromLineAction = defineAction({
  name: "finance.statement.create",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await st.createFromLine(actor, { lineId: s(input, "lineId"), categoryId: s(input, "categoryId"), description: opt(input, "description") });
    refresh();
    return r;
  },
});

export const recordLineAsPaymentAction = defineAction({
  name: "finance.statement.payment",
  permission: "finance.manage",
  input: z.object({ lineId: uuid, kind: z.enum(["invoice", "bill"]), documentId: uuid }),
  handler: async ({ actor, input }) => {
    const r = await st.recordLineAsPayment(actor, input);
    refresh();
    return r;
  },
});

export const reconcileAccountAction = defineAction({
  name: "finance.account.reconcile",
  permission: "finance.manage",
  input: fd,
  handler: async ({ actor, input }) => {
    const r = await st.reconcileAccount(actor, { accountId: s(input, "accountId"), through: s(input, "through"), statementBalance: s(input, "statementBalance") });
    refresh();
    return r;
  },
});

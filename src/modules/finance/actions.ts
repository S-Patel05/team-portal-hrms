"use server";

/** Module "finance" server actions (thin wrappers; rules + authz live in the service). Owner: PAYROLL. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defineAction } from "@/platform/http/action";
import { fileFromFormData } from "@/platform/storage";
import * as svc from "./service";

const id = z.string().uuid();
const methods = ["card", "bank_transfer", "cash", "wise", "cheque", "other"] as const;

function str(fd: FormData, key: string): string {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
}

function expenseInput(fd: FormData): svc.ExpenseInput {
  const method = str(fd, "paymentMethod") as svc.PaymentMethod;
  return {
    description: str(fd, "description"),
    categoryId: str(fd, "categoryId"),
    vendorId: str(fd, "vendorId") || null,
    incurredOn: str(fd, "incurredOn"),
    amount: str(fd, "amount"),
    currency: str(fd, "currency"),
    paymentMethod: (methods as readonly string[]).includes(method) ? method : "other",
    teamId: str(fd, "teamId") || null,
    fxRate: str(fd, "fxRate") || null,
    notes: str(fd, "notes") || null,
  };
}

function refresh() {
  revalidatePath("/finance");
  revalidatePath("/finance/expenses");
}

export const createExpenseAction = defineAction({
  name: "finance.expense.create",
  permission: "expenses.manage",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const r = await svc.createExpense(actor, expenseInput(input), await fileFromFormData(input, "receipt"));
    refresh();
    return r;
  },
});

export const updateExpenseAction = defineAction({
  name: "finance.expense.update",
  permission: "expenses.manage",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const r = await svc.updateExpense(actor, str(input, "id"), expenseInput(input));
    refresh();
    return r;
  },
});

export const withdrawExpenseAction = defineAction({
  name: "finance.expense.withdraw",
  permission: "expenses.manage",
  input: z.object({ id }),
  handler: async ({ actor, input }) => {
    await svc.withdrawExpense(actor, input.id);
    refresh();
  },
});

export const attachReceiptAction = defineAction({
  name: "finance.expense.receipt",
  permission: "expenses.manage",
  input: z.instanceof(FormData),
  handler: async ({ actor, input }) => {
    const r = await svc.attachReceipt(actor, str(input, "expenseId"), await fileFromFormData(input, "file"));
    refresh();
    return r;
  },
});

export const getReceiptUrlAction = defineAction({
  name: "finance.expense.receipt_url",
  permission: ["finance.view", "expenses.manage", "expenses.approve"],
  input: z.object({ id }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.getReceiptUrl(actor, input.id),
});

export const suggestRateAction = defineAction({
  name: "finance.rate.suggest",
  permission: ["finance.view", "expenses.manage", "expenses.approve"],
  input: z.object({ date: z.string().max(10) }),
  allowReadOnly: true,
  handler: ({ actor, input }) => svc.suggestRate(actor, input.date),
});

export const saveCategoryAction = defineAction({
  name: "finance.category.save",
  permission: "finance.manage",
  input: z.object({ id: id.nullish(), name: z.string().max(80), description: z.string().max(300).nullish(), archived: z.boolean().optional() }),
  handler: async ({ actor, input }) => {
    const r = await svc.saveCategory(actor, input);
    revalidatePath("/finance/settings");
    return r;
  },
});

export const saveVendorAction = defineAction({
  name: "finance.vendor.save",
  permission: ["finance.manage", "expenses.manage"],
  input: z.object({ id: id.nullish(), name: z.string().max(120), website: z.string().max(200).nullish(), notes: z.string().max(500).nullish(), archived: z.boolean().optional() }),
  handler: async ({ actor, input }) => {
    const r = await svc.saveVendor(actor, input);
    revalidatePath("/finance/settings");
    revalidatePath("/finance/expenses");
    return r;
  },
});

export const updateFinanceSettingsAction = defineAction({
  name: "finance.settings.update",
  permission: "finance.manage",
  input: z.object({ approvalThreshold: z.string().max(32) }),
  handler: async ({ actor, input }) => {
    await svc.updateFinanceSettings(actor, input);
    revalidatePath("/finance/settings");
  },
});

export const saveRecurringAction = defineAction({
  name: "finance.recurring.save",
  permission: "finance.manage",
  input: z.object({
    id: id.nullish(),
    description: z.string().max(200),
    categoryId: id,
    vendorId: id.nullish(),
    amount: z.string().max(32),
    currency: z.string().length(3),
    paymentMethod: z.enum(methods),
    teamId: id.nullish(),
    dayOfMonth: z.coerce.number().int(),
    startMonth: z.string().max(10),
    endMonth: z.string().max(10).nullish(),
    notes: z.string().max(500).nullish(),
  }),
  handler: async ({ actor, input }) => {
    const r = await svc.saveRecurring(actor, input);
    revalidatePath("/finance/recurring");
    return r;
  },
});

export const setRecurringPausedAction = defineAction({
  name: "finance.recurring.pause",
  permission: "finance.manage",
  input: z.object({ id, paused: z.boolean() }),
  handler: async ({ actor, input }) => {
    await svc.setRecurringPaused(actor, input.id, input.paused);
    revalidatePath("/finance/recurring");
  },
});

export const generateRecurringNowAction = defineAction({
  name: "finance.recurring.generate",
  permission: "finance.manage",
  input: z.object({}),
  handler: async ({ actor }) => {
    const r = await svc.generateRecurringExpenses(actor);
    revalidatePath("/finance/recurring");
    refresh();
    return r;
  },
});

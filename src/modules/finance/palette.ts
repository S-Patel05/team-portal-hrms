import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, Receipt, Settings2 } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/**
 * Module "finance" command palette actions (client-safe). Every one needs a top-management
 * permission (FINX-01), so only Super Admins ever see them. The Finance pages themselves
 * (Finance, Transactions, Accounts, Invoices, Retainers, Bills, Expenses, Recurring, Costs,
 * Reports) are nav pages under their tab names, so they are not repeated here as actions.
 */
export const paletteActions: PaletteAction[] = [
  { id: "finance.money-in", label: "Money in", group: "Finance", icon: ArrowDownLeft, href: "/finance/transactions?new=income", permission: "finance.manage", keywords: ["record income", "received", "deposit", "cash book"] },
  { id: "finance.money-out", label: "Money out", group: "Finance", icon: ArrowUpRight, href: "/finance/transactions?new=expense", permission: "finance.manage", keywords: ["record spend", "paid", "payment", "cash book"] },
  { id: "finance.transfer", label: "Transfer between accounts", group: "Finance", icon: ArrowLeftRight, href: "/finance/transactions?new=transfer", permission: "finance.manage", keywords: ["move money", "wise", "remittance", "cash book"] },
  { id: "finance.new-invoice", label: "New invoice", group: "Finance", icon: Plus, href: "/finance/invoices?new=invoice", permission: "finance.manage", keywords: ["bill a client", "milestone", "receivable"] },
  { id: "finance.record-expense", label: "Record an expense", group: "Finance", icon: Receipt, href: "/finance/expenses?new=1", permission: "expenses.manage", keywords: ["receipt", "spend", "vendor"] },
  { id: "finance.settings", label: "Finance settings", group: "Finance", icon: Settings2, href: "/finance/settings", permission: "finance.manage", keywords: ["categories", "accounts", "exchange rate", "fx source"] },
];

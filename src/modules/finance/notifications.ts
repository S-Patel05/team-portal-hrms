import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/**
 * Module "finance" notification types (client-safe). Recipients are Super Admins only
 * (holders of finance.view, FINX-01). Expense approvals use the kernel's approval types.
 */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "finance.recurring.generated", category: "finance", label: "Recurring expenses recorded", actionable: false },
  { type: "finance.retainer.invoiced", category: "finance", label: "Retainer invoices created", actionable: false },
  { type: "finance.retainer.renewal", category: "finance", label: "A retainer is ending soon", actionable: true },
  { type: "finance.invoice.overdue", category: "finance", label: "A client invoice is overdue", actionable: true },
];

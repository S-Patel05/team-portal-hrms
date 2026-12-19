import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "payroll" notification types (client-safe). Titles never carry amounts. Owner: PAYROLL. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "payroll.slip.ready", category: "payroll", label: "Salary slip published", actionable: true },
  { type: "payroll.slip.revised", category: "payroll", label: "Salary slip corrected", actionable: true },
  { type: "payroll.run.approved", category: "payroll", label: "Payroll approved and ready to fund", actionable: true },
  { type: "payroll.run.reconciled", category: "payroll", label: "Payroll reconciled and ready to publish", actionable: true },
  { type: "payroll.discrepancy.raised", category: "payroll", label: "Employee reported a transfer problem", actionable: true },
  { type: "payroll.discrepancy.resolved", category: "payroll", label: "Payroll replied to your transfer report", actionable: true },
  { type: "payroll.disbursement.acknowledged", category: "payroll", label: "Employee confirmed a transfer", actionable: false },
];

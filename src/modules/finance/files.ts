import type { FileAccessPolicy } from "@/platform/storage/types";
import { can, hasAny } from "@/platform/authz/policy";

/**
 * Expense receipts and cash-book attachments: Super Admins only (finance.view and expenses.*
 * are top-management permissions, FINX-01). Audited.
 */
export const fileAccessPolicies: FileAccessPolicy[] = [
  {
    ownerKind: "finance.receipt",
    auditDownloads: true,
    canRead: (actor) => hasAny(actor, ["finance.view", "expenses.manage", "expenses.approve"]),
  },
  {
    ownerKind: "finance.attachment",
    auditDownloads: true,
    canRead: (actor) => can(actor, "finance.view"),
  },
];

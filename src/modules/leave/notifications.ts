import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/**
 * Module "leave" notification types (client-safe). Owner: LEAVE.
 * Approval requests and decisions use the kernel's `approval.requested` / `approval.decided`.
 */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "leave.request.cancelled", category: "leave", label: "Approved leave was cancelled", actionable: false },
  { type: "leave.balance.adjusted", category: "leave", label: "Your leave balance changed", actionable: false },
  { type: "leave.approval.escalated", category: "approvals", label: "Leave request waiting too long", actionable: true },
  { type: "leave.approval.reminder", category: "approvals", label: "Leave request waiting for you", actionable: true },
];

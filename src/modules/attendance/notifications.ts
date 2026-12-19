import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "attendance" notification types (client-safe). Owner: ATTENDANCE. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "attendance.clockout.reminder", category: "attendance", label: "Still clocked in after your shift", actionable: false },
  { type: "attendance.clockout.missing", category: "attendance", label: "Missing clock-out needs a correction", actionable: true },
];

import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "holidays" notification types (client-safe). Owner: LEAVE. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "leave.holiday.updated", category: "leave", label: "Public holiday confirmed or moved", actionable: false },
];

import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/**
 * Module "myspace" notification types (client-safe). A reminder is something the person asked for,
 * so it cannot be muted by category (`mandatory`), never emails (`actionable: false`), and is not
 * held back by quiet hours unless the person ticked "respect quiet hours" on it (`bypassQuietHours`;
 * the reminder itself waits in that case). Category "personal" is hidden from "view as".
 */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "myspace.reminder", category: "personal", label: "A reminder you set for yourself", actionable: false, mandatory: true, bypassQuietHours: true },
];

import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "notifications-ui" notification types (client-safe). Owner: PEOPLE. */
export const notificationTypes: NotificationTypeDef[] = [
  // Settings → Notifications "Send a test": proves toast, desktop and push on this device. Never emailed.
  { type: "notifications.test", category: "system", label: "Test notification", actionable: false },
];

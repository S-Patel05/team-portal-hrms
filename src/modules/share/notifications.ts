import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "share" notification types (client-safe). Owner: EXPORTS. Never include prices. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "share.acknowledged", category: "engine", label: "A client acknowledged a shared document", actionable: true },
  { type: "share.first_view", category: "engine", label: "A client opened a shared document", actionable: false },
];

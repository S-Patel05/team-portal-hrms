import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "chat" notification types (client-safe). Mentions email per the platform rules; DMs are in-app only. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "chat.mentioned", category: "mentions", label: "Someone mentioned you in chat", actionable: true },
  { type: "chat.direct", category: "mentions", label: "New direct message", actionable: false },
];

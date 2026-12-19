import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "clients" notification types (client-safe). Owner: ENGINE. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "project.member.added", category: "assignments", label: "You were added to a client project", actionable: false },
];

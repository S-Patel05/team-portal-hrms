import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "tasks" notification types (client-safe). Owner: WORK. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "tasks.assigned", category: "assignments", label: "Task assigned to you or your team", actionable: true },
  { type: "tasks.status_changed", category: "assignments", label: "An item you assigned was completed or blocked", actionable: false },
  { type: "tasks.commented", category: "mentions", label: "New comment on a task", actionable: false },
];

import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "engine" notification types (client-safe). Owner: ENGINE. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "engine.run.succeeded", category: "engine", label: "An engine run you started finished", actionable: false },
  { type: "engine.run.failed", category: "engine", label: "An engine run you started failed", actionable: true },
  { type: "engine.run.budget_stopped", category: "engine", label: "An engine run stopped at a cost cap", actionable: true },
];

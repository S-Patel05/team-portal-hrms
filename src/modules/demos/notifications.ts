import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "demos" notification types (client-safe). Owner: EXPORTS. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "demos.ready", category: "engine", label: "An interactive demo finished generating", actionable: false },
  { type: "demos.failed", category: "engine", label: "An interactive demo failed validation", actionable: false },
];

import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "exports" notification types (client-safe). Owner: EXPORTS. Never include prices. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "exports.ready", category: "engine", label: "Your PDF or Word export is ready", actionable: false },
  { type: "exports.failed", category: "engine", label: "An export could not be rendered", actionable: false },
  { type: "exports.canary_review", category: "engine", label: "The pricing check held a copy for your review", actionable: true },
];

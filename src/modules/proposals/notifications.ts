import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/**
 * Module "proposals" notification types (client-safe). Owner: PROPOSALS.
 * Titles and bodies carry references and names only, never prices (PROP-04).
 */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "proposals.review.cancelled", category: "assignments", label: "A proposal review you were asked for was cancelled", actionable: false },
];

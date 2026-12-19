import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "specs" notification types (client-safe). Owner: SPECS. Never include prices. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "specs.comment.new", category: "mentions", label: "New comment on your specification", actionable: false },
  { type: "specs.comment.reply", category: "mentions", label: "Reply in a spec comment thread", actionable: true },
  { type: "specs.baseline.created", category: "engine", label: "A specification was baselined", actionable: false },
  { type: "specs.cr.raised", category: "engine", label: "Change request raised on a specification", actionable: false },
];

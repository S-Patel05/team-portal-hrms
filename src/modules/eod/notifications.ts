import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "eod" notification types (client-safe). Owner: WORK. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "eod.reminder", category: "eod", label: "Reminder to submit your end-of-day report", actionable: true },
  { type: "eod.commented", category: "eod", label: "New comment on an end-of-day report", actionable: true },
  { type: "eod.reviewed", category: "eod", label: "Your end-of-day report was reviewed", actionable: false },
  { type: "eod.blocker_reported", category: "eod", label: "A teammate reported a blocker", actionable: false },
  { type: "eod.blocker_resolved", category: "eod", label: "A blocker you reported was resolved", actionable: false },
];

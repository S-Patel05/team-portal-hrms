/**
 * Notification type contract. CLIENT-SAFE. Modules export
 * `notificationTypes: NotificationTypeDef[]` from `src/modules/<m>/notifications.ts`.
 */
export const NOTIFICATION_CATEGORIES = {
  approvals: { label: "Approvals", description: "Requests waiting for your decision and decisions on yours" },
  assignments: { label: "Assignments", description: "Action items and reviews assigned to you" },
  mentions: { label: "Mentions & comments", description: "When someone mentions you or replies" },
  attendance: { label: "Attendance", description: "Clock-in reminders and timesheet flags" },
  leave: { label: "Leave", description: "Leave requests, balances and calendar changes" },
  eod: { label: "End-of-day reports", description: "EOD reminders and manager comments" },
  payroll: { label: "Salary & payroll", description: "Salary publication, transfers and acknowledgements" },
  finance: { label: "Finance", description: "Expenses and finance approvals" },
  engine: { label: "Projects and specs", description: "Specs, reviews, demos and changes the client agreed" },
  system: { label: "Account & security", description: "Sign-in, access and account changes" },
  /** My space reminders (ME-04): private to the person, hidden from "view as", never muted or emailed. */
  personal: { label: "My space reminders", description: "Reminders you set for yourself" },
} as const;

export type NotificationCategory = keyof typeof NOTIFICATION_CATEGORIES;

export interface NotificationTypeDef {
  /** "leave.request.submitted" */
  type: string;
  category: NotificationCategory;
  label: string;
  /** Email is sent for actionable types unless the user muted the category. */
  actionable: boolean;
  /** Security notices cannot be muted. */
  mandatory?: boolean;
  /** Push is sent during the person's quiet hours too (reminders they set; the reminder decides). */
  bypassQuietHours?: boolean;
}

/** Categories whose notifications only their recipient may read: never shown to someone viewing as them. */
export const PRIVATE_CATEGORIES: readonly string[] = ["personal"];

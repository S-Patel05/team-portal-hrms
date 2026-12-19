import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "org" notification types (client-safe). Owner: PEOPLE. Titles never carry payout values. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "org.checklist.assigned", category: "assignments", label: "Onboarding / offboarding tasks assigned to you", actionable: true },
  { type: "org.checklist.reminder", category: "assignments", label: "Checklist task due or overdue", actionable: true },
  { type: "org.checklist.completed", category: "assignments", label: "A checklist you started is complete", actionable: false },
  { type: "org.team.added", category: "assignments", label: "Added to a team or made a lead", actionable: false },
  { type: "org.document.added", category: "system", label: "A document was added to your profile", actionable: true },
  { type: "org.payout.changed", category: "system", label: "Payout details changed", actionable: true, mandatory: true },
  // Sent only when a Super Admin presses "Send welcome emails" (Launch, roster import). Cannot be muted: it is the invitation.
  { type: "org.welcome", category: "system", label: "Welcome to the portal (your invitation)", actionable: true, mandatory: true },
];

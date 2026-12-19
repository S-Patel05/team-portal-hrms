import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/** Module "ai" notification types (client-safe). Owner: ENGINE. */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "ai.budget.warning", category: "engine", label: "AI spend is approaching the monthly budget", actionable: true },
  { type: "ai.key.check_failed", category: "engine", label: "An AI provider key failed its live check", actionable: true },
  { type: "ai.credential.attention", category: "engine", label: "An AI credential in the chain needs attention (key rejected)", actionable: true },
  { type: "ai.price.unknown", category: "engine", label: "An AI call used a model missing from the price table", actionable: true },
];

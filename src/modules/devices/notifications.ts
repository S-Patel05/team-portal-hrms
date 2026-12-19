import type { NotificationTypeDef } from "@/platform/notifications/definitions";

/**
 * Module "devices" notification types (client-safe). Owner: EXTENSION. Security notices: in-app
 * and email, and they cannot be muted, so a person whose session was stolen and used to connect
 * a browser hears about it with a way to disconnect it.
 */
export const notificationTypes: NotificationTypeDef[] = [
  { type: "device.connected", category: "system", label: "A browser was connected to your account", actionable: true, mandatory: true },
  { type: "device.disconnected_for_safety", category: "system", label: "A browser was disconnected for safety", actionable: true, mandatory: true },
];

import { Bell, BellOff, CheckCheck } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";
import { markCategoryReadAction } from "./actions";

/** Module "notifications-ui" command palette actions (client-safe). Owner: PEOPLE. */
export const paletteActions: PaletteAction[] = [
  { id: "notifications.inbox", label: "Open Inbox", group: "Notifications", icon: Bell, href: "/notifications", keywords: ["inbox", "unread", "bell"] },
  {
    id: "notifications.read-all",
    label: "Mark every update as read",
    group: "Notifications",
    icon: CheckCheck,
    run: () => markCategoryReadAction({ category: null }),
    successMessage: "All caught up",
    keywords: ["clear", "read"],
  },
  { id: "notifications.preferences", label: "Mute notifications or set quiet hours", group: "Notifications", icon: BellOff, href: "/notifications?tab=preferences", keywords: ["email", "mute", "quiet hours", "preferences"] },
];

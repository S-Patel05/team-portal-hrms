import { CalendarHeart } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "holidays" command palette actions (client-safe). Owner: LEAVE. */
export const paletteActions: PaletteAction[] = [
  { id: "holidays.manage", label: "Holiday calendars", group: "Leave", icon: CalendarHeart, permission: "holidays.manage", href: "/settings/leave/holidays", keywords: ["eid", "public holiday", "confirm holiday", "moon sighting"] },
];

import { CircleCheck, CircleDot, CircleMinus, CircleSlash, Coffee, Footprints, MoonStar, Users, UtensilsCrossed, XCircle } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";
import { paletteClearStatus, paletteSetStatus } from "./actions";

/** Module "presence" command palette actions (client-safe). Owner: ATTENDANCE. */
export const paletteActions: PaletteAction[] = [
  { id: "presence.available", label: "Set status: Available", group: "Status", icon: CircleCheck, keywords: ["status", "presence", "online", "free"], permission: "presence.self", run: () => paletteSetStatus("available"), successMessage: "You’re Available." },
  { id: "presence.away", label: "Set status: Away from desk (1 hour)", group: "Status", icon: Footprints, keywords: ["status", "away", "brb"], permission: "presence.self", run: () => paletteSetStatus("away"), successMessage: "Away from desk for an hour." },
  { id: "presence.meeting", label: "Set status: In a meeting (1 hour)", group: "Status", icon: Users, keywords: ["status", "meeting", "call", "busy"], permission: "presence.self", run: () => paletteSetStatus("in_meeting"), successMessage: "In a meeting for an hour." },
  { id: "presence.break", label: "Set status: On break (1 hour)", group: "Status", icon: Coffee, keywords: ["status", "break"], permission: "presence.self", run: () => paletteSetStatus("on_break"), successMessage: "On break for an hour." },
  { id: "presence.lunch", label: "Set status: Lunch (1 hour)", group: "Status", icon: UtensilsCrossed, keywords: ["status", "lunch", "food"], permission: "presence.self", run: () => paletteSetStatus("lunch"), successMessage: "At lunch for an hour." },
  { id: "presence.prayer", label: "Set status: Prayer break (1 hour)", group: "Status", icon: MoonStar, keywords: ["status", "prayer", "namaz", "salah"], permission: "presence.self", run: () => paletteSetStatus("prayer"), successMessage: "Prayer break set." },
  { id: "presence.focus", label: "Set status: Focus / Do not disturb (1 hour)", group: "Status", icon: CircleSlash, keywords: ["status", "focus", "dnd", "do not disturb", "deep work"], permission: "presence.self", run: () => paletteSetStatus("focus"), successMessage: "Focus mode for an hour." },
  { id: "presence.off", label: "Set status: Off for the day", group: "Status", icon: CircleMinus, keywords: ["status", "off", "done", "offline"], permission: "presence.self", run: () => paletteSetStatus("off"), successMessage: "Off for the day." },
  { id: "presence.clear", label: "Clear my status", group: "Status", icon: XCircle, keywords: ["status", "reset", "clear", "presence"], permission: "presence.self", run: () => paletteClearStatus(), successMessage: "Status cleared." },
  { id: "presence.set-custom", label: "Set a custom status…", group: "Status", icon: CircleDot, keywords: ["status", "message", "custom", "presence"], permission: "presence.self", href: "/attendance#status" },
];

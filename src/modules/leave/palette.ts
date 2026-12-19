import { CalendarPlus, History, Users } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "leave" command palette actions (client-safe). Owner: LEAVE. */
export const paletteActions: PaletteAction[] = [
  { id: "leave.request", label: "Request leave", group: "Actions", icon: CalendarPlus, permission: "leave.self", href: "/leave?new=1", keywords: ["time off", "vacation", "holiday", "sick", "absence", "book"] },
  { id: "leave.ledger", label: "Leave balance history", group: "Leave", icon: History, permission: "leave.self", href: "/leave/ledger", keywords: ["balance", "accrual", "ledger", "days left"] },
  { id: "leave.team", label: "Team leave requests", group: "Leave", icon: Users, permission: "leave.approve", href: "/leave/team", keywords: ["approve leave", "who is off"] },
];

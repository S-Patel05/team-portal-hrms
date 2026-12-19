import { NotebookPen, OctagonAlert, UsersRound } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "eod" command palette actions (client-safe). Owner: WORK. */
export const paletteActions: PaletteAction[] = [
  {
    id: "eod.submit",
    label: "Write today’s end-of-day report",
    group: "Actions",
    icon: NotebookPen,
    keywords: ["end of day", "eod", "daily report", "standup"],
    permission: "eod.self",
    href: "/eod",
  },
  {
    id: "eod.team",
    label: "Read team end-of-day reports",
    group: "End-of-day reports",
    icon: UsersRound,
    keywords: ["team reports", "missing eod", "review"],
    permission: "eod.team.read",
    href: "/eod/team",
  },
  {
    id: "eod.blockers",
    label: "Open blockers",
    group: "End-of-day reports",
    icon: OctagonAlert,
    keywords: ["blocked", "stuck", "help"],
    permission: "eod.team.read",
    href: "/eod/team#blockers",
  },
];

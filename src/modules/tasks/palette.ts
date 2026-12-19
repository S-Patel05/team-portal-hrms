import { ListChecks, ListPlus, Send, Users } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "tasks" command palette actions (client-safe). Owner: WORK. */
export const paletteActions: PaletteAction[] = [
  {
    id: "tasks.new",
    label: "New task",
    group: "Actions",
    icon: ListPlus,
    keywords: ["task", "todo", "add", "create", "action item"],
    permission: "tasks.self",
    href: "/tasks?new=1",
  },
  {
    id: "tasks.mine",
    label: "My work",
    group: "My work",
    icon: ListChecks,
    keywords: ["tasks", "todo", "my work"],
    permission: "tasks.self",
    href: "/tasks",
  },
  {
    id: "tasks.overdue",
    label: "Overdue tasks",
    group: "My work",
    icon: ListChecks,
    keywords: ["late", "past due", "tasks"],
    permission: "tasks.self",
    href: "/tasks?due=overdue",
  },
  {
    id: "tasks.assigned",
    label: "Items I assigned",
    group: "My work",
    icon: Send,
    keywords: ["assigned by me", "delegated", "tasks"],
    permission: "tasks.assign",
    href: "/tasks?view=assigned",
  },
  {
    id: "tasks.team",
    label: "Team tasks",
    group: "My work",
    icon: Users,
    keywords: ["team tasks", "team todo"],
    permission: "tasks.self",
    href: "/tasks?view=team",
  },
];

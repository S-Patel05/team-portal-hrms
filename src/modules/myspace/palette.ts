import { AlarmClock, NotebookText, SquareCheck } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/**
 * Module "myspace" command bar actions (ME-05, client-safe). While you type, the command bar also
 * offers "Add to-do: …", "Save as note: …" and "Remind me: …" for the words you typed, with the
 * time it read shown as a chip (see components/palette-capture.tsx).
 */
export const paletteActions: PaletteAction[] = [
  {
    id: "myspace.new-todo",
    label: "New private to-do",
    group: "My space",
    icon: SquareCheck,
    keywords: ["my space", "todo", "to-do", "personal", "add"],
    href: "/me?tab=todos&new=1",
  },
  {
    id: "myspace.new-note",
    label: "New note",
    group: "My space",
    icon: NotebookText,
    keywords: ["my space", "notes", "notepad", "write", "personal"],
    href: "/me?tab=notes&new=1",
  },
  {
    id: "myspace.remind-me",
    label: "Remind me…",
    group: "My space",
    icon: AlarmClock,
    keywords: ["my space", "reminder", "remind", "alarm", "later"],
    href: "/me?tab=reminders&new=1",
  },
];

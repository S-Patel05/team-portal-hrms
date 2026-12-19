import { Keyboard, Palette, Settings2, Wallet } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "settings" command palette actions (client-safe). Owner: PEOPLE. */
export const paletteActions: PaletteAction[] = [
  { id: "settings.company", label: "Company settings", group: "Admin", icon: Settings2, href: "/settings", permission: "settings.manage", keywords: ["work week", "time zone", "logo", "domain"] },
  { id: "settings.leave-balances", label: "Leave balances for everyone", group: "Admin", icon: Wallet, href: "/settings/leave/balances", permission: "leave.manage", keywords: ["leave", "balance", "adjust", "carry over", "accrual"] },
  { id: "settings.shortcut-defaults", label: "Company keyboard shortcuts", group: "Admin", icon: Keyboard, href: "/settings/shortcuts/defaults", permission: "settings.manage", keywords: ["shortcuts", "keys", "defaults", "hotkeys"] },
  { id: "settings.appearance", label: "Appearance", group: "Settings", icon: Palette, href: "/settings/appearance", keywords: ["theme", "dark mode", "light mode", "high contrast", "text size", "celebrations", "confetti"] },
];

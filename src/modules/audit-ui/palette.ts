import { ShieldAlert, ScrollText } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "audit-ui" command palette actions (client-safe). Owner: PEOPLE. */
export const paletteActions: PaletteAction[] = [
  { id: "audit.log", label: "Search the audit log", group: "Admin", icon: ScrollText, href: "/admin/audit", permission: "audit.read", keywords: ["history", "who changed"] },
  { id: "audit.denied", label: "Show denied access attempts", group: "Admin", icon: ShieldAlert, href: "/admin/audit?outcome=denied", permission: "audit.read", keywords: ["security", "forbidden"] },
];

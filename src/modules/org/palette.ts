import { IdCard, ListChecks, Network, UserPlus, UserRoundPen, UsersRound } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "org" command palette actions (client-safe). Owner: PEOPLE. */
export const paletteActions: PaletteAction[] = [
  { id: "org.profile.edit", label: "Edit my profile", group: "People", icon: UserRoundPen, href: "/profile?tab=details", keywords: ["me", "photo", "phone", "emergency"] },
  { id: "org.profile.payout", label: "My payout details", group: "People", icon: IdCard, href: "/profile?tab=payout", keywords: ["bank", "iban", "account"] },
  { id: "org.directory", label: "Find a colleague", group: "People", icon: UsersRound, href: "/directory", permission: "people.read", keywords: ["directory", "local time", "timezone"] },
  { id: "org.chart", label: "Open org chart", group: "People", icon: Network, href: "/org-chart", permission: "people.read", keywords: ["reporting", "hierarchy"] },
  { id: "org.people.new", label: "Add an employee", group: "People", icon: UserPlus, href: "/people/new", permission: "people.manage", keywords: ["hire", "onboard", "new joiner"] },
  { id: "org.checklists", label: "Onboarding and offboarding", group: "People", icon: ListChecks, href: "/people/checklists", permission: "people.manage", keywords: ["checklist", "offboard"] },
];

import { Inbox, UserRoundCheck } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "approvals-ui" command palette actions (client-safe). Owner: PEOPLE. */
export const paletteActions: PaletteAction[] = [
  { id: "approvals.inbox", label: "Approvals waiting for me", group: "Approvals", icon: Inbox, href: "/approvals", keywords: ["approve", "reject", "requests", "inbox"] },
  { id: "approvals.mine", label: "My requests", group: "Approvals", icon: Inbox, href: "/approvals?tab=mine", keywords: ["status", "pending"] },
  { id: "approvals.delegate", label: "Choose who decides for me while I’m away", group: "Approvals", icon: UserRoundCheck, href: "/approvals?tab=delegation", keywords: ["away", "vacation", "out of office", "cover"] },
];

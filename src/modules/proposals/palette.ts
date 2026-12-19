import { ClipboardCheck } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "proposals" command palette actions (client-safe). Owner: PROPOSALS. */
export const paletteActions: PaletteAction[] = [
  {
    id: "proposals.reviews",
    label: "Proposal reviews waiting for me",
    group: "Engine",
    icon: ClipboardCheck,
    keywords: ["proposal", "review", "feasibility", "tiers"],
    permission: "proposals.read",
    href: "/approvals",
  },
];

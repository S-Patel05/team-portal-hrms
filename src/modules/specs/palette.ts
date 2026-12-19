import { FileCheck2, FileText, FilePlus2 } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "specs" command palette actions (client-safe). Owner: SPECS. */
export const paletteActions: PaletteAction[] = [
  {
    id: "specs.all",
    label: "Open specifications",
    group: "Engine",
    icon: FileText,
    href: "/specs",
    permission: "specs.read",
    keywords: ["spec", "srs", "requirements", "baseline", "documents"],
  },
  {
    id: "specs.reviews",
    label: "Spec reviews assigned to me",
    group: "Engine",
    icon: FileCheck2,
    href: "/reviews",
    permission: "specs.review",
    keywords: ["review", "verdict", "feasibility"],
  },
  {
    id: "specs.new",
    label: "New specification",
    group: "Actions",
    icon: FilePlus2,
    href: "/specs",
    permission: "specs.edit",
    keywords: ["create spec", "srs", "requirements document"],
  },
];

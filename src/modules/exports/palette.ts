import { FileDown } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/**
 * Module "exports" command palette actions (client-safe). Owner: EXPORTS. Exports, share
 * links and demos live on each project's Exports tab, reached from the project list.
 */
export const paletteActions: PaletteAction[] = [
  {
    id: "exports.projects",
    label: "Export or share a specification",
    group: "Engine",
    icon: FileDown,
    href: "/clients",
    permission: "exports.create",
    keywords: ["pdf", "word", "docx", "share link", "client link", "demo", "export"],
  },
];

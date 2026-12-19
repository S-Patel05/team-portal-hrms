import { Palette } from "lucide-react";
import type { PaletteAction } from "@/platform/palette";

/** Module "brandkit" command palette actions (client-safe). Owner: EXPORTS. */
export const paletteActions: PaletteAction[] = [
  {
    id: "brandkit.open",
    label: "Brand & legal kit",
    group: "Admin",
    icon: Palette,
    href: "/admin/brand-kit",
    permission: "brandkit.manage",
    keywords: ["logo", "letterhead", "terms", "seal", "stamp", "signature", "legal"],
  },
];

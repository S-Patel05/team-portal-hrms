import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { AREA_TILE, type AreaHue } from "./area";

const SIZES = {
  sm: "size-8 rounded-[10px] [&>svg]:size-4",
  md: "size-10 rounded-[12px] [&>svg]:size-5",
  lg: "size-12 rounded-[var(--r-tile)] [&>svg]:size-6",
} as const;

/**
 * Area tile (DIRECTION-V3 §4.6, §9): the product area's glyph on its soft tile. Decorative: the label
 * or sentence beside it carries the meaning, so it is hidden from assistive tech.
 */
export function AreaTile({ icon: Icon, hue, size = "md", className }: { icon: LucideIcon; hue: AreaHue; size?: keyof typeof SIZES; className?: string }) {
  return (
    <span aria-hidden data-slot="area-tile" className={cn("grid shrink-0 place-items-center", SIZES[size], AREA_TILE[hue], className)}>
      <Icon strokeWidth={2} />
    </span>
  );
}

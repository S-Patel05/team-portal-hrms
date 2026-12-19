import type { LucideIcon } from "lucide-react";
import { Briefcase, Inbox, ListChecks, ShieldCheck, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { AreaHue } from "./area";
import { AreaTile } from "./area-tile";
import type { MarkPieceName } from "./brand";

/** Section → default icon when a module passes only the v1 `piece`. */
const PIECE_ICON: Record<MarkPieceName, LucideIcon> = {
  stem: ListChecks,
  node: Users,
  upper: Wallet,
  lower: Briefcase,
  tick: ShieldCheck,
};
const PIECE_HUE: Record<MarkPieceName, AreaHue> = { stem: "green", node: "pink", upper: "lime", lower: "blue", tick: "slate" };

/**
 * Empty state (DIRECTION-V3 §9, §10): it teaches. One headline that says what will appear here, one
 * sentence on why it matters or what to do, and one action. The headline is in the voice face (an
 * empty or success moment); never "No data". `piece` (v1) still picks a sensible icon and area hue
 * when `icon` / `hue` are not given.
 */
export function EmptyState({
  icon,
  piece,
  hue,
  title,
  description,
  action,
  secondaryAction,
  className,
  compact,
}: {
  icon?: LucideIcon;
  /** v1: stem (my work), node (people/team), upper (finance), lower (engine), tick (admin). */
  piece?: MarkPieceName;
  /** Area colour of the tile (defaults from `piece`, else neutral slate). */
  hue?: AreaHue;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const Icon = icon ?? (piece ? PIECE_ICON[piece] : Inbox);
  const tone = hue ?? (piece ? PIECE_HUE[piece] : "slate");
  return (
    <div
      data-slot="empty"
      className={cn(
        "flex flex-col items-center rounded-[var(--r-card)] border border-dashed border-line-strong bg-surface text-center",
        compact ? "gap-3 px-4 py-6" : "gap-4 px-6 py-10",
        className,
      )}
    >
      <AreaTile icon={Icon} hue={tone} size={compact ? "md" : "lg"} />
      <div className="max-w-[46ch]">
        <h3 className={cn("font-voice text-ink", compact ? "text-[1.125rem] leading-snug" : "text-[1.375rem] leading-tight")}>{title}</h3>
        {description && <p className={cn("mt-1.5 text-ink-2", compact ? "text-ui font-normal" : "text-body")}>{description}</p>}
      </div>
      {(action || secondaryAction) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      )}
    </div>
  );
}

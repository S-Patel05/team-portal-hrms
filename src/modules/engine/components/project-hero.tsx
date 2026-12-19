import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import type { AreaHue } from "@/components/shell/area";
import { RouteLine, type RouteStation } from "@/components/shell/route-line";
import { cn } from "@/lib/utils";

/**
 * The project hero (DIRECTION-V3 §9 Hero panel, SURFACE-GUIDE §13): the one tinted zone on the project
 * overview, because a project is a live process. An area tile, ONE sentence about where the project is
 * (the voice face), one support line, ONE action, then the work as a route line in line form. The
 * sentence and stations come from live state only; nothing that has not happened is drawn as done.
 */
export function ProjectHero({
  icon,
  hue = "blue",
  sentence,
  support,
  action,
  stations,
  ai,
  className,
}: {
  icon: LucideIcon;
  hue?: AreaHue;
  sentence: ReactNode;
  support?: ReactNode;
  action?: ReactNode;
  stations: RouteStation[];
  /** AI is working right now: the tile turns AI purple (purple means AI only). */
  ai?: boolean;
  className?: string;
}) {
  return (
    <section aria-label="Where this project is" className={cn("kw-hero overflow-hidden", className)}>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:gap-5 md:p-7">
        {ai ? (
          <span aria-hidden className="grid size-12 shrink-0 place-items-center rounded-[var(--r-tile)] bg-ai-bg text-ai-ink [&>svg]:size-6">
            {(() => {
              const Icon = icon;
              return <Icon strokeWidth={2} />;
            })()}
          </span>
        ) : (
          <AreaTile icon={icon} hue={hue} size="lg" className="bg-surface" />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="kw-hero-sentence max-w-[34ch] text-ink">{sentence}</h2>
          {support && <p className="mt-2 max-w-[62ch] text-body text-ink-2">{support}</p>}
          {action && <div className="mt-5 flex flex-wrap items-center gap-3">{action}</div>}
        </div>
      </div>
      {stations.length > 0 && (
        <div className="border-t border-[color-mix(in_oklab,var(--action)_14%,var(--line))] px-5 pt-5 pb-4 md:px-7 md:pb-5">
          <RouteLine stations={stations} label="Steps from client files to a proposal" />
        </div>
      )}
    </section>
  );
}

import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Section card (DIRECTION-V2 §2.5): a white card with a 1px border and a soft shadow. The head
 * carries a 16px semibold title, an optional count pill, a one-line description under the title
 * and actions on the right, ruled off from the body. `variant="plain"` is a heading plus content
 * with no surface (a group inside a card, never a card inside a card). `flush` is the dashed
 * placeholder card. `index` joins the page's arrival fade.
 */
export function Section({
  title,
  description,
  count,
  actions,
  children,
  variant = "surface",
  className,
  contentClassName,
  id,
  index,
  error,
  tour,
}: {
  title?: ReactNode;
  description?: ReactNode;
  /** A count beside the title ("Approvals 3"). */
  count?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  variant?: "surface" | "plain" | "flush";
  className?: string;
  contentClassName?: string;
  id?: string;
  /** Position in the page's arrival order (reading order). */
  index?: number;
  /** Draw the card as an error surface (red border and tint). */
  error?: boolean;
  /** A `data-tour` anchor for the guided tour (src/modules/tour). */
  tour?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  const surface = variant !== "plain";
  return (
    <section
      id={id}
      data-tour={tour}
      aria-labelledby={title ? headingId : undefined}
      data-slot="slab"
      className={cn(surface && "slab", variant === "flush" && "slab--flush", error && "slab--bad", index !== undefined && "kw-settle", className)}
      style={index !== undefined ? ({ "--i": index } as CSSProperties) : undefined}
    >
      {(title || actions) && (
        <div className={cn("flex items-center justify-between gap-4", surface ? "slab__head" : "mb-3")}>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              {title && (
                <h2 id={headingId} className="kw-sub min-w-0 truncate text-ink">
                  {title}
                </h2>
              )}
              {count !== undefined && count !== null && count !== false && (
                <span className="tabular shrink-0 text-meta font-semibold text-ink-3">{count}</span>
              )}
            </div>
            {description && <p className="mt-0.5 line-clamp-2 text-ui font-normal text-ink-muted">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2 text-ui">{actions}</div>}
        </div>
      )}
      <div className={cn(surface && "slab__body", contentClassName)}>{children}</div>
    </section>
  );
}

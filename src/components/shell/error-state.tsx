"use client";

import type { ReactNode } from "react";
import { CircleAlert, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Error state (DIRECTION-V3 §9, §10): what failed, why if known, what still works, and Try again.
 * Plain words; technical codes only as a small reference for the admin. `inline` renders a compact row
 * for errors inside a list or panel.
 */
export function ErrorState({
  title = "Couldn’t load this",
  description = "Something didn’t answer in time. The rest of the page still works.",
  onRetry,
  alternative,
  digest,
  className,
  compact,
  inline,
}: {
  title?: string;
  description?: ReactNode;
  onRetry?: () => void;
  /** An alternative route, as a link ("Open the directory"). */
  alternative?: ReactNode;
  digest?: string;
  className?: string;
  compact?: boolean;
  /** Render as an inline error row inside a list or panel. */
  inline?: boolean;
}) {
  if (inline) {
    return (
      <div role="alert" className={cn("flex min-h-11 items-center gap-3 rounded-[var(--r-control)] bg-bad-bg px-3 text-ui", className)}>
        <CircleAlert className="size-[1.125rem] shrink-0 text-bad-ink" aria-hidden />
        <span className="min-w-0 flex-1 text-ink">
          <span className="font-semibold text-bad-ink">{title}</span>
          {description && <span className="font-normal text-ink-2"> · {description}</span>}
        </span>
        {onRetry && (
          <Button variant="quiet" size="sm" onClick={onRetry}>
            <RotateCw aria-hidden /> Try again
          </Button>
        )}
      </div>
    );
  }
  return (
    <div role="alert" data-slot="error" className={cn("flex items-start gap-4 rounded-[var(--r-card)] border border-[color-mix(in_oklab,var(--bad-solid)_35%,var(--line))] bg-surface shadow-1", compact ? "p-4" : "p-5", className)}>
      <span className="grid size-10 shrink-0 place-items-center rounded-[12px] bg-bad-bg text-bad-ink">
        <CircleAlert className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 max-w-[60ch]">
        <h3 className="kw-sub text-ink">{title}</h3>
        {description && <p className="mt-1 text-body text-ink-2">{description}</p>}
        {digest && <p className="mt-1.5 text-meta text-ink-3">Reference for your admin: {digest}</p>}
        {(onRetry || alternative) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RotateCw aria-hidden /> Try again
              </Button>
            )}
            {alternative}
          </div>
        )}
      </div>
    </div>
  );
}

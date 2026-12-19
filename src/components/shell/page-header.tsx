import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TwoClocks } from "./live-clock";

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * Page header (DIRECTION-V3 §9): breadcrumbs only when nested, the page title (28px Geist, 24 on
 * phones), one line that says what the page is for, then small facts; on the right at most ONE filled
 * button (the rest outline or in a ••• menu) and a "?" help button where the page has terms to explain.
 * Variants:
 *   operate  (default) app pages
 *   read     document pages (the document card starts right under it)
 *   persuade full-screen moments (denied, forbidden): a larger title
 * `description` / `actions` remain as aliases of `standfirst` / `tools`.
 */
export function PageHeader({
  title,
  standfirst,
  description,
  tools,
  actions,
  breadcrumbs,
  folio,
  clocks,
  timeZone,
  meta,
  variant = "operate",
  className,
  settle = true,
  help,
}: {
  /** A "?" HelpPopover (or similar) beside the title when the page uses terms people may not know. */
  help?: ReactNode;
  title: ReactNode;
  /** One sentence that says what this page is for or what is true right now. */
  standfirst?: ReactNode;
  /** @deprecated alias of `standfirst` */
  description?: ReactNode;
  /** Right-hand actions: the page's primary action last. */
  tools?: ReactNode;
  /** @deprecated alias of `tools` */
  actions?: ReactNode;
  breadcrumbs?: Crumb[];
  /** Small facts line (section, counts, date). */
  folio?: ReactNode;
  /** Show the two clocks in the facts line when the page has a time dimension. */
  clocks?: boolean;
  /** The actor's zone, shown first in the clocks. */
  timeZone?: string;
  /** Small inline facts under the description (state badges, counts). */
  meta?: ReactNode;
  variant?: "operate" | "read" | "persuade";
  className?: string;
  /** Join the page's arrival fade (index 0). */
  settle?: boolean;
}) {
  const sf = standfirst ?? description;
  const right = tools ?? actions;
  return (
    <header
      data-tour="page.header"
      data-variant={variant}
      className={cn(
        "kw-masthead flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-6",
        variant === "persuade" ? "mb-8" : "mb-6 lg:mb-8",
        settle && "kw-settle",
        className,
      )}
      style={settle ? ({ "--i": 0 } as React.CSSProperties) : undefined}
    >
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-2">
            <ol className="flex flex-wrap items-center gap-1 text-meta text-ink-2">
              {breadcrumbs.map((c, i) => (
                <li key={`${c.label}-${i}`} className="flex items-center gap-1">
                  {c.href ? (
                    <Link href={c.href} className="inline-flex min-h-7 items-center rounded-[6px] font-medium fine:hover:text-ink fine:hover:underline coarse:min-h-11">
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current="page" className="font-semibold text-ink">
                      {c.label}
                    </span>
                  )}
                  {i < breadcrumbs.length - 1 && <ChevronRight aria-hidden className="size-3.5 text-ink-3" />}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="flex items-center gap-2">
          <h1 className={cn("kw-display text-ink", variant === "persuade" && "md:text-[2rem]")}>{title}</h1>
          {help}
        </div>
        {sf && <div className="kw-standfirst mt-2">{sf}</div>}
        {(folio || clocks) && (
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-ui font-normal text-ink-2">
            {folio}
            {folio && clocks && <span aria-hidden className="text-ink-3 xl:hidden">·</span>}
            {clocks && <TwoClocks timeZone={timeZone} className="text-ui xl:hidden" />}
          </p>
        )}
        {meta && <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-ui">{meta}</div>}
      </div>
      {right && <div data-tour="page.actions" className="flex shrink-0 flex-wrap items-center gap-2">{right}</div>}
    </header>
  );
}

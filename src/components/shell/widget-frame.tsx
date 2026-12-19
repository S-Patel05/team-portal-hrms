import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Section } from "./section";

/**
 * Dashboard widget card (DIRECTION-V2 §2.7): one white card with a title, an optional count pill or
 * description line, and at most one "View all" link in the brand colour. Widgets render list rows,
 * a table, a figure or a form inside; never a card inside the card.
 *
 *   <WidgetFrame title="Today's work" count="All tasks, 11" more={{ href: "/tasks", label: "All tasks" }} index={2}>…</WidgetFrame>
 */
export function WidgetFrame({
  title,
  count,
  description,
  more,
  actions,
  index,
  children,
  id,
  flush,
  error,
}: {
  title: ReactNode;
  count?: ReactNode;
  description?: ReactNode;
  more?: { href: string; label: ReactNode };
  actions?: ReactNode;
  /** Position in the dashboard's settle (reading order). */
  index?: number;
  children: ReactNode;
  id?: string;
  /** No surface: for an empty-state slab or a paper sheet that draws its own. */
  flush?: boolean;
  error?: boolean;
}) {
  return (
    <Section
      id={id}
      title={title}
      count={count}
      description={description}
      index={index}
      error={error}
      variant={flush ? "plain" : "surface"}
      actions={
        actions ??
        (more ? (
          <Link href={more.href} className="kw-control inline-flex min-h-9 items-center gap-1 rounded-[10px] px-2.5 text-ui font-semibold text-action-ink fine:hover:bg-action-tint coarse:min-h-11">
            {more.label}
            <ChevronRight className="size-4" aria-hidden />
          </Link>
        ) : undefined)
      }
    >
      {children}
    </Section>
  );
}

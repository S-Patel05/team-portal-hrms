import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Ledger rows (DIRECTION.md §5.3): the dense list inside a slab. A grid row on a hairline:
 * label (Muted) · figure (Ink, tabular) · state (glyph + word) · quiet action. 40px, 52px with
 * a second line; a hover wash only when the row is a link, and only on fine pointers.
 *
 *   <Ledger>
 *     <LedgerRow label="Clocked in" value="09:04" />
 *     <LedgerRow label="Yesterday" value="8 h 52 m" meta="On time" action={<Button variant="quiet" size="sm">Correct</Button>} />
 *   </Ledger>
 */
export function Ledger({ children, className, ...rest }: React.ComponentProps<"div">) {
  return (
    <div className={cn("ledger", className)} {...rest}>
      {children}
    </div>
  );
}

export function LedgerRow({
  label,
  value,
  meta,
  state,
  action,
  href,
  lines = 1,
  className,
  children,
}: {
  /** Left column: the label, or a richer leading block (avatar + name). */
  label?: ReactNode;
  /** Right column figure, tabular. */
  value?: ReactNode;
  /** Second line under the label, Cell Muted. */
  meta?: ReactNode;
  /** A state mark (StatusBadge) placed before the figure. */
  state?: ReactNode;
  /** A quiet action at the end of the row. */
  action?: ReactNode;
  /** Makes the whole row a link (hover wash). */
  href?: string;
  lines?: 1 | 2;
  className?: string;
  children?: ReactNode;
}) {
  const inner = (
    <>
      <div className="min-w-0">
        {label !== undefined && <div className={cn("min-w-0 truncate text-body", meta ? "text-ink" : "text-ink-muted")}>{label}</div>}
        {meta && <div className="mt-0.5 truncate text-cell text-ink-muted">{meta}</div>}
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {state}
        {value !== undefined && <span className="tabular text-right text-body text-ink">{value}</span>}
        {action}
      </div>
    </>
  );
  const cls = cn("ledger-row", lines === 2 && "ledger-row--two", href && "ledger-row--link", className);
  return href ? (
    <Link href={href} className={cls}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

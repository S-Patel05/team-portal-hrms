import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface KeyValueItem {
  label: ReactNode;
  value: ReactNode;
  /** Span both columns on wide layouts. */
  wide?: boolean;
}

/**
 * Record facts as ledger rows (DIRECTION.md §5.3, §7): a 112px key column in Muted, the value
 * in Ink, 36px rows on hairlines. `columns` keeps its meaning for wide detail panes (two or
 * three ledgers side by side); each column is still a list of rows, never a grid of tiles.
 */
export function KeyValueGrid({ items, columns = 1, className }: { items: KeyValueItem[]; columns?: 1 | 2 | 3; className?: string }) {
  return (
    <dl
      className={cn(
        "grid gap-x-8",
        columns === 1 && "grid-cols-1",
        columns === 2 && "grid-cols-1 md:grid-cols-2",
        columns === 3 && "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
        className,
      )}
    >
      {items.map((item, i) => (
        <div
          key={i}
          className={cn("grid min-h-9 grid-cols-[7rem_minmax(0,1fr)] items-baseline gap-x-4 border-b border-line py-1.5 text-body last:border-0", item.wide && "md:col-span-2 xl:col-span-full")}
        >
          <dt className="text-cell text-ink-muted">{item.label}</dt>
          <dd className="min-w-0 break-words text-ink">{item.value ?? <span className="text-ink-muted">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

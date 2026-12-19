import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading states (DIRECTION.md §8): the surface keeps its shape and breathes. Placeholders
 * match the final row heights so loading never shifts layout; `aria-busy` sits on the surface.
 */

/** A slab of ledger rows: masthead lines, then rows at 40px. */
export function ListSkeleton({ rows = 5, head = true }: { rows?: number; head?: boolean }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-live="polite" aria-label="Loading">
      {head && (
        <div className="space-y-3">
          <Skeleton className="h-7 w-72 max-w-full" />
          <Skeleton className="h-2.5 w-[28rem] max-w-full" />
        </div>
      )}
      <div className="slab px-5">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="flex min-h-10 items-center justify-between gap-6 border-b border-line last:border-0">
            <Skeleton className="h-2.5" style={{ width: `${34 + ((i * 17) % 30)}%` }} />
            <Skeleton className="h-2.5 w-20" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading the list</span>
    </div>
  );
}

/** The reader: outline bars, a paper sheet with ruled placeholder lines, a comments rail. */
export function DocBodySkeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)] xl:grid-cols-[12.5rem_minmax(0,1fr)_17.5rem]" aria-busy="true" aria-live="polite" aria-label="Loading the specification">
      <div className="hidden space-y-3 lg:block">
        <Skeleton className="h-8" />
        {Array.from({ length: 9 }).map((_, i) => (
          <Skeleton key={i} className="h-2.5" style={{ width: `${55 + ((i * 13) % 40)}%` }} />
        ))}
      </div>
      <div className="sheet px-5 py-6 md:px-11 md:py-12">
        <div className="mb-7 flex justify-between border-b border-sheet-line pb-3">
          <Skeleton className="h-2.5 w-48 bg-sheet-line" />
          <Skeleton className="h-2.5 w-24 bg-sheet-line" />
        </div>
        <Skeleton className="h-6 w-1/2 bg-sheet-line" />
        <div className="mt-5 space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-2.5 bg-sheet-line" style={{ width: `${i === 5 ? 46 : 88 + ((i * 7) % 12)}%` }} />
          ))}
        </div>
        <div className="mt-10 border-t border-sheet-line pt-6">
          <Skeleton className="h-2.5 w-40 bg-sheet-line" />
          <Skeleton className="mt-3 h-4 w-2/3 bg-sheet-line" />
          <div className="mt-3 space-y-3">
            <Skeleton className="h-2.5 w-full bg-sheet-line" />
            <Skeleton className="h-2.5 w-11/12 bg-sheet-line" />
          </div>
        </div>
      </div>
      <div className="hidden space-y-4 xl:block">
        <Skeleton className="h-4 w-28" />
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="space-y-2 border-t border-line pt-3">
            <Skeleton className="h-2.5 w-3/4" />
            <Skeleton className="h-2.5 w-full" />
            <Skeleton className="h-2.5 w-2/3" />
          </div>
        ))}
      </div>
      <span className="sr-only">Loading the specification</span>
    </div>
  );
}

import { Skeleton } from "@/components/ui/skeleton";

/** Breathing placeholder rows inside a slab body (DIRECTION.md §8): label/value widths, final row heights. */
export function LedgerSkeleton({ rows = 4, two }: { rows?: number; two?: boolean }) {
  return (
    <div className="ledger" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={two ? "ledger-row ledger-row--two" : "ledger-row"}>
          <span className="flex min-w-0 flex-col gap-1.5">
            <Skeleton style={{ width: `${44 + ((i * 17) % 30)}%` }} />
            {two && <Skeleton className="h-2" style={{ width: `${28 + ((i * 11) % 24)}%` }} />}
          </span>
          <Skeleton className="w-14" />
        </div>
      ))}
    </div>
  );
}

/** A loading slab: keeps its head, breathes its rows, never shifts layout. */
export function SlabSkeleton({ title, rows = 4, two, className }: { title: string; rows?: number; two?: boolean; className?: string }) {
  return (
    <section className={`slab ${className ?? ""}`} aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
      <div className="slab__head">
        <h2 className="kw-sub text-ink">{title}</h2>
      </div>
      <div className="slab__body">
        <LedgerSkeleton rows={rows} two={two} />
      </div>
    </section>
  );
}

/** The elicitation tab while it loads: the two top slabs and the register. */
export function PageSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading elicitation">
      <p className="sr-only" aria-live="polite">
        Loading elicitation
      </p>
      <div className="grid gap-5 lg:grid-cols-[7fr_5fr]">
        <section className="slab">
          <div className="slab__head">
            <h2 className="kw-sub text-ink">Ambiguity</h2>
          </div>
          <div className="slab__body space-y-4">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-1.5 w-full" />
            <Skeleton className="w-2/3" />
          </div>
        </section>
        <SlabSkeleton title="Next step" rows={4} />
      </div>
      <SlabSkeleton title="Questions" rows={5} two />
    </div>
  );
}

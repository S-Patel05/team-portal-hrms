import { PageHeader } from "@/components/shell/page-header";

/** Loading view (DIRECTION.md §8), shown behind Suspense once the page has decided access: the masthead keeps its title; the list slab breathes bars at the final row heights. */
export function TasksLoadingView() {
  return (
    <div aria-busy="true">
      <p className="sr-only" aria-live="polite">
        Loading your action items
      </p>
      <PageHeader title="Action items" standfirst={<span className="kw-bar mt-1.5 w-[32ch] max-w-full" aria-hidden />} settle={false} />
      <div className="space-y-5">
        <div className="flex h-10 items-end gap-6 border-b border-line-strong" aria-hidden>
          <span className="kw-bar mb-3 w-20" />
          <span className="kw-bar mb-3 w-28" />
          <span className="kw-bar mb-3 w-14" />
        </div>
        <div className="slab overflow-hidden" aria-hidden>
          {[0, 1].map((g) => (
            <div key={g} className={g > 0 ? "border-t border-line-strong" : undefined}>
              <div className="px-5 pt-4 pb-2">
                <span className="kw-bar w-16" />
              </div>
              <ul className="ledger pb-1.5">
                {[0, 1, 2].map((i) => (
                  <li key={i} className="flex h-10 items-center gap-3 px-5">
                    <span className="sq" />
                    <span className="kw-bar" style={{ width: `${34 + ((i * 11 + g * 7) % 30)}%` }} />
                    <span className="kw-bar ml-auto w-16" />
                    <span className="kw-bar w-24" />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

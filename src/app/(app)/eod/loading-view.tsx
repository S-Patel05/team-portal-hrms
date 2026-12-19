import { PageHeader } from "@/components/shell/page-header";

/** Loading view (DIRECTION.md §8), shown behind Suspense once the page has decided access: the masthead keeps its title; the composer slab breathes bars in three columns. */
export function EodLoadingView() {
  return (
    <div aria-busy="true">
      <p className="sr-only" aria-live="polite">
        Loading your end-of-day report
      </p>
      <PageHeader title="End-of-day report" standfirst={<span className="kw-bar mt-1.5 w-[40ch] max-w-full" aria-hidden />} settle={false} />
      <div className="slab overflow-hidden" aria-hidden>
        <div className="slab__head pb-3">
          <span className="kw-bar w-24" />
        </div>
        <div className="grid grid-cols-1 border-t border-line md:grid-cols-3 md:divide-x md:divide-line">
          {[0, 1, 2].map((c) => (
            <div key={c} className="space-y-3 px-5 py-4">
              <span className="kw-bar w-20" />
              <span className="kw-bar w-[70%]" />
              <span className="kw-bar w-[55%]" />
              <span className="kw-bar w-[62%]" />
            </div>
          ))}
        </div>
        <div className="space-y-3 border-t border-line px-5 py-4">
          <span className="kw-bar w-16" />
          <span className="kw-bar w-[46%]" />
        </div>
      </div>
    </div>
  );
}

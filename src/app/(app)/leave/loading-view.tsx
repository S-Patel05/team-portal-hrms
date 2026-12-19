import { PageHeader } from "@/components/shell/page-header";

/** Loading view (DIRECTION.md §8), shown behind Suspense once the page has decided access: the masthead keeps its title; the balances slab and the requests table breathe bars. */
export function LeaveLoadingView() {
  return (
    <div aria-busy="true">
      <p className="sr-only" aria-live="polite">
        Loading your leave
      </p>
      <PageHeader title="Leave" standfirst={<span className="kw-bar mt-1.5 w-[36ch] max-w-full" aria-hidden />} settle={false} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[7fr_5fr]" aria-hidden>
        <div className="space-y-5">
          <div className="slab">
            <div className="slab__head">
              <span className="kw-bar w-32" />
            </div>
            <ul className="slab__body ledger">
              {[0, 1, 2, 3].map((i) => (
                <li key={i} className="flex h-[3.25rem] items-center gap-6">
                  <span className="kw-bar w-28" />
                  <span className="kw-bar ml-auto hidden w-40 md:block" />
                  <span className="kw-bar w-24" />
                </li>
              ))}
            </ul>
          </div>
          <div className="slab overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex h-8 items-center gap-6 border-t border-line px-5 first:border-t-0">
                <span className="kw-bar w-32" />
                <span className="kw-bar w-20" />
                <span className="kw-bar w-14" />
                <span className="kw-bar ml-auto w-20" />
              </div>
            ))}
          </div>
        </div>
        <div className="slab">
          <div className="slab__head">
            <span className="kw-bar w-28" />
          </div>
          <ul className="slab__body ledger">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex h-[3.25rem] items-center gap-4">
                <span className="kw-bar w-36" />
                <span className="kw-bar ml-auto w-16" />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

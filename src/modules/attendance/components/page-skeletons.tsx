/**
 * Route loading states (DIRECTION.md §8): each mirrors its page so nothing shifts when data
 * arrives. The masthead keeps its rule, every slab keeps its head, and 10px Line bars breathe
 * at label / value widths with `aria-busy` on the surface. Never a centred spinner.
 */
function Masthead({ title, standfirst }: { title: string; standfirst: number }) {
  return (
    <div className="mb-8 border-b border-line-strong pb-5">
      <span className="kw-bar h-3 w-32" />
      <h1 className="kw-display mt-3 text-ink">{title}</h1>
      <span className="kw-bar mt-3 h-4 max-w-full" style={{ width: `${standfirst}rem` }} />
    </div>
  );
}

function SlabHead({ title, meta = true }: { title: string; meta?: boolean }) {
  return (
    <div className="slab__head">
      <h2 className="kw-sub flex-1 text-ink">{title}</h2>
      {meta && <span className="text-cell text-ink-muted">Loading</span>}
    </div>
  );
}

function LedgerBars({ rows, two }: { rows: number; two?: boolean }) {
  return (
    <div className="ledger" aria-hidden>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className={two ? "ledger-row ledger-row--two" : "ledger-row"}>
          <span className="kw-bar" style={{ width: `${40 + ((i * 17) % 32)}%` }} />
          <span className="kw-bar w-14" />
        </div>
      ))}
    </div>
  );
}

function TableBars({ rows, cols }: { rows: number; cols: number }) {
  return (
    <table className="w-full" aria-hidden>
      <tbody>
        {Array.from({ length: rows }).map((_, i) => (
          <tr key={i} className="border-b border-line last:border-0">
            {Array.from({ length: cols }).map((_, j) => (
              <td key={j} className="h-8 px-2 first:pl-0 last:pr-0">
                <span className="kw-bar" style={{ width: `${j === 0 ? 72 : 36 + ((i * 7 + j * 13) % 40)}%` }} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AttendanceSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading attendance">
      <Masthead title="Attendance" standfirst={36} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <section className="slab lg:col-span-7">
          <SlabHead title="Today" />
          <div className="slab__body">
            <span className="kw-bar w-44" />
            <span className="kw-bar mt-4 h-9 w-40" />
            <span className="kw-bar mt-6 h-1.5 w-full" />
            <span className="kw-bar mt-4 w-72 max-w-full" />
            <div className="mt-6 flex gap-2">
              <span className="kw-bar h-9 w-40" />
              <span className="kw-bar ml-auto h-9 w-28" />
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <LedgerBars rows={1} two />
            </div>
          </div>
        </section>
        <div className="flex flex-col gap-5 lg:col-span-5">
          <section className="slab">
            <SlabHead title="This week" />
            <div className="slab__body">
              <LedgerBars rows={5} two />
            </div>
          </section>
          <section className="slab">
            <SlabHead title="Corrections" />
            <div className="slab__body">
              <LedgerBars rows={1} two />
            </div>
          </section>
        </div>
      </div>
      <section className="slab mt-5">
        <SlabHead title="Last three weeks" />
        <div className="slab__body">
          <TableBars rows={8} cols={7} />
        </div>
      </section>
    </div>
  );
}

export function TimesheetSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading timesheet">
      <Masthead title="Timesheet" standfirst={30} />
      <div className="mb-5 flex gap-6 border-b border-line">
        <span className="kw-bar mb-3 w-24" />
        <span className="kw-bar mb-3 w-12" />
      </div>
      <div className="flex items-center gap-3">
        <span className="kw-bar h-9 w-36" />
        <span className="kw-bar h-9 w-64" />
      </div>
      <section className="slab mt-5">
        <SlabHead title="This period" />
        <div className="slab__body">
          <TableBars rows={7} cols={5} />
        </div>
      </section>
    </div>
  );
}

export function WorkingNowSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading who is working now">
      <Masthead title="Working now" standfirst={32} />
      <div className="flex flex-wrap gap-1.5 border-b border-line pb-3">
        {[20, 24, 20, 14].map((w, i) => (
          <span key={i} className="kw-bar h-7" style={{ width: `${w * 0.25}rem` }} />
        ))}
      </div>
      <section className="slab mt-5">
        <SlabHead title="Shifts across your offices" />
        <div className="slab__body">
          <LedgerBars rows={8} two />
        </div>
      </section>
    </div>
  );
}

export function CorrectionSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Loading correction">
      <Masthead title="Correction" standfirst={28} />
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        <section className="slab lg:col-span-7">
          <SlabHead title="Requested change" />
          <div className="slab__body">
            <LedgerBars rows={5} />
          </div>
        </section>
        <section className="slab lg:col-span-5">
          <SlabHead title="Approval" />
          <div className="slab__body">
            <LedgerBars rows={2} two />
          </div>
        </section>
      </div>
    </div>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * A plain GET filter row (works without JavaScript, shareable URLs): a search box and Apply always
 * in view; the labelled pickers and date range behind "More filters", open whenever one is in use.
 */
const control =
  "h-9 w-full rounded-md border border-line-control bg-input-fill px-2.5 text-ui text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring coarse:h-11";

export function FilterSelect({ name, label, value, options, all }: { name: string; label: string; value?: string; options: { value: string; label: string }[]; all: string }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-cell text-ink-muted">{label}</span>
      <select name={name} defaultValue={value ?? ""} className={control}>
        <option value="">{all}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function FilterBar({ action, children, q, from, to, clearHref, active, dates = true, moreActive }: { action: string; children?: ReactNode; q?: string; from?: string; to?: string; clearHref: string; active: boolean; dates?: boolean; moreActive?: boolean }) {
  const open = moreActive ?? Boolean(active && (from || to || !q));
  return (
    <form action={action} method="get" role="search" aria-label="Filter" className="slab mb-5 px-4 py-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-48 flex-1 flex-col gap-1">
          <span className="sr-only">Search</span>
          <span className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
            <input type="search" name="q" defaultValue={q ?? ""} placeholder="Search description, payee or note" aria-label="Search" className={`${control} pl-8`} />
          </span>
        </label>
        <Button type="submit" variant="outline">
          Apply
        </Button>
        {active && (
          <Button asChild variant="quiet">
            <Link href={clearHref}>Clear filters</Link>
          </Button>
        )}
      </div>
      <details open={open || undefined} className="group mt-2">
        <summary className="inline-flex h-8 cursor-pointer list-none items-center gap-1 rounded-md px-1 text-ui font-medium text-ink-2 focus-visible:outline-2 focus-visible:outline-ring coarse:h-11 [&::-webkit-details-marker]:hidden">
          More filters
          <ChevronDown className="size-4 transition-transform duration-(--dur-ui) group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))]">
          {children}
          {dates && (
            <>
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-cell text-ink-muted">From</span>
                <input type="date" name="from" defaultValue={from ?? ""} className={control} />
              </label>
              <label className="flex min-w-0 flex-col gap-1">
                <span className="text-cell text-ink-muted">To</span>
                <input type="date" name="to" defaultValue={to ?? ""} className={control} />
              </label>
            </>
          )}
        </div>
      </details>
    </form>
  );
}

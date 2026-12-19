import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { fmtClock, fmtListDay } from "@/platform/time/display";

/**
 * Rows for the documents surfaces (exports, client links, demos), in the v3 row anatomy
 * (DIRECTION-V3 §9 "Sentence row", SURFACE-GUIDE §0): tile or face · line 1 names the thing ·
 * line 2 says what happened as a sentence · a fixed status column · the actions. On phones the row
 * becomes a card: tile and words on top, status and actions underneath, every target 44px.
 */
export function OutputList({ children, className, label, ...rest }: React.ComponentProps<"ul"> & { label?: string }) {
  return (
    <ul aria-label={label} className={cn("divide-y divide-line", className)} {...rest}>
      {children}
    </ul>
  );
}

export function OutputRow({
  lead,
  title,
  sentence,
  status,
  actions,
  children,
  busy,
  className,
}: {
  /** An AreaTile, a face or a thumbnail. */
  lead: ReactNode;
  /** Line 1: names the thing (16px, 600). */
  title: ReactNode;
  /** Line 2: what happened, as a sentence (15px, ink-2). */
  sentence?: ReactNode;
  /** One StatusBadge (or two stacked when a second fact matters, such as "Out of date"). */
  status?: ReactNode;
  /** Real buttons or links; the first is the row's main action. */
  actions?: ReactNode;
  /** Extra lines under the sentence (an error, nested acknowledgements). */
  children?: ReactNode;
  /** Something is being made for this row right now (a drawn line, no spinner). */
  busy?: boolean;
  className?: string;
}) {
  return (
    <li
      aria-busy={busy || undefined}
      className={cn(
        "relative grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 py-4 first:pt-1 last:pb-1",
        "lg:grid-cols-[auto_minmax(0,1fr)_minmax(9.5rem,auto)_auto] lg:items-center lg:gap-x-5",
        className,
      )}
    >
      <div className="row-span-1 self-start pt-0.5">{lead}</div>
      <div className="min-w-0">
        <p className="text-row text-pretty text-ink">{title}</p>
        {sentence && <p className="mt-0.5 text-body text-pretty text-ink-2">{sentence}</p>}
        {children}
      </div>
      {(status || actions) && (
        <div className="col-start-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 lg:col-span-2 lg:col-start-3 lg:grid lg:grid-cols-subgrid lg:items-center">
          <div className="flex flex-wrap items-center gap-2">{status}</div>
          {actions && <div className="flex flex-wrap items-center gap-2 lg:justify-end">{actions}</div>}
        </div>
      )}
      {busy && <span aria-hidden className="kw-saving" />}
    </li>
  );
}

/** "Tue 2 Dec · 9:04 AM" in the reader's zone (DIRECTION-V3 §10 formats). */
export function whenText(iso: string | Date, timeZone: string): string {
  return `${fmtListDay(iso, timeZone)} · ${fmtClock(iso, timeZone)}`;
}

/** "Tue 2 Dec" in the reader's zone. */
export function dayText(iso: string | Date, timeZone: string): string {
  return fmtListDay(iso, timeZone);
}

/** A file size people read: "366 KB", "1.2 MB". */
export function sizeText(n: number | null | undefined): string {
  if (!n) return "";
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

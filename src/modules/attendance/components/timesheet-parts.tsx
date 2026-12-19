import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { addDaysToDate, localDate } from "@/platform/time";
import { weeklySubtotals, type TimesheetDay, type TimesheetTotals } from "../rules";
import type { TimesheetSessionRow } from "../service";
import { SessionFlags } from "./session-flags";
import { fmtDay, fmtDuration, fmtRange, fmtTime, plural } from "./format";

export type Period = "week" | "month";

function shiftMonth(date: string, delta: number) {
  const [y, m] = date.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 10);
}

/**
 * Period control (DIRECTION.md §11.5): Week · Month as a segmented control, previous / next
 * as outline icon buttons around the range figure, "This week" as a quiet action when the
 * view has left the current period. All links, so the URL carries the state; no animation.
 */
export function PeriodNav({ basePath, params, period, anchor, from, to, today }: { basePath: string; params: Record<string, string | undefined>; period: Period; anchor: string; from: string; to: string; today: string }) {
  const href = (p: Partial<{ period: Period; date: string }>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...params, period: p.period ?? period, date: p.date ?? anchor })) if (v) q.set(k, v);
    return `${basePath}?${q.toString()}`;
  };
  const prev = period === "week" ? addDaysToDate(anchor, -7) : shiftMonth(anchor, -1);
  const next = period === "week" ? addDaysToDate(anchor, 7) : shiftMonth(anchor, 1);
  const isCurrent = today >= from && today <= to;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <nav aria-label="Period" className="inline-flex h-9 rounded-sm bg-slab-2 p-[3px] coarse:h-11">
        {(["week", "month"] as const).map((p) => (
          <Link
            key={p}
            href={href({ period: p })}
            aria-current={period === p ? "page" : undefined}
            className={cn(
              "kw-control inline-flex h-full items-center rounded-[3px] px-3 text-ui transition-colors duration-(--dur-ui) ease-out",
              period === p ? "bg-slab text-ink shadow-slab" : "text-ink-muted fine:hover:text-ink",
            )}
          >
            {p === "week" ? "Week" : "Month"}
          </Link>
        ))}
      </nav>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon-sm" className="coarse:size-11" asChild>
          <Link href={href({ date: prev })} aria-label={`Previous ${period}`}>
            <ChevronLeft />
          </Link>
        </Button>
        <span className="tabular min-w-[11rem] px-1 text-center text-body text-ink">{fmtRange(from, to)}</span>
        <Button variant="outline" size="icon-sm" className="coarse:size-11" asChild>
          <Link href={href({ date: next })} aria-label={`Next ${period}`}>
            <ChevronRight />
          </Link>
        </Button>
      </div>
      {!isCurrent && (
        <Button variant="outline" size="sm" asChild>
          <Link href={href({ date: today })}>This {period}</Link>
        </Button>
      )}
    </div>
  );
}

type Day = TimesheetDay<TimesheetSessionRow>;

function dayWord(d: Day, today: string): React.ReactNode {
  const counted = d.sessions.filter((s) => s.status !== "superseded");
  if (counted.length > 0) {
    const sorted = [...d.sessions].sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
    return (
      <div className="flex flex-col items-start gap-y-1">
        {sorted.map((s) => (
          <SessionFlags key={s.id} s={s} compact />
        ))}
      </div>
    );
  }
  if (d.absent) return <StatusBadge tone="warning">No record</StatusBadge>;
  if (!d.isShiftDay) return <span className="text-ink-2">Day off</span>;
  if (d.date > today) return null;
  return <span className="text-ink-2">Nothing yet</span>;
}

function sessionLine(s: TimesheetSessionRow, tz: string) {
  const out = s.clockOutAt ? fmtTime(s.clockOutAt, tz) : s.status === "open" ? "now" : "no clock-out";
  const plusOne = s.clockOutAt && localDate(s.clockOutAt, tz) !== localDate(s.clockInAt, tz);
  return `${fmtTime(s.clockInAt, tz)} – ${out}${plusOne ? " (next day)" : ""}`;
}

/**
 * The timesheet as a ledger (DIRECTION.md §11.5): 32px rows on hairlines, Date · Sessions ·
 * Breaks · Worked · State, the current day marked with a 2px Ink tick, week subtotals as figure
 * rows in the month view, and the totals as a figure row at the foot. Phones read the same days
 * as ledger rows.
 */
export function TimesheetDaysTable({ days, totals, timezone, period, today, caption }: { days: Day[]; totals: TimesheetTotals; timezone: string; period: Period; today: string; caption: string }) {
  const weeks = period === "month" ? weeklySubtotals(days) : [];
  const flagsSummary = [
    totals.lateCount ? plural(totals.lateCount, "late day") : null,
    totals.earlyCount ? `${totals.earlyCount} early` : null,
    totals.missingCount ? `${totals.missingCount} missing clock-out${totals.missingCount === 1 ? "" : "s"}` : null,
    totals.absentCount ? `${totals.absentCount} without a record` : null,
  ].filter(Boolean) as string[];

  const rows: React.ReactNode[] = [];
  days.forEach((d) => {
    const counted = d.sessions.filter((s) => s.status !== "superseded");
    const isToday = d.date === today;
    const quiet = !d.isShiftDay && counted.length === 0;
    const sorted = [...d.sessions].sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
    rows.push(
      <TableRow key={d.date} className={cn(isToday && "bg-raised", quiet && "text-ink-2")} aria-current={isToday ? "date" : undefined}>
        <TableCell className={cn("align-top", sorted.length > 1 && "py-1.5")}>
          <span className={quiet ? "text-ink-muted" : "text-ink"}>{fmtDay(d.date)}</span>
          {isToday && <span className="ml-2 rounded-full bg-info-bg px-2 py-0.5 text-meta font-semibold text-info-ink">Today</span>}
        </TableCell>
        <TableCell className={cn("align-top", sorted.length > 1 && "py-1.5")}>
          {sorted.length === 0 ? (
            <span className="text-ink-muted">{d.absent ? "—" : !d.isShiftDay ? "" : d.date > today ? "" : "—"}</span>
          ) : (
            <div className="tabular flex flex-col gap-y-1">
              {sorted.map((s) => (
                <span key={s.id} className={cn("whitespace-nowrap", s.status === "superseded" ? "text-ink-muted line-through decoration-line-strong" : "text-ink")}>
                  {sessionLine(s, timezone)}
                  <span className="ml-2 text-ink-muted no-underline">{s.workMode === "office" ? "Office" : "Remote"}</span>
                </span>
              ))}
            </div>
          )}
        </TableCell>
        <TableCell className={cn("tabular text-right align-top text-ink-muted", sorted.length > 1 && "py-1.5")}>{counted.length ? fmtDuration(d.breakMinutes, { short: true }) : "—"}</TableCell>
        <TableCell className={cn("tabular text-right align-top", counted.length ? "text-ink" : "text-ink-muted", sorted.length > 1 && "py-1.5")}>{counted.length ? fmtDuration(d.workedMinutes, { short: true }) : "—"}</TableCell>
        <TableCell className={cn("align-top whitespace-normal", sorted.length > 1 && "py-1.5")}>{dayWord(d, today)}</TableCell>
      </TableRow>,
    );
    const w = weeks.find((x) => x.to === d.date);
    if (w) {
      rows.push(
        <TableRow key={`w-${w.from}`} className="fine:hover:bg-transparent">
          <TableCell colSpan={3} className="text-ink-muted">
            Week of {fmtDay(w.from < days[0].date ? days[0].date : w.from)} · {plural(w.daysWorked, "day")} worked
          </TableCell>
          <TableCell className="tabular text-right text-ink">{fmtDuration(w.workedMinutes, { short: true })}</TableCell>
          <TableCell />
        </TableRow>,
      );
    }
  });

  return (
    <>
      {/* Phones: the same days as ledger rows. */}
      <ul className="ledger md:hidden" aria-label={caption}>
        {days.map((d) => {
          const counted = d.sessions.filter((s) => s.status !== "superseded");
          const isToday = d.date === today;
          const sorted = [...d.sessions].sort((a, b) => a.clockInAt.getTime() - b.clockInAt.getTime());
          return (
            <li key={d.date} className={cn("py-2.5", isToday && "-mx-4 px-4 shadow-[inset_2px_0_0_var(--ink)]")}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={cn("text-body", counted.length || d.isShiftDay ? "text-ink" : "text-ink-muted")}>
                    {fmtDay(d.date)}
                    {isToday && <span className="ml-2 text-cell text-ink-muted">today</span>}
                  </p>
                  {sorted.length > 0 ? (
                    <p className="tabular mt-0.5 text-cell text-ink-muted">
                      {sorted.map((s) => `${sessionLine(s, timezone)} · ${s.workMode === "office" ? "Office" : "Remote"}`).join(" · ")}
                      {counted.length && d.breakMinutes ? ` · ${fmtDuration(d.breakMinutes, { short: true })} breaks` : ""}
                    </p>
                  ) : null}
                  <div className="mt-1 text-cell">{dayWord(d, today)}</div>
                </div>
                <span className={cn("tabular shrink-0 text-body", counted.length ? "text-ink" : "text-ink-muted")}>{counted.length ? fmtDuration(d.workedMinutes, { short: true }) : "—"}</span>
              </div>
            </li>
          );
        })}
        <li className="flex items-center justify-between gap-3 py-3 text-body">
          <span className="text-ink-muted">
            {plural(totals.daysWorked, "day")} worked{totals.expectedMinutes ? ` · of ${fmtDuration(totals.expectedMinutes, { short: true })}` : ""}
          </span>
          <span className="tabular text-ink">{fmtDuration(totals.workedMinutes, { short: true })}</span>
        </li>
      </ul>

      <div className="hidden md:block">
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow className="fine:hover:bg-transparent">
              <TableHead className="w-36">Date</TableHead>
              <TableHead>Sessions</TableHead>
              <TableHead className="w-24 text-right">Breaks</TableHead>
              <TableHead className="w-24 text-right">Worked</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{rows}</TableBody>
          <TableFooter className="bg-transparent font-normal">
            <TableRow className="fine:hover:bg-transparent">
              <TableCell colSpan={2} className="h-10 text-ink-muted">
                {plural(totals.daysWorked, "day")} worked{totals.expectedMinutes ? ` · ${fmtDuration(totals.expectedMinutes, { short: true })} scheduled` : ""}
              </TableCell>
              <TableCell className="tabular h-10 text-right text-ink-muted">{fmtDuration(totals.breakMinutes, { short: true })}</TableCell>
              <TableCell className="tabular h-10 text-right text-body font-medium text-ink">{fmtDuration(totals.workedMinutes, { short: true })}</TableCell>
              <TableCell className="h-10 whitespace-normal text-ink-muted">{flagsSummary.length ? flagsSummary.join(" · ") : <StatusBadge tone="success">All on time</StatusBadge>}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
    </>
  );
}

/**
 * The summary strip (SURFACE-GUIDE §7): "Worked 3 days · Late 1 · No clock-out 1 · No record 2 · 1 fix
 * waiting", each as a status pill with its icon and word, only the counts that are not zero.
 */
export function TimesheetSummary({ totals, pending = 0 }: { totals: TimesheetTotals; pending?: number }) {
  const items: React.ReactNode[] = [<StatusBadge key="worked" tone="ok">{`Worked ${plural(totals.daysWorked, "day")}`}</StatusBadge>];
  if (totals.lateCount) items.push(<StatusBadge key="late" tone="wait">{`Late ${totals.lateCount}`}</StatusBadge>);
  if (totals.earlyCount) items.push(<StatusBadge key="early" tone="wait">{`Left early ${totals.earlyCount}`}</StatusBadge>);
  if (totals.missingCount) items.push(<StatusBadge key="missing" tone="bad">{`No clock-out ${totals.missingCount}`}</StatusBadge>);
  if (totals.absentCount) items.push(<StatusBadge key="absent" tone="wait" fix>{`No record ${totals.absentCount}`}</StatusBadge>);
  if (pending) items.push(<StatusBadge key="pending" tone="info">{`${pending} ${pending === 1 ? "fix" : "fixes"} waiting`}</StatusBadge>);
  return <span className="flex flex-wrap items-center gap-2">{items}</span>;
}

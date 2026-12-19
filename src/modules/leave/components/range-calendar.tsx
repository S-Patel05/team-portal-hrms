"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { initialsOf, tintFor } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import { addDaysToDate, isoWeekday } from "@/platform/time";
import type { PickerMonth } from "../picker";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

function spokenDay(iso: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

/**
 * The leave date picker (DIRECTION-V3 §9 "Dates", SURFACE-GUIDE §9): a month grid, Monday first.
 * Days off are HATCHED and never painted as selected (§4.9), holidays carry a red date and their name,
 * teammates already away show their initials in the cell, and your own booked leave is outlined
 * (approved) or striped (waiting). "Tap your first day, then your last day." Arrow keys move one day
 * or one week, Page Up / Page Down change month, Enter or Space picks (a roving tab stop, one per grid).
 * The typed First day / Last day fields beside it stay the source of truth together with this grid.
 */
export function RangeCalendar({
  month,
  data,
  loading,
  onMonthChange,
  start,
  end,
  today,
  onPick,
}: {
  month: string;
  data: PickerMonth | null;
  loading: boolean;
  onMonthChange: (month: string) => void;
  start: string;
  end: string;
  today: string;
  onPick: (date: string) => void;
}) {
  const first = `${month}-01`;
  const lead = isoWeekday(first) - 1;
  const daysInMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const cells = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => addDaysToDate(first, i)), [first, daysInMonth]);
  const [picked, setFocusDate] = useState<string>(() => (start && start.startsWith(month) ? start : today.startsWith(month) ? today : first));
  // The roving tab stop always sits inside the month on screen.
  const focusDate = picked.startsWith(month) ? picked : start && start.startsWith(month) ? start : today.startsWith(month) ? today : first;
  const grid = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${focusDate}"]`)?.focus();
  }, [focusDate, month]);

  const workWeek = data?.workWeek ?? [1, 2, 3, 4, 5];
  const holidays = new Map((data?.holidays ?? []).map((h) => [h.date, h]));
  const rangeEnd = end || start;

  const move = (to: string) => {
    wantFocus.current = true;
    if (!to.startsWith(month)) onMonthChange(to.slice(0, 7));
    setFocusDate(to);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (e.key in step) {
      e.preventDefault();
      move(addDaysToDate(focusDate, step[e.key]!));
    } else if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      const m = shiftMonth(month, e.key === "PageUp" ? -1 : 1);
      const day = Math.min(Number(focusDate.slice(8, 10)), new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate());
      move(`${m}-${String(day).padStart(2, "0")}`);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const wd = isoWeekday(focusDate);
      move(addDaysToDate(focusDate, e.key === "Home" ? 1 - wd : 7 - wd));
    }
  };

  const monthHolidays = (data?.holidays ?? []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));

  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="icon" onClick={() => onMonthChange(shiftMonth(month, -1))} aria-label={`Previous month, ${monthLabel(shiftMonth(month, -1))}`}>
          <ChevronLeft />
        </Button>
        <h3 className="text-body font-semibold text-ink" aria-live="polite" id={`cal-${month}`}>
          {monthLabel(month)}
          {loading && <span className="sr-only"> · loading</span>}
        </h3>
        <Button type="button" variant="ghost" size="icon" onClick={() => onMonthChange(shiftMonth(month, 1))} aria-label={`Next month, ${monthLabel(shiftMonth(month, 1))}`}>
          <ChevronRight />
        </Button>
      </div>

      <div role="grid" aria-labelledby={`cal-${month}`} ref={grid} onKeyDown={onKeyDown} className={cn("transition-opacity duration-(--dur-hover)", loading && "opacity-60")}>
        <div role="row" className="grid grid-cols-7 gap-1 pb-1">
          {WEEKDAYS.map((w) => (
            <span key={w} role="columnheader" aria-label={w} className="text-center text-meta font-semibold text-ink-2">
              {w}
            </span>
          ))}
        </div>
        {Array.from({ length: Math.ceil((lead + cells.length) / 7) }, (_, week) => (
          <div role="row" key={week} className="grid grid-cols-7 gap-1 pb-1">
            {Array.from({ length: 7 }, (_, col) => {
              const idx = week * 7 + col - lead;
              const date = cells[idx];
              if (!date) return <span key={col} role="gridcell" aria-hidden />;
              const off = !workWeek.includes(isoWeekday(date));
              const holiday = holidays.get(date);
              const away = data?.away[date] ?? [];
              const mine = data?.mine[date];
              const inRange = !!start && date >= start && date <= rangeEnd;
              const edge = date === start || date === rangeEnd;
              const counts = inRange && !off && !holiday;
              const isToday = date === today;
              const label = [
                spokenDay(date),
                isToday ? "today" : null,
                off ? "day off" : null,
                holiday ? `${holiday.name}${holiday.provisional ? ", date to be confirmed" : ""}, holiday` : null,
                mine ? (mine === "approved" ? "you are already on leave" : "you already asked for leave") : null,
                away.length ? `${away.map((a) => a.name).join(", ")} away` : null,
                date === start ? "first day" : null,
                end && date === end && end !== start ? "last day" : null,
                inRange && !edge ? (counts ? "in your range" : "in your range, not counted") : null,
              ]
                .filter(Boolean)
                .join(", ");
              return (
                <span key={date} role="gridcell" aria-selected={inRange || undefined}>
                  <button
                    type="button"
                    data-date={date}
                    tabIndex={date === focusDate ? 0 : -1}
                    aria-label={label}
                    aria-pressed={edge && !!start}
                    onClick={() => {
                      setFocusDate(date);
                      onPick(date);
                    }}
                    onFocus={() => setFocusDate(date)}
                    className={cn(
                      "relative flex h-12 w-full flex-col items-stretch justify-between overflow-hidden rounded-[10px] border p-1 text-left outline-none transition-colors duration-(--dur-hover) ease-out focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus sm:h-14",
                      edge && start
                        ? "border-action bg-action-tint"
                        : counts
                          ? "border-[color-mix(in_oklab,var(--action)_35%,var(--line))] bg-[color-mix(in_oklab,var(--action-tint)_60%,var(--surface))]"
                          : mine === "approved"
                            ? "border-ok-solid bg-surface"
                            : "border-line bg-surface fine:hover:border-line-strong",
                      date < today && !inRange && "bg-raised",
                    )}
                  >
                    {off && !(edge && start) && <span aria-hidden className="hatch pointer-events-none absolute inset-0 text-line" />}
                    {mine === "pending" && !edge && <span aria-hidden className="stripe-wait pointer-events-none absolute inset-0 rounded-[9px] border-0 text-wait-solid/25" />}
                    <span
                      aria-hidden
                      className={cn(
                        "relative z-[1] text-meta tabular leading-none",
                        holiday ? "font-bold text-a-red" : off ? "text-ink-2" : "font-semibold text-ink",
                        isToday && "underline decoration-2 underline-offset-[3px] decoration-action",
                      )}
                    >
                      {Number(date.slice(8, 10))}
                    </span>
                    {holiday ? (
                      <span aria-hidden className="relative z-[1] truncate text-[0.6875rem] font-semibold leading-tight text-a-red">
                        {holiday.name}
                      </span>
                    ) : away.length ? (
                      <span aria-hidden className="relative z-[1] flex items-center -space-x-1">
                        {away.slice(0, 2).map((a) => (
                          <span key={a.id} className={cn("grid size-5 place-items-center rounded-full text-[0.6875rem] font-bold ring-2 ring-surface", tintFor(a.name), a.status === "pending" && "opacity-80")}>
                            {initialsOf(a.name).slice(0, 2)}
                          </span>
                        ))}
                        {away.length > 2 && <span className="pl-1.5 text-[0.6875rem] font-bold text-ink-2">+{away.length - 2}</span>}
                      </span>
                    ) : null}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>

      <ul aria-label="Calendar key" className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-meta text-ink-2">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="hatch inline-block size-3.5 rounded-[3px] border border-line text-line-strong" />
          Day off
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="text-meta font-bold text-a-red">25</span>
          Holiday
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn("grid size-4 place-items-center rounded-full text-[0.625rem] font-bold", tintFor("Teammate"))}>T</span>
          Teammate away
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block size-3.5 rounded-[3px] border border-action bg-action-tint" />
          Your choice
        </li>
      </ul>
      {monthHolidays.length > 0 && (
        <p className="mt-2 text-meta text-ink-2">
          Holidays in {monthLabel(month).split(" ")[0]}:{" "}
          {monthHolidays.map((h, i) => (
            <span key={h.date}>
              {i > 0 && " · "}
              {new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${h.date}T12:00:00Z`))} {h.name}
              {h.provisional ? " (date to be confirmed)" : ""}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

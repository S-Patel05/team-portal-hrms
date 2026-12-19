import Link from "next/link";
import { EmptyState } from "@/components/shell/empty-state";
import { CalendarDays, Hourglass } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";
import { cn } from "@/lib/utils";
import type { TeamCalendarData } from "../service";
import type { DayPortion } from "../schema";
import { formatIsoDate, leaveTypeColorClass } from "./leave-ui";

/**
 * Team leave calendar (LEAVE-06, DIRECTION.md §11.7): a real month grid, Monday first, with
 * 26px avatar rows inside the days for everyone who is out, pending requests marked by a
 * hollow glyph and the word, and PK / US public holidays as Muted words with the mark's stem
 * glyph. No colour fills: today is the Ink-ringed day number, non-working days are a neutral
 * wash. On phones the same month is a week-by-week list of the days with something on them.
 */

type Out = { status: "approved" | "pending"; typeName: string | null; portion: DayPortion; requestId: string | null };
type Holiday = { code: string; name: string; provisional: boolean };

const WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MAX_ROWS = 4;

function isoWeekday(date: string) {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}
function addDays(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function portionWord(p: DayPortion) {
  return p === "full" ? "" : p === "first_half" ? "first half" : "second half";
}

export function TeamCalendar({ data, today, monthHref }: { data: TeamCalendarData; today: string; monthHref?: (month: string) => string }) {
  const holidayBy: Record<string, Map<string, string>> = {};
  for (const [code, list] of Object.entries(data.holidays)) holidayBy[code] = new Map(list.map((h) => [h.date, h.name]));
  const provisional = new Set(data.provisional.map((p) => `${p.code}:${p.date}`));

  const outBy = new Map<string, { person: (typeof data.people)[number]; out: Out }[]>();
  const people = new Map(data.people.map((p) => [p.id, p]));
  for (const l of data.leaves) {
    const person = people.get(l.employeeId);
    if (!person) continue;
    for (const d of l.days) {
      const list = outBy.get(d.date) ?? [];
      if (list.some((x) => x.person.id === person.id && x.out.status === "approved")) continue;
      list.push({ person, out: { status: l.status, typeName: l.typeName, portion: d.portion, requestId: l.requestId } });
      outBy.set(d.date, list);
    }
  }
  const holidaysOn = (date: string): Holiday[] =>
    Object.entries(holidayBy)
      .filter(([, m]) => m.has(date))
      .map(([code, m]) => ({ code, name: m.get(date)!, provisional: provisional.has(`${code}:${date}`) }));

  if (data.people.length === 0) {
    return <EmptyState piece="node" title="No one to show yet." description="Colleagues appear here once you’re on a team. Ask an admin to check your team membership." />;
  }

  // Weeks of the month, Monday first, padded with the neighbouring days.
  const first = data.from;
  const lead = isoWeekday(first) - 1;
  const gridStart = addDays(first, -lead);
  const weeks: string[][] = [];
  for (let d = gridStart; d <= data.to; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));

  const inMonth = (date: string) => date >= data.from && date <= data.to;
  const working = (date: string) => data.workWeek.includes(isoWeekday(date));

  return (
    <>
      {/* Month grid (tablet and up) */}
      <div className="slab hidden overflow-hidden md:block" role="grid" aria-label={`Leave in ${formatIsoDate(data.from, "month")}`}>
        <div role="row" className="grid grid-cols-7 border-b border-line-strong">
          {WEEKDAY.map((w) => (
            <div key={w} role="columnheader" className={cn("px-3 py-2 text-colhead", "text-ink-muted")}>
              {w}
            </div>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} role="row" className={cn("grid grid-cols-7", wi > 0 && "border-t border-line")}>
            {week.map((date, di) => {
              const inside = inMonth(date);
              const outs = inside ? (outBy.get(date) ?? []) : [];
              const hols = inside ? holidaysOn(date) : [];
              const isToday = date === today;
              const label = `${formatIsoDate(date, "long")}${outs.length ? `, ${outs.length} out` : ""}${hols.map((h) => `, ${h.code} holiday ${h.name}`).join("")}`;
              return (
                <div key={date} role="gridcell" className={cn("min-h-28 min-w-0 px-2 py-2", di > 0 && "border-l border-line", !inside && "bg-raised", inside && !working(date) && "hatch bg-surface text-line")}>
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className={cn("tabular inline-grid size-6 place-items-center rounded-full text-cell", !inside ? "text-ink-muted" : isToday ? "font-bold text-ink ring-2 ring-action" : working(date) ? "text-ink" : "text-ink-muted")}>
                      <span aria-hidden>{Number(date.slice(8))}</span>
                      <span className="sr-only">{inside ? label : formatIsoDate(date, "long")}</span>
                    </span>
                    {inside && outs.length > 1 && <span className="tabular text-micro font-normal text-ink-muted">{outs.length} out</span>}
                  </div>
                  {/* Neighbouring-month days carry no leave here (L6): say where to look, once per run, so an empty cell is never read as "nobody away". */}
                  {!inside && monthHref && (di === 0 || inMonth(week[di - 1]!)) && (
                    <Link href={monthHref(date.slice(0, 7))} className="kw-control mt-1.5 inline-flex min-h-6 items-center rounded-[6px] px-1 text-meta font-semibold text-action-ink underline-offset-4 fine:hover:underline">
                      See {formatIsoDate(`${date.slice(0, 7)}-01`, "month").split(" ")[0]}
                    </Link>
                  )}
                  {inside && (
                    <ul className="mt-1.5 space-y-0.5">
                      {hols.map((h) => (
                        <li key={h.code} className="flex items-start gap-1.5 px-1 text-meta font-semibold text-ink">
                          <CalendarDays aria-hidden className="mt-0.5 size-4 shrink-0 text-a-red" />
                          <span className="min-w-0 truncate">
                            {h.code} · {h.name}
                            {h.provisional ? " · date to be confirmed" : ""}
                          </span>
                        </li>
                      ))}
                      {outs.slice(0, MAX_ROWS).map(({ person, out }) => (
                        <li key={person.id}>
                          <OutRow person={person} out={out} />
                        </li>
                      ))}
                      {outs.length > MAX_ROWS && <li className="px-1 text-cell text-ink-muted">and {outs.length - MAX_ROWS} more</li>}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Week list (phones) */}
      <ol className="ledger md:hidden">
        {weeks.map((week, wi) => {
          const days = week.filter((d) => inMonth(d) && (holidaysOn(d).length || (outBy.get(d)?.length ?? 0)));
          if (days.length === 0) return null;
          return (
            <li key={wi} className="py-3">
              <p className="text-colhead text-ink-muted">
                Week of {formatIsoDate(week.find(inMonth) ?? week[0], "weekday")}
              </p>
              <ul className="mt-2 space-y-3">
                {days.map((date) => (
                  <li key={date}>
                    <p className={cn("text-body", date === today ? "font-medium text-ink" : "text-ink")}>
                      {formatIsoDate(date, "weekday")}
                      {date === today ? " · today" : ""}
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {holidaysOn(date).map((h) => (
                        <li key={h.code} className="flex items-center gap-1.5 text-meta font-semibold text-ink">
                          <CalendarDays aria-hidden className="size-4 shrink-0 text-a-red" />
                          {h.code} · {h.name}
                          {h.provisional ? " · date to be confirmed" : ""}
                        </li>
                      ))}
                      {(outBy.get(date) ?? []).map(({ person, out }) => (
                        <li key={person.id}>
                          <OutRow person={person} out={out} tall />
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
        {weeks.every((week) => week.every((d) => !inMonth(d) || (!holidaysOn(d).length && !(outBy.get(d)?.length ?? 0)))) && (
          <li>
            <EmptyState compact piece="stem" title="Everyone’s in this month." description="No leave or public holidays for the people shown." />
          </li>
        )}
      </ol>
    </>
  );
}

/** One person out: 26px avatar · name · the type when visible · pending as a hollow glyph and the word. */
function OutRow({ person, out, tall }: { person: { id: string; name: string; image: string | null; isSelf: boolean }; out: Out; tall?: boolean }) {
  const words = [out.typeName ?? "Out", portionWord(out.portion), out.status === "pending" ? "waiting for a decision" : "approved"].filter(Boolean).join(" · ");
  const inner = (
    <>
      <UserAvatar name={person.name} src={person.image} size="xs" />
      <span className="min-w-0 flex-1 truncate text-cell text-ink">
        {person.name}
        {person.isSelf ? <span className="text-ink-muted"> · you</span> : null}
      </span>
      {out.status === "pending" ? <Hourglass aria-label="Waiting for a decision" role="img" className="size-3.5 shrink-0 text-wait-ink" /> : <span aria-hidden className={cn("size-2 shrink-0 rounded-full bg-current", leaveTypeColorClass(out.typeName))} />}
      {out.portion !== "full" && <span className="text-micro font-normal text-ink-muted">½</span>}
      <span className="sr-only">{words}</span>
    </>
  );
  const cls = cn("flex items-center gap-2 rounded-[8px] px-1", out.status === "pending" ? "border border-dashed border-wait-solid bg-wait-bg" : "bg-surface", tall ? "min-h-11" : "h-[1.75rem]", out.requestId && "fine:hover:bg-wash focus-visible:ring-2 focus-visible:ring-ring outline-none");
  return out.requestId ? (
    <Link href={`/leave/requests/${out.requestId}`} className={cls} title={`${person.name} · ${words}`}>
      {inner}
    </Link>
  ) : (
    <span className={cls} title={`${person.name} · ${words}`}>
      {inner}
    </span>
  );
}

/** The legend is a sentence, not swatches. */
export function CalendarLegend() {
  return (
    <p className="hidden items-center gap-x-4 gap-y-1 text-meta text-ink-2 md:flex md:flex-wrap">
      <span className="inline-flex items-center gap-1.5">
        <Hourglass aria-hidden className="size-3.5 text-wait-ink" /> Waiting for a decision (dashed)
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="text-micro">½</span> Half day
      </span>
      <span className="inline-flex items-center gap-1.5">
        <CalendarDays aria-hidden className="size-4 shrink-0 text-a-red" /> Public holiday on that person’s calendar
      </span>
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="hatch inline-block size-3.5 rounded-[3px] border border-line text-line-strong" /> Weekends and days off</span>
    </p>
  );
}

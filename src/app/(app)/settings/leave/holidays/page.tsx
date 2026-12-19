import Link from "next/link";
import { forbidden } from "next/navigation";
import { EmptyState } from "@/components/shell/empty-state";
import { CalendarDays } from "lucide-react";
import { Section } from "@/components/shell/section";
import { StatusBadge } from "@/components/shell/status-badge";
import { requirePageActor } from "@/platform/authz";
import { can } from "@/platform/authz/policy";
import { todayIn } from "@/platform/time";
import { listCalendars, listEmployeeCalendars, listHolidays } from "@/modules/holidays/service";
import { CalendarAssignmentSelect, HolidayDialog, HolidayRowActions } from "@/modules/holidays/components/holiday-controls";
import { formatIsoDate } from "@/modules/leave/components/leave-ui";
import { cn } from "@/lib/utils";

export const metadata = { title: "Holiday calendars" };

export default async function HolidaysAdminPage({ searchParams }: { searchParams: Promise<{ calendar?: string; year?: string }> }) {
  const actor = await requirePageActor();
  if (!can(actor, "holidays.manage")) forbidden();
  const sp = await searchParams;
  const calendars = await listCalendars(actor);
  const cal = calendars.find((c) => c.code === sp.calendar) ?? calendars.find((c) => c.isDefault) ?? calendars[0];
  const currentYear = Number(todayIn(actor.timezone).slice(0, 4));
  const year = sp.year && /^\d{4}$/.test(sp.year) ? Number(sp.year) : currentYear;
  const [items, people] = await Promise.all([cal ? listHolidays(actor, { calendarId: cal.id, from: `${year}-01-01`, to: `${year}-12-31` }) : Promise.resolve([]), listEmployeeCalendars(actor)]);
  const calOptions = calendars.map((c) => ({ id: c.id, name: c.name }));
  const href = (code: string, y: number) => `/settings/leave/holidays?calendar=${code}&year=${y}`;
  const provisionalCount = items.filter((h) => h.provisional).length;
  const today = todayIn(actor.timezone);
  const ahead = items.filter((h) => h.date >= today).length;

  const seg = (on: boolean) =>
    cn(
      "inline-flex h-[1.875rem] items-center rounded-xs px-2.5 text-cell whitespace-nowrap outline-none transition-colors duration-(--dur-ui) ease-out focus-visible:ring-2 focus-visible:ring-ring coarse:h-10",
      on ? "bg-slab-2 text-ink" : "text-ink-muted fine:hover:text-ink",
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Calendar" className="flex h-[1.875rem] items-center rounded-sm border border-line p-0.5 coarse:h-10">
            {calendars.map((c) => (
              <Link key={c.id} href={href(c.code, year)} aria-current={c.id === cal?.id ? "page" : undefined} className={seg(c.id === cal?.id)}>
                {c.name}
              </Link>
            ))}
          </nav>
          <nav aria-label="Year" className="flex h-[1.875rem] items-center rounded-sm border border-line p-0.5 coarse:h-10">
            {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
              <Link key={y} href={href(cal?.code ?? calendars[0]?.code ?? "", y)} aria-current={y === year ? "page" : undefined} className={cn("tabular", seg(y === year))}>
                {y}
              </Link>
            ))}
          </nav>
        </div>
        {!actor.readOnly && calOptions.length > 0 && <HolidayDialog calendars={calOptions} />}
      </div>

      <Section
        index={1}
        title={`${cal?.name ?? "Holidays"} ${year}`}
        count={items.length || undefined}
        description={
          provisionalCount
            ? `${provisionalCount} ${provisionalCount === 1 ? "date is" : "dates are"} still to be confirmed after the moon sighting. Confirm or move ${provisionalCount === 1 ? "it" : "them"} when announced; everyone on this calendar is told.`
            : items.length
              ? `${ahead} still ahead${cal?.description ? ` · ${cal.description}` : ""}`
              : (cal?.description ?? undefined)
        }
        contentClassName="px-0 pb-0"
        variant={items.length ? "surface" : "flush"}
      >
        {items.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState compact piece="stem" title={`No holidays for ${year} yet.`} description="Add the official dates when they are announced. Add Islamic holidays with “Date to be confirmed” and confirm them later." />
          </div>
        ) : (
          <ul className="ledger">
            {items.map((h) => (
              <li key={h.id} className="ledger-row ledger-row--two gap-x-3 px-5 py-1.5 sm:grid-cols-[minmax(0,1fr)_auto]">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="tabular w-28 shrink-0 pt-0.5 text-cell text-ink-muted">{formatIsoDate(h.date, "weekday")}</span>
                  <CalendarDays aria-hidden className="size-4 shrink-0 text-info-ink mt-0.5" />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={cn("text-body", h.date < today ? "text-ink-muted" : "text-ink")}>{h.name}</span>
                      <span className="text-cell text-ink-muted">{cal?.code}</span>
                      {h.date < today && <StatusBadge tone="muted">Past</StatusBadge>}
                      {h.provisional && <StatusBadge tone="wait">Date to be confirmed</StatusBadge>}
                      {h.kind === "optional" && <StatusBadge tone="muted">Optional</StatusBadge>}
                      {h.kind === "company" && <StatusBadge tone="neutral">Company</StatusBadge>}
                    </span>
                    {(h.observedFor || h.note || h.source) && (
                      <span className="block truncate text-cell text-ink-muted">{[h.observedFor ? `Observed for ${formatIsoDate(h.observedFor)}` : null, h.note, h.source].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                </div>
                {!actor.readOnly && (
                  <HolidayRowActions
                    calendars={calOptions}
                    holiday={{ id: h.id, calendarId: h.calendarId, date: h.date, name: h.name, kind: h.kind, provisional: h.provisional, observedFor: h.observedFor, source: h.source, note: h.note }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section index={2} title="Who follows which calendar" count={people.length} description="People follow their country’s calendar unless you choose another one for them." contentClassName="px-0 pb-0">
        <ul className="ledger">
          {people.map((p) => (
            <li key={p.id} className="ledger-row px-5">
              <span className="min-w-0 truncate text-body">
                <span className="text-ink">{p.name}</span> <span className="text-ink-2">· {p.country ?? "No country set"}</span>
              </span>
              <CalendarAssignmentSelect employeeId={p.id} value={p.calendarId} explicit={p.explicit} calendars={calOptions} disabled={actor.readOnly} />
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

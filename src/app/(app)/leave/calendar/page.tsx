import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { CalendarDays } from "lucide-react";
import { StatusBadge } from "@/components/shell/status-badge";
import { requirePagePermission } from "@/platform/authz";
import { formatDate, todayIn } from "@/platform/time";
import { teamCalendar } from "@/modules/leave/service";
import { requestSheetProps } from "@/modules/leave/picker";
import { AreaTile } from "@/components/shell/area-tile";
import { listHolidays } from "@/modules/holidays/service";
import { CalendarLegend, TeamCalendar } from "@/modules/leave/components/team-calendar";
import { RequestLeaveDialog } from "@/modules/leave/components/request-leave-dialog";
import { UrlSelect } from "@/modules/leave/components/type-filter";
import { formatIsoDate } from "@/modules/leave/components/leave-ui";

export const metadata = { title: "Leave calendar" };

function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
const WORDS = ["No one", "One person", "Two people", "Three people", "Four people", "Five people", "Six people", "Seven people", "Eight people", "Nine people"];

export default async function LeaveCalendarPage({ searchParams }: { searchParams: Promise<{ month?: string; team?: string }> }) {
  const actor = await requirePagePermission("leave.self");
  const sp = await searchParams;
  const today = todayIn(actor.timezone);
  const month = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : today.slice(0, 7);
  const teamId = sp.team && /^[0-9a-f-]{36}$/i.test(sp.team) ? sp.team : null;
  const [data, sheet] = await Promise.all([teamCalendar(actor, { month, teamId }), requestSheetProps(actor)]);
  const holidays = await listHolidays(actor, { from: data.from, to: data.to });
  const title = formatDate(data.from, "month");
  const monthName = title.split(" ")[0];
  const q = (m: string) => `/leave/calendar?month=${m}${sp.team ? `&team=${sp.team}` : ""}`;
  const away = new Set(data.leaves.filter((l) => l.status === "approved").map((l) => l.employeeId));
  const outToday = new Set(data.leaves.filter((l) => l.status === "approved" && l.days.some((d) => d.date === today)).map((l) => l.employeeId));
  const pending = data.leaves.filter((l) => l.status === "pending").length;
  const isThisMonth = month === today.slice(0, 7);

  const firstHoliday = holidays.find((h) => h.kind !== "optional");
  const standfirst = `${monthName} · ${WORDS[away.size] ?? `${away.size} people`} away${isThisMonth && outToday.size ? `, ${outToday.size} out today` : ""}${pending ? ` · ${pending} waiting for a decision` : ""}${
    firstHoliday ? ` · ${firstHoliday.name} on the ${ordinal(Number(firstHoliday.date.slice(8)))}${firstHoliday.calendarCode ? `, ${firstHoliday.calendarCode}` : ""}` : " · no public holidays"
  }.`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "Leave", href: "/leave" }, { label: "Calendar" }]}
        title="Leave calendar"
        standfirst={standfirst}
        tools={<RequestLeaveDialog types={sheet.types} today={sheet.today} initialMonths={sheet.initialMonths} />}
      />

      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" asChild>
              <Link href={q(shiftMonth(month, -1))} aria-label="Previous month">
                <ChevronLeft />
              </Link>
            </Button>
            <h2 className="tabular min-w-40 text-center text-sub text-ink" aria-live="polite">
              {title}
            </h2>
            <Button variant="outline" size="icon" asChild>
              <Link href={q(shiftMonth(month, 1))} aria-label="Next month">
                <ChevronRight />
              </Link>
            </Button>
            {!isThisMonth && (
              <Button variant="outline" size="sm" asChild>
                <Link href={q(today.slice(0, 7))}>This month</Link>
              </Button>
            )}
          </div>
          {data.teams.length > 1 && <UrlSelect param="team" value={sp.team ?? null} label="Filter by team" allLabel="Everyone I can see" options={data.teams.map((t) => ({ value: t.id, label: t.name }))} />}
        </div>

        <div className="kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
          <TeamCalendar data={data} today={today} monthHref={q} />
        </div>
        <CalendarLegend />

        <Section index={2} title={`Holidays in ${title}`} count={holidays.length || undefined} contentClassName="px-0 pb-0" variant={holidays.length ? "surface" : "flush"}>
          {holidays.length === 0 ? (
            <p className="px-5 pb-5 text-body text-ink-2">No holidays this month on your calendars.</p>
          ) : (
            <ul className="ledger">
              {holidays.map((h) => (
                <li key={h.id} className="ledger-row ledger-row--two px-5">
                  <span className="flex min-w-0 items-start gap-2.5">
                    <AreaTile icon={CalendarDays} hue="red" size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate text-body text-ink">
                        {h.name} <span className="text-ink-2">· {h.calendarCode}</span>
                      </span>
                      <span className="tabular block text-cell text-ink-2">
                        {formatIsoDate(h.date, "long")}
                        {h.observedFor ? ` · observed for ${formatIsoDate(h.observedFor)}` : ""}
                      </span>
                    </span>
                  </span>
                  {h.provisional ? <StatusBadge tone="wait">Date to be confirmed</StatusBadge> : h.kind === "optional" ? <StatusBadge tone="neutral">Optional</StatusBadge> : h.kind === "company" ? <StatusBadge tone="neutral">Company</StatusBadge> : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}

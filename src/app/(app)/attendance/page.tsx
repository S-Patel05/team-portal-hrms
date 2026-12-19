import { Suspense } from "react";
import Link from "next/link";
import type { Actor } from "@/platform/authz/actor";
import { CalendarClock, CalendarPlus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Banner } from "@/components/shell/banner";
import { StatusBadge } from "@/components/shell/status-badge";
import { requirePagePermission } from "@/platform/authz";
import { isoWeekday, localDate, todayIn, zoneAbbreviation } from "@/platform/time";
import { canManageShifts, getMyDay, listMyCorrections, listMyRecentSessions } from "@/modules/attendance/service";
import { weekRange } from "@/modules/attendance/rules";
import { toClockStateDTO, clockStateKey } from "@/modules/attendance/dto";
import { AttendanceHero } from "@/modules/attendance/components/attendance-hero";
import { WeekStrip, type WeekStripDay } from "@/modules/attendance/components/week-strip";
import { CorrectionDialog } from "@/modules/attendance/components/correction-dialog";
import { RecentSessionsTable, type RecentSessionRowDTO } from "@/modules/attendance/components/recent-sessions-table";
import { AttendanceSkeleton } from "@/modules/attendance/components/page-skeletons";
import { fmtDay, fmtDuration, fmtTime, plural } from "@/modules/attendance/components/format";

export const metadata = { title: "Attendance" };

const CORRECTION_WORD: Record<string, string> = { pending: "Waiting for approval", approved: "Approved", rejected: "Declined", cancelled: "Cancelled" };
const CORRECTION_TONE: Record<string, "wait" | "ok" | "bad" | "neutral"> = { pending: "wait", approved: "ok", rejected: "bad", cancelled: "neutral" };

/**
 * Attendance (SURFACE-GUIDE §7). Access is decided before anything streams (no route-level
 * loading.tsx); the designed loading state is the Suspense fallback around the body.
 */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ correct?: string }> }) {
  const actor = await requirePagePermission("attendance.self");
  const { correct } = await searchParams;
  return (
    <Suspense fallback={<AttendanceSkeleton />}>
      <AttendanceBody actor={actor} correct={correct} />
    </Suspense>
  );
}

async function AttendanceBody({ actor, correct }: { actor: Actor; correct?: string }) {
  const tz = actor.timezone;
  const [day, sessions, corrections] = await Promise.all([getMyDay(actor), listMyRecentSessions(actor, 21), listMyCorrections(actor, 8)]);
  const today = todayIn(tz);
  const tzLabel = `in your time (${zoneAbbreviation(tz)})`;
  const state = toClockStateDTO(day, actor.employeeId, actor.readOnly);

  // The week strip: Mon–Sun with hours, missing clock-outs and waiting fixes in place.
  const week = weekRange(today);
  const workDays = day.shift?.workDays;
  const liveExtra = day.open ? day.workedMinutesToday - day.sessionsToday.filter((s) => s.status !== "open").reduce((n, s) => n + s.workedMinutes, 0) : 0;
  const days: WeekStripDay[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${week.from}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const mine = sessions.filter((s) => s.workDate === iso && s.status !== "superseded");
    const open = mine.some((s) => s.status === "open");
    const wd = isoWeekday(iso);
    return {
      date: iso,
      weekday: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(d),
      dayOfMonth: String(d.getUTCDate()),
      worked: mine.reduce((n, s) => n + (s.status === "open" ? 0 : s.workedMinutes), 0) + (open && iso === day.workDate ? liveExtra : 0),
      isToday: iso === today,
      isFuture: iso > today,
      isOff: Array.isArray(workDays) ? !workDays.includes(wd) : wd > 5,
      missingOut: mine.some((s) => s.status === "incomplete"),
      fixWaiting: mine.some((s) => Boolean(s.pendingCorrectionId)),
      lateMinutes: mine.find((s) => s.flags.lateMinutes)?.flags.lateMinutes ?? null,
      open,
    };
  });
  const weekTotal = days.reduce((n, d) => n + d.worked, 0);

  const rows: RecentSessionRowDTO[] = sessions.map((s) => ({
    id: s.id,
    workDate: s.workDate,
    clockInAt: s.clockInAt.toISOString(),
    clockOutAt: s.clockOutAt ? s.clockOutAt.toISOString() : null,
    nextDay: Boolean(s.clockOutAt && localDate(s.clockOutAt, tz) !== localDate(s.clockInAt, tz)),
    breakMinutes: s.breakMinutes,
    workedMinutes: s.workedMinutes,
    workMode: s.workMode,
    status: s.status,
    source: s.source,
    flags: s.flags,
    pendingCorrectionId: s.pendingCorrectionId,
    correctionId: s.correctionId,
    correctable: !actor.readOnly && (s.status === "closed" || s.status === "incomplete") && !s.pendingCorrectionId,
  }));

  const incomplete = rows.filter((r) => r.status === "incomplete" && r.correctable);
  const firstIncomplete = incomplete[incomplete.length - 1];
  const nightShift = day.workDate !== today && day.shift ? `Shift of ${fmtDay(day.workDate)} · ends ${fmtTime(day.shift.end, tz)} ${fmtDay(localDate(day.shift.end, tz))}` : null;

  return (
    <>
      <PageHeader
        title="Attendance"
        standfirst="Clock in, take breaks and fix a day you forgot to clock. Your lead sees the same hours you do."
        tools={
          <>
            {canManageShifts(actor) && (
              <Button variant="ghost" asChild>
                <Link href="/attendance/shifts">
                  <Settings2 data-icon="inline-start" />
                  Shifts
                </Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link href="/timesheets">
                <CalendarClock data-icon="inline-start" />
                Timesheet
              </Link>
            </Button>
          </>
        }
      />

      <div className="flex flex-col gap-6">
        <div data-tour="attendance.clock" className="min-w-0">
          <AttendanceHero key={clockStateKey(state)} initial={state} workDateLabel={nightShift} />
        </div>

        {firstIncomplete && (
          <Banner
            tone="wait"
            title={incomplete.length === 1 ? `${fmtDay(firstIncomplete.workDate)} has no clock-out.` : `${plural(incomplete.length, "day")} have no clock-out.`}
            action={
              <CorrectionDialog
                timezoneLabel={tzLabel}
                maxDate={today}
                session={{
                  id: firstIncomplete.id,
                  date: localDate(new Date(firstIncomplete.clockInAt), tz),
                  clockIn: new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(new Date(firstIncomplete.clockInAt)),
                  clockOut: null,
                  breakMinutes: firstIncomplete.breakMinutes,
                  workMode: firstIncomplete.workMode,
                  label: fmtDay(firstIncomplete.workDate),
                }}
                trigger={<Button variant="outline">Fix this day</Button>}
              />
            }
          >
            You clocked in at {fmtTime(firstIncomplete.clockInAt, tz)}. Add the time you left so the hours count.
          </Banner>
        )}

        {day.shiftMove && (
          <Banner tone="info" title={`From ${fmtDay(day.shiftMove.date)} your shift starts at ${day.shiftMove.to} instead of ${day.shiftMove.from}.`}>
            US daylight saving time {day.shiftMove.deltaMinutes < 0 ? "begins" : "ends"}. The times are in your zone.
          </Banner>
        )}

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
          <Section id="week" tour="attendance.week" index={1} className="lg:col-span-7" title={`${fmtDuration(weekTotal)} worked this week`} description={day.shift ? `${day.shift.name} · ${fmtTime(day.shift.start, tz)} – ${fmtTime(day.shift.end, tz)}` : "No shift is set for you. Ask your admin to set your shift."}>
            <WeekStrip days={days} />
            <p className="mt-4 text-meta text-ink-2">
              A ring means a day has no clock-out. Fix it to count the real hours. Striped days are days off.
            </p>
          </Section>

          <Section
            id="corrections"
            index={2}
            className="lg:col-span-5"
            title="Fixes you asked for"
            description={corrections.length ? undefined : "When you fix a day, it shows here until your lead decides."}
            actions={
              !actor.readOnly && (
                <CorrectionDialog
                  timezoneLabel={tzLabel}
                  maxDate={today}
                  trigger={
                    <Button size="sm" variant="ghost">
                      <CalendarPlus data-icon="inline-start" />
                      Add a day
                    </Button>
                  }
                />
              )
            }
            contentClassName={corrections.length ? "px-0 pb-2" : undefined}
          >
            {corrections.length === 0 ? (
              <p className="text-body text-ink-2">Forgot to clock in or out? Use Fix this day in the list below, or add a day you worked.</p>
            ) : (
              <ul className="divide-y divide-line">
                {corrections.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/attendance/corrections/${c.id}`}
                      className="flex min-h-14 items-center justify-between gap-3 px-5 py-2.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus fine:hover:bg-raised"
                    >
                      <span className="min-w-0">
                        <span className="block text-body font-semibold text-ink">{fmtDay(c.workDate)}</span>
                        <span className="block truncate text-meta text-ink-2 tabular">
                          {fmtTime(c.requestedClockInAt, tz)} – {fmtTime(c.requestedClockOutAt, tz)} · {c.reason}
                        </span>
                      </span>
                      <StatusBadge tone={CORRECTION_TONE[c.status] ?? "neutral"}>{CORRECTION_WORD[c.status] ?? c.status}</StatusBadge>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        <Section id="recent" index={3} title="The last three weeks" description={`Times are ${tzLabel}. When a fix is approved, the original stays listed, crossed out.`}>
          <RecentSessionsTable
            rows={rows}
            timezone={tz}
            timezoneLabel={tzLabel}
            maxDate={today}
            openCorrectionFor={correct}
            empty={
              <EmptyState
                compact
                hue="sky"
                icon={CalendarClock}
                title="Your clock-ins will appear here."
                description="Clock in above or from the Working button at the top. Each day lands here with its times and hours."
              />
            }
          />
        </Section>
      </div>
    </>
  );
}

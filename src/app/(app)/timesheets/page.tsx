import { Suspense } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";
import type { Actor } from "@/platform/authz/actor";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import { can, requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { addDaysToDate, todayIn, zoneAbbreviation } from "@/platform/time";
import { getTeamTimesheet, getTimesheet, listScopedTeams, listTeamPendingCorrections, periodRange } from "@/modules/attendance/service";
import { PeriodNav, TimesheetDaysTable, TimesheetSummary, type Period } from "@/modules/attendance/components/timesheet-parts";
import { TeamChips, TeamTimesheetTable } from "@/modules/attendance/components/team-timesheet-table";
import { TimesheetSkeleton } from "@/modules/attendance/components/page-skeletons";
import { countWord, fmtDay, fmtDuration, fmtRange, fmtTime, plural } from "@/modules/attendance/components/format";

export const metadata = { title: "Timesheets" };

type SP = { view?: string; period?: string; date?: string; employee?: string; team?: string };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f-]{36}$/i;

function monthName(iso: string) {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
}

function periodWord(period: Period, from: string) {
  return period === "week" ? `The week of ${fmtDay(from)}` : monthName(from);
}

/**
 * Access is decided before anything streams (no route-level loading.tsx): the actor, the view
 * permission and a drill-down's scope are checked here; the designed loading state is the
 * Suspense fallback around the body, so the masthead and the ledger breathe in place.
 */
export default async function TimesheetsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requirePageActor();
  const sp = await searchParams;
  const canSelf = can(actor, "attendance.self");
  const canTeam = can(actor, "attendance.team.read");
  if (!canSelf && !canTeam) forbidden();
  const employeeId = sp.employee && UUID.test(sp.employee) ? sp.employee : undefined;
  if (employeeId && employeeId !== actor.employeeId && !can(actor, "attendance.team.read", { employeeId })) forbidden();
  return (
    <Suspense fallback={<TimesheetSkeleton />}>
      <TimesheetsBody actor={actor} sp={sp} />
    </Suspense>
  );
}

async function TimesheetsBody({ actor, sp }: { actor: Actor; sp: SP }) {
  const canSelf = can(actor, "attendance.self");
  const canTeam = can(actor, "attendance.team.read");
  const view = sp.view === "team" && canTeam ? "team" : canSelf ? "mine" : "team";
  const period: Period = sp.period === "month" ? "month" : "week";
  const today = todayIn(actor.timezone);
  const anchor = sp.date && ISO.test(sp.date) ? sp.date : today;
  const { from, to } = periodRange(period, anchor);
  const employeeId = sp.employee && UUID.test(sp.employee) ? sp.employee : undefined;
  const teamId = sp.team && UUID.test(sp.team) ? sp.team : null;
  const current = today >= from && today <= to;

  // View tabs on a rule (DIRECTION.md §5.2): no pill box, the active tab carries a 2px Ink underline.
  const tabs = canTeam && canSelf && (
    <nav aria-label="Timesheet views" className="mb-5 flex gap-6 border-b border-line">
      {(
        [
          ["mine", "My timesheet"],
          ["team", "Team"],
        ] as const
      ).map(([v, label]) => {
        const active = view === v && !employeeId;
        return (
          <Link
            key={v}
            href={`/timesheets?view=${v}&period=${period}&date=${anchor}`}
            aria-current={active ? "page" : undefined}
            className={cn("kw-control -mb-px inline-flex h-10 items-center border-b-2 text-ui", active ? "border-ink text-ink" : "border-transparent text-ink-muted fine:hover:text-ink")}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );

  // ------------------------------------------------ person (own or drill-down)
  if (view === "mine" || employeeId) {
    let sheet: Awaited<ReturnType<typeof getTimesheet>>;
    let previous: Awaited<ReturnType<typeof getTimesheet>> | null = null;
    try {
      // The day before this period's first day lies in the previous period.
      const prevRange = periodRange(period, addDaysToDate(from, -1));
      [sheet, previous] = await Promise.all([getTimesheet(actor, { employeeId, from, to }), current ? getTimesheet(actor, { employeeId, from: prevRange.from, to: prevRange.to }).catch(() => null) : Promise.resolve(null)]);
    } catch (err) {
      if (isAppError(err) && (err.code === "FORBIDDEN" || err.code === "NOT_FOUND")) forbidden();
      throw err;
    }
    const isSelf = sheet.employee.id === actor.employeeId;
    const t = sheet.totals;
    const first = sheet.employee.name.split(" ")[0];
    const who = isSelf ? "You" : first;
    const tz = sheet.employee.timezone;
    const lastWord = period === "week" ? "last week" : "last month";
    const standfirst = [
      `${periodWord(period, from)} · ${fmtDuration(t.workedMinutes, { short: true })}${current ? " so far" : ""}${t.expectedMinutes ? ` of ${fmtDuration(t.expectedMinutes, { short: true })} scheduled` : ""}${previous && previous.totals.workedMinutes > 0 ? ` · ${lastWord} ${fmtDuration(previous.totals.workedMinutes, { short: true })}` : ""}.`,
      t.missingCount ? `${countWord(t.missingCount)} session${t.missingCount === 1 ? " has" : "s have"} no clock-out${isSelf ? ", so those hours don’t count until you fix the day" : ""}.` : null,
      t.lateCount || t.earlyCount ? `${[t.lateCount ? `${countWord(t.lateCount)} late ${t.lateCount === 1 ? "day" : "days"}` : null, t.earlyCount ? `${countWord(t.earlyCount, { cap: t.lateCount === 0 })} early ${t.earlyCount === 1 ? "finish" : "finishes"}` : null].filter(Boolean).join(" and ")}.` : null,
      sheet.pendingCorrections ? `${countWord(sheet.pendingCorrections)} ${sheet.pendingCorrections === 1 ? "fix is" : "fixes are"} waiting for approval.` : null,
      !t.missingCount && !t.lateCount && !t.earlyCount && t.daysWorked > 0 ? `${who} ${isSelf ? "were" : "was"} on time every day.` : null,
    ]
      .filter(Boolean)
      .join(" ");
    const correctionDue = isSelf && !actor.readOnly && t.missingCount > 0;

    return (
      <>
        <PageHeader
          title={isSelf ? "Timesheet" : sheet.employee.name}
          standfirst={standfirst}
          folio={sheet.shift ? `${sheet.shift.name} · ${sheet.shift.startLocal}–${sheet.shift.endLocal} ${zoneAbbreviation(sheet.shift.timezone)}` : "No shift is set. Hours count on the calendar day."}
          meta={<TimesheetSummary totals={t} pending={sheet.pendingCorrections} />}
          clocks
          timeZone={actor.timezone}
          breadcrumbs={isSelf ? undefined : [{ label: "Team timesheet", href: `/timesheets?view=team&period=${period}&date=${anchor}${teamId ? `&team=${teamId}` : ""}` }, { label: sheet.employee.name }]}
          tools={
            isSelf && !actor.readOnly ? (
              <Button variant={correctionDue ? "primary" : "outline"} asChild>
                <Link href="/attendance#recent">Fix a day</Link>
              </Button>
            ) : undefined
          }
        />
        {!employeeId && tabs}
        <div className="kw-settle" style={{ "--i": 1 } as React.CSSProperties}>
          <PeriodNav basePath="/timesheets" params={{ view: employeeId ? "team" : "mine", employee: employeeId, team: teamId ?? undefined }} period={period} anchor={anchor} from={from} to={to} today={today} />
        </div>
        <Section
          id="days"
          index={2}
          className="mt-5"
          title={fmtRange(from, to)}
          description={`Times in ${isSelf ? "your" : `${first}’s`} zone (${zoneAbbreviation(tz)}) · a night or US-hours session counts on the day its shift started`}
        >
          <TimesheetDaysTable days={sheet.days} totals={t} timezone={tz} period={period} today={todayIn(tz)} caption={`Timesheet ${from} to ${to}`} />
        </Section>
        {sheet.days.some((d) => d.sessions.some((s) => s.status === "superseded")) && <p className="mt-3 text-cell text-ink-muted">Struck-through times are originals replaced by an approved correction; both stay on record.</p>}
      </>
    );
  }

  // ------------------------------------------------ team
  const [rows, teams, pending] = await Promise.all([getTeamTimesheet(actor, { from, to, teamId }), listScopedTeams(actor), listTeamPendingCorrections(actor)]);
  const base = `/timesheets?view=team&period=${period}&date=${anchor}`;
  const exportBase = `/api/attendance/export?from=${from}&to=${to}${teamId ? `&team=${teamId}` : ""}`;
  const totalWorked = rows.reduce((n, r) => n + r.workedMinutes, 0);
  const missing = rows.reduce((n, r) => n + r.missingCount, 0);
  const late = rows.reduce((n, r) => n + r.lateCount, 0);
  const withTime = rows.filter((r) => r.daysWorked > 0).length;
  const teamName = teamId ? teams.find((x) => x.id === teamId)?.name : null;
  const standfirst = [
    `${periodWord(period, from)} · ${plural(rows.length, "person", "people")}${teamName ? ` in ${teamName}` : ""} · ${fmtDuration(totalWorked, { short: true })} worked${current ? " so far" : ""}${withTime < rows.length ? ` by ${withTime}` : ""}.`,
    late || missing ? `${[late ? `${countWord(late)} late ${late === 1 ? "day" : "days"}` : null, missing ? `${countWord(missing, { cap: late === 0 })} missing clock-out${missing === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ")}.` : rows.length ? "Everyone was on time." : null,
    pending.length ? `${countWord(pending.length)} correction${pending.length === 1 ? " is" : "s are"} waiting on you.` : null,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <PageHeader
        title="Team timesheet"
        standfirst={standfirst}
        folio="Team"
        clocks
        timeZone={actor.timezone}
        tools={
          <>
            <Button variant="outline" size="sm" asChild>
              <a href={`${exportBase}&detail=1`} download>
                Export sessions
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={exportBase} download>
                Export summary
              </a>
            </Button>
          </>
        }
      />
      {tabs}
      <div className="kw-settle flex flex-wrap items-center justify-between gap-x-6 gap-y-3" style={{ "--i": 1 } as React.CSSProperties}>
        <PeriodNav basePath="/timesheets" params={{ view: "team", team: teamId ?? undefined }} period={period} anchor={anchor} from={from} to={to} today={today} />
        <TeamChips teams={teams} value={teamId} baseHref={base} />
      </div>

      {pending.length > 0 && (
        <Section id="pending" index={2} className="mt-5" title="Fixes waiting for you" count={String(pending.length)} description="Open one to see the original and the change, then approve or decline it.">
          <Ledger>
            {pending.map((p) => (
              <LedgerRow
                key={p.id}
                href={`/attendance/corrections/${p.id}`}
                label={p.name}
                meta={`${fmtDay(p.workDate)} · ${fmtTime(p.requestedClockInAt, p.timezone)}–${fmtTime(p.requestedClockOutAt, p.timezone)} ${zoneAbbreviation(p.timezone)} · ${p.reason}`}
                lines={2}
                state={<StatusBadge tone="signal">Review</StatusBadge>}
              />
            ))}
          </Ledger>
        </Section>
      )}

      <div className="kw-settle mt-5" style={{ "--i": pending.length ? 3 : 2 } as React.CSSProperties}>
        {rows.length === 0 ? (
          <EmptyState piece="node" title="Your team will appear here." description="Team timesheets list the people on teams you lead and people who report to you. Ask your admin to add you as a team lead." />
        ) : (
          <Section id="people" title="Everyone on your teams" count={String(rows.length)} description="Open a person to see each day.">
            <TeamTimesheetTable rows={rows} drillHref={`${base}${teamId ? `&team=${teamId}` : ""}`} />
          </Section>
        )}
      </div>
    </>
  );
}

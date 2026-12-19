import Link from "next/link";
import { isoListDay } from "@/modules/dashboards/format";
import type { DashboardWidget } from "@/platform/dashboard";
import { todayIn, zoneAbbreviation } from "@/platform/time";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { AlertTriangle } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";
import { WidgetFrame } from "@/components/shell/widget-frame";
import { cityOf } from "@/components/shell/city";
import { cn } from "@/lib/utils";
import { getMyPresence, getPresenceMapAll, toPresenceDTO } from "@/modules/presence/service";
import { STATUS_META } from "@/modules/presence/statuses";
import { PresencePanel } from "@/modules/presence/components/presence-control";
import { PresencePill } from "@/modules/presence/components/presence-badge";
import { Lane, LaneScale, daySegments, minutesOfDay, zoneOffsetMinutes, type LaneSegment } from "@/modules/dashboards/components/bits";
import { ClockPanel } from "./components/clock-control";
import { getMyDay, getWorkingNow, listTeamPendingCorrections, type WorkingNowRow } from "./service";
import { clockStateKey, toClockStateDTO } from "./dto";
import { formatMinutes } from "./rules";
import { otherOfficeZone } from "@/platform/region";
import { loadRegion } from "@/modules/settings/region";

const hhmm = (d: Date, tz: string) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(d);
const fmtDay = (iso: string) => isoListDay(iso);

/** One person's state as a coloured pill (icon + word, DIRECTION-V2 §2.4), from the working-now row and live presence. */
function stateOf(r: WorkingNowRow, presence: { status: keyof typeof STATUS_META; message: string | null } | undefined, now: Date, tz: string) {
  if (r.state === "on_break") {
    const word = r.breakKind === "lunch" ? "Lunch" : r.breakKind === "prayer" ? "Prayer" : "Break";
    return { badge: <StatusBadge tone="warning" size="sm">{word}</StatusBadge>, word, note: r.breakStartedAt ? `since ${hhmm(r.breakStartedAt, tz)}` : null };
  }
  if (r.state === "working") {
    const p = presence?.status;
    if (p && p !== "available" && p !== "offline" && STATUS_META[p]) return { badge: <PresencePill status={p} short size="sm" />, word: STATUS_META[p].short, note: presence?.message ?? null };
    return { badge: <StatusBadge tone="success" size="sm">Working</StatusBadge>, word: "Working", note: r.clockInAt ? `since ${hhmm(r.clockInAt, tz)}` : null };
  }
  if (r.state === "not_started") {
    const late = r.isShiftDay && r.shiftStart && r.shiftStart < now;
    return late
      ? { badge: <StatusBadge tone="warning" size="sm">Not clocked in</StatusBadge>, word: "Not clocked in", note: `shift started ${hhmm(r.shiftStart!, tz)}` }
      : { badge: <StatusBadge tone="neutral" size="sm">Not started</StatusBadge>, word: "Not started", note: r.shiftStart && r.isShiftDay ? `shift at ${hhmm(r.shiftStart, tz)}` : "no shift today" };
  }
  if (presence?.status === "on_leave") return { badge: <PresencePill status="on_leave" short size="sm" />, word: "On leave", note: null };
  return { badge: <StatusBadge tone="muted" size="sm">Done for the day</StatusBadge>, word: "Done for the day", note: r.clockOutAt ? `${formatMinutes(r.workedMinutes)} · out at ${hhmm(r.clockOutAt, tz)}` : null };
}

/** Module "attendance" dashboard widgets (async server components). Owner: ATTENDANCE. */
export const widgets: DashboardWidget[] = [
  {
    id: "attendance.today",
    title: "Today",
    order: 100,
    size: "md",
    permission: "attendance.self",
    async render({ actor }) {
      const [day, presence] = await Promise.all([getMyDay(actor), getMyPresence(actor)]);
      const state = toClockStateDTO(day, actor.employeeId, actor.readOnly);
      const tz = day.timezone;
      const now = day.now;
      const dayLabel = day.workDate === todayIn(tz, now) ? "Today" : "Shift day";
      const shiftEnd = day.shift?.isShiftDay ? day.shift.end : null;
      const untilEnd = shiftEnd ? Math.round((shiftEnd.getTime() - now.getTime()) / 60_000) : null;
      const firstIn = day.sessionsToday[0]?.clockInAt ?? day.open?.clockInAt ?? null;
      const lateMinutes = day.open?.flags?.lateMinutes ?? day.sessionsToday[0]?.flags?.lateMinutes ?? 0;
      const zone = zoneAbbreviation(tz, now);
      return (
        <WidgetFrame
          title={`${dayLabel} · ${fmtDay(day.workDate)}`}
          description={day.shift ? `${day.shift.name} · ${hhmm(day.shift.start, day.shift.timezone)}–${hhmm(day.shift.end, day.shift.timezone)} ${zoneAbbreviation(day.shift.timezone, day.shift.start)}${day.shift.isShiftDay ? "" : " · not a scheduled day"}` : "No shift assigned"}
          more={{ href: "/timesheets", label: "Timesheet" }}
        >
          <ClockPanel key={clockStateKey(state)} initial={state} source="dashboard" />

          <Ledger className="mt-4 border-t border-line">
            <LedgerRow
              label="Clocked in"
              value={firstIn ? <span className="tabular">{hhmm(firstIn, tz)}</span> : <span className="text-ink-muted">Not yet</span>}
              state={lateMinutes ? <StatusBadge tone="warning" size="sm">{formatMinutes(lateMinutes)} late</StatusBadge> : firstIn ? <StatusBadge tone="success" size="sm">On time</StatusBadge> : undefined}
            />
            <LedgerRow label="Breaks" value={<span className="tabular">{day.breakMinutesToday ? formatMinutes(day.breakMinutesToday) : "None yet"}</span>} />
            {shiftEnd && <LedgerRow label="Shift ends" value={<span className="tabular">{hhmm(shiftEnd, tz)} {zone}</span>} meta={untilEnd! > 0 ? `in ${formatMinutes(untilEnd!)}` : "ended"} lines={2} />}
            {day.sessionsToday.length > 1 && <LedgerRow label="Sessions" value={<span className="tabular">{day.sessionsToday.length}</span>} meta="Clocked in more than once today" lines={2} />}
            {day.needsAttention.incomplete > 0 && (
              <LedgerRow
                label={
                  <span className="inline-flex items-center gap-2 text-ink">
                    <AlertTriangle aria-hidden className="size-4 text-warn" />
                    {day.needsAttention.incomplete === 1 ? "One session has no clock-out" : `${day.needsAttention.incomplete} sessions have no clock-out`}
                  </span>
                }
                action={
                  <Button asChild variant="outline" size="sm">
                    <Link href="/attendance#recent">Fix it</Link>
                  </Button>
                }
              />
            )}
            {day.needsAttention.pendingCorrections > 0 && <LedgerRow label={<span className="text-ink-muted">Correction waiting on your lead</span>} value={<span className="tabular">{day.needsAttention.pendingCorrections}</span>} />}
          </Ledger>

          {day.shiftMove && (
            <p className="mt-3 flex items-start gap-2 rounded-sm bg-warn-soft px-3 py-2 text-cell text-warn">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
              From {fmtDay(day.shiftMove.date)} your shift starts at {day.shiftMove.to} instead of {day.shiftMove.from} your time, because US daylight saving time {day.shiftMove.deltaMinutes < 0 ? "begins" : "ends"}.
            </p>
          )}

          <div className="mt-4 border-t border-line pt-4" id="status">
            <PresencePanel initial={toPresenceDTO(presence)} readOnly={actor.readOnly} />
          </div>
        </WidgetFrame>
      );
    },
  },
  {
    id: "attendance.working-now",
    title: "Team now",
    order: 110,
    size: "md",
    permission: "attendance.team.read",
    async render({ actor }) {
      const now = new Date();
      const [rows, pending] = await Promise.all([getWorkingNow(actor, {}, now), listTeamPendingCorrections(actor)]);
      const others = rows.filter((r) => r.employeeId !== actor.employeeId);
      let presence: Awaited<ReturnType<typeof getPresenceMapAll>> = new Map();
      if (others.length) {
        try {
          presence = await getPresenceMapAll(actor, others.map((r) => r.employeeId));
        } catch {
          // Presence is a courtesy on this list; the clock facts still read without it.
        }
      }
      const RANK: Record<WorkingNowRow["state"], number> = { working: 0, on_break: 1, not_started: 2, off: 3 };
      const sorted = [...others].sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name));
      const active = others.filter((r) => r.state === "working" || r.state === "on_break").length;
      const tz = actor.timezone;
      // The other office (company settings); with one office the lane reads in the viewer's zone only.
      const otherTz = otherOfficeZone(tz, await loadRegion()) ?? tz;
      const shown = sorted.slice(0, 8);
      return (
        <WidgetFrame title="Team now" description={others.length ? `${active} of ${others.length} working · ${cityOf(tz)} ${hhmm(now, tz)}${otherTz !== tz ? `, ${cityOf(otherTz)} ${hhmm(now, otherTz)}` : ""}` : undefined} more={{ href: "/team/now", label: others.length > 8 ? `All ${others.length}` : "Overlap view" }}>
          {others.length === 0 ? (
            <EmptyState compact piece="node" title="No team in view yet." description="People you lead or who report to you appear here with their live status and local time." />
          ) : (
            <>
              <div className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(8rem,1.3fr)] gap-x-4 md:grid">
                <span className="col-start-3 flex flex-col items-end text-micro leading-tight font-normal text-ink-muted" aria-hidden>
                  <span>{zoneAbbreviation(tz, now)}</span>
                  {otherTz !== tz && <span className="text-ink-subtle">{zoneAbbreviation(otherTz, now)}</span>}
                </span>
                <span className="col-start-4">
                  <LaneScale otherOffsetMinutes={zoneOffsetMinutes(tz, otherTz, now)} />
                </span>
              </div>
              <Ledger>
                {shown.map((r) => {
                  const p = presence.get(r.employeeId);
                  const dto = p ? toPresenceDTO(p) : undefined;
                  const s = stateOf(r, dto, now, tz);
                  const segs: LaneSegment[] = [
                    ...(r.isShiftDay ? daySegments(r.shiftStart, r.shiftEnd, now, tz, "shift") : []),
                    ...daySegments(r.clockInAt, r.state === "working" || r.state === "on_break" ? null : r.clockOutAt, now, tz, "worked"),
                    ...(r.state === "on_break" ? daySegments(r.breakStartedAt, null, now, tz, "break") : []),
                  ];
                  return (
                    <div key={r.employeeId} className="ledger-row ledger-row--two grid-cols-[minmax(0,1fr)_auto] gap-x-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(8rem,1.3fr)]">
                      <span className="flex min-w-0 items-center gap-3">
                        <UserAvatar name={r.name} src={r.photoFileId ? `/api/files/${r.photoFileId}/avatar` : null} size="sm" />
                        <span className="min-w-0">
                          <span className="block truncate text-body text-ink">{r.name}</span>
                          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-cell text-ink-muted md:hidden">
                            {s.badge}
                            {s.note && <span className="truncate">{s.note}</span>}
                          </span>
                          <span className="hidden truncate text-cell text-ink-muted md:block">{r.designation}</span>
                        </span>
                      </span>
                      <span className="hidden min-w-0 flex-col justify-center text-cell md:flex">
                        <span className="flex">{s.badge}</span>
                        {s.note && <span className="mt-0.5 truncate text-ink-muted">{s.note}</span>}
                      </span>
                      <span className="tabular text-right text-cell text-ink-muted">
                        {cityOf(r.timezone)} · {hhmm(now, r.timezone)}
                      </span>
                      <span className="hidden md:block">
                        <Lane segments={segs} now={minutesOfDay(now, tz)} />
                      </span>
                    </div>
                  );
                })}
              </Ledger>
              <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-cell text-ink-muted" aria-hidden>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-4 rounded-full bg-line-strong/70" /> Shift
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-4 rounded-full bg-ok-dot" /> Working
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-2 w-4 rounded-full bg-warn-dot/70" /> Break
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-block h-3 w-0.5 bg-signal" /> Now
                </span>
              </p>
              {pending.length > 0 && (
                <Link href="/timesheets?view=team" className={cn("mt-3 flex min-h-10 items-center gap-2.5 border-t border-line pt-1 text-ui font-medium text-signal-text fine:hover:underline")}>
                  <AlertTriangle aria-hidden className="size-4 text-warn" />
                  {pending.length === 1 ? "One attendance correction is waiting on you" : `${pending.length} attendance corrections are waiting on you`} →
                </Link>
              )}
            </>
          )}
        </WidgetFrame>
      );
    },
  },
];

import Link from "next/link";
import type { Actor } from "@/platform/authz/actor";
import { todayIn, zoneAbbreviation } from "@/platform/time";
import { Section } from "@/components/shell/section";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { getMyPresence, toPresenceDTO } from "@/modules/presence/service";
import { PresencePanel } from "@/modules/presence/components/presence-control";
import { getMyDay, type MyDay } from "../service";
import { clockStateKey, toClockStateDTO } from "../dto";
import { ClockPanel } from "./clock-control";
import { fmtDay, fmtTime, plural } from "./format";

/** Shift line: anchor-zone hours, plus the viewer's own clock time when the zones differ. */
export function shiftLine(shift: NonNullable<MyDay["shift"]>, viewerTz: string): string {
  const anchor = `${fmtTime(shift.start, shift.timezone)}–${fmtTime(shift.end, shift.timezone)} ${zoneAbbreviation(shift.timezone, shift.start)}`;
  const mine = shift.timezone !== viewerTz ? ` (${fmtTime(shift.start, viewerTz)}–${fmtTime(shift.end, viewerTz)} your time)` : "";
  return `${shift.name} · ${anchor}${mine}${shift.isShiftDay ? "" : " · not a scheduled day"}`;
}

/**
 * The live slab (DIRECTION.md §11.3, §11.5): one object on the floor with the day in its head,
 * the clock, the drawn day and the controls in its body, then anything that needs a hand and
 * the status as ledger rows. `index` joins the page's settle (the dashboard's slot settles
 * the widget itself, so it passes none).
 */
export async function TodayCard({ actor, source, showLinks = true, index, day: given }: { actor: Actor; source: "dashboard" | "attendance_page"; showLinks?: boolean; index?: number; day?: MyDay }) {
  const [day, presence] = await Promise.all([given ?? getMyDay(actor), getMyPresence(actor)]);
  const state = toClockStateDTO(day, actor.employeeId, actor.readOnly);
  // The work date follows the shift (a night or US-hours shift keeps yesterday's date after
  // midnight); only call it "Today" when it is also today on the viewer's calendar.
  const dayLabel = day.workDate === todayIn(day.timezone, day.now) ? "Today" : "Shift day";
  const incomplete = day.needsAttention.incomplete;
  return (
    <Section
      id="today"
      index={index}
      title={`${dayLabel} · ${fmtDay(day.workDate)}`}
      description={day.shift ? shiftLine(day.shift, day.timezone) : "No shift assigned · hours count on your calendar day"}
      actions={
        showLinks ? (
          <Link href="/timesheets" className="rounded-[6px] px-1.5 py-1 text-ui font-medium text-signal-text fine:hover:bg-signal-soft">
            Timesheet
          </Link>
        ) : undefined
      }
    >
      <ClockPanel key={clockStateKey(state)} initial={state} source={source} />
      {(day.shiftMove || incomplete > 0) && (
        <Ledger className="mt-5 border-t border-line pt-1">
          {incomplete > 0 && (
            <LedgerRow
              href="/attendance#recent"
              label={`${incomplete === 1 ? "One session has" : `${plural(incomplete, "session")} have`} no clock-out`}
              meta="Request a correction so the hours count"
              lines={2}
              state={<StatusBadge tone="warning">Needs a correction</StatusBadge>}
            />
          )}
          {day.shiftMove && (
            <LedgerRow
              label={`From ${fmtDay(day.shiftMove.date)} your shift starts at ${day.shiftMove.to} instead of ${day.shiftMove.from}`}
              meta={`US daylight saving time ${day.shiftMove.deltaMinutes < 0 ? "begins" : "ends"}; your time`}
              lines={2}
              state={<StatusBadge tone="info">Shift moves</StatusBadge>}
            />
          )}
        </Ledger>
      )}
      <div className="mt-4 border-t border-line pt-3" id="status">
        <PresencePanel initial={toPresenceDTO(presence)} readOnly={actor.readOnly} />
      </div>
    </Section>
  );
}

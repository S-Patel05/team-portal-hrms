import { Suspense } from "react";
import type { Actor } from "@/platform/authz/actor";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { cityOf } from "@/components/shell/city";
import { requirePagePermission } from "@/platform/authz";
import { getWorkingNow, listScopedTeams } from "@/modules/attendance/service";
import { getPresenceMapAll, toPresenceDTO } from "@/modules/presence/service";
import { WorkingNowBoard, type WorkingNowRowDTO } from "@/modules/attendance/components/working-now-board";
import { TeamChips } from "@/modules/attendance/components/team-timesheet-table";
import { countWord, plural } from "@/modules/attendance/components/format";
import { WorkingNowSkeleton } from "@/modules/attendance/components/page-skeletons";
import { bucketRows } from "@/modules/attendance/presence-buckets";

export const metadata = { title: "Working now" };

const UUID = /^[0-9a-f-]{36}$/i;

/** "Nine working in New York and one in London; one is on a break and three haven't started." */
function standfirstFor(rows: WorkingNowRowDTO[], teamName: string | null, now: Date): string {
  if (rows.length === 0) return "No one is in your view yet.";
  // The same exclusive buckets as the tiles and Home (L5): "working" never counts people on a break.
  const b = bucketRows(rows, now);
  const on = b.working;
  const byCity = new Map<string, number>();
  for (const r of on) byCity.set(cityOf(r.timezone), (byCity.get(cityOf(r.timezone)) ?? 0) + 1);
  const cities = [...byCity.entries()].sort((a, b) => b[1] - a[1]);
  const where = cities.length === 0 ? `${countWord(0)} is working right now${teamName ? ` in ${teamName}` : ""}` : cities.map(([city, n], i) => `${i === 0 ? countWord(n) : countWord(n, { cap: false })}${i === 0 ? " working" : ""} in ${city}`).join(" and ");
  const onBreak = b.on_break.length;
  const notStarted = b.not_in.length;
  const later = b.later.length;
  const done = b.off.length;
  const tail = [
    onBreak ? `${countWord(onBreak, { cap: false })} ${onBreak === 1 ? "is" : "are"} on a break` : null,
    notStarted ? `${countWord(notStarted, { cap: false })} ${notStarted === 1 ? "is" : "are"} not in yet` : null,
    later ? `${countWord(later, { cap: false })} ${later === 1 ? "starts" : "start"} later today` : null,
    done ? `${countWord(done, { cap: false })} ${done === 1 ? "is" : "are"} off for the day` : null,
  ].filter(Boolean) as string[];
  const second = tail.length ? `; ${tail.join(", ")}` : "";
  return `${where}${second}.`;
}

/** Access is decided before anything streams; the designed loading state is the Suspense fallback around the body. */
export default async function WorkingNowPage({ searchParams }: { searchParams: Promise<{ team?: string }> }) {
  const actor = await requirePagePermission("attendance.team.read");
  const { team } = await searchParams;
  return (
    <Suspense fallback={<WorkingNowSkeleton />}>
      <WorkingNowBody actor={actor} team={team} />
    </Suspense>
  );
}

async function WorkingNowBody({ actor, team }: { actor: Actor; team?: string }) {
  const teamId = team && UUID.test(team) ? team : null;
  const now = new Date();
  const [rows, teams] = await Promise.all([getWorkingNow(actor, { teamId }, now), listScopedTeams(actor)]);
  const presence = rows.length ? await getPresenceMapAll(actor, rows.map((r) => r.employeeId)) : new Map();
  const dto: WorkingNowRowDTO[] = rows.map((r) => ({
    employeeId: r.employeeId,
    name: r.name,
    designation: r.designation,
    timezone: r.timezone,
    avatarUrl: r.photoFileId ? `/api/files/${r.photoFileId}/avatar` : null,
    shiftName: r.shiftName,
    shiftTimezone: r.shiftTimezone,
    shiftStart: r.shiftStart?.toISOString() ?? null,
    shiftEnd: r.shiftEnd?.toISOString() ?? null,
    isShiftDay: r.isShiftDay,
    state: r.state,
    breakKind: r.breakKind,
    breakStartedAt: r.breakStartedAt?.toISOString() ?? null,
    clockInAt: r.clockInAt?.toISOString() ?? null,
    clockOutAt: r.clockOutAt?.toISOString() ?? null,
    workMode: r.workMode,
    workedMinutes: r.workedMinutes,
    lateMinutes: r.lateMinutes,
    presence: presence.get(r.employeeId) ? toPresenceDTO(presence.get(r.employeeId)!) : null,
  }));
  const teamName = teamId ? (teams.find((t) => t.id === teamId)?.name ?? null) : null;

  return (
    <>
      <PageHeader
        title="Working now"
        standfirst={standfirstFor(dto, teamName, now)}
        folio={`${plural(dto.length, "person", "people")} on your teams`}
        clocks
        timeZone={actor.timezone}
        meta={
          <span className="inline-flex items-center gap-2 text-meta text-ink-2">
            <span className="kw-live" aria-hidden />
            Updates by itself when someone clocks in, takes a break or changes status
          </span>
        }
        tools={<TeamChips teams={teams} value={teamId} baseHref="/team/now" />}
      />
      {dto.length === 0 ? (
        <EmptyState piece="node" title="Your team will appear here." description="This page lists the people on teams you lead and people who report to you. Ask your admin to add you as a team lead." />
      ) : (
        <div data-tour="team-now.board" className="min-w-0">
        <WorkingNowBoard rows={dto} viewerTz={actor.timezone} nowIso={now.toISOString()} />
        </div>
      )}
    </>
  );
}

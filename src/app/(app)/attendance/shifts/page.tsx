import { forbidden } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { requirePageActor } from "@/platform/authz";
import { todayIn, zoneAbbreviation, zonedInstant } from "@/platform/time";
import { canManageShifts, listShiftAssignments, listShiftTemplates } from "@/modules/attendance/service";
import { AssignShifts, ShiftRowActions, ShiftTemplateDialog, type AssignmentRowDTO, type ShiftDTO } from "@/modules/attendance/components/shift-admin";
import { countWord, plural } from "@/modules/attendance/components/format";
import { loadRegion } from "@/modules/settings/region";
import { cityOf } from "@/components/shell/city";

export const metadata = { title: "Shifts" };

const DAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function daysLabel(days: number[]) {
  const s = [...days].sort().join(",");
  if (s === "1,2,3,4,5") return "Mon–Fri";
  if (s === "1,2,3,4,5,6") return "Mon–Sat";
  if (s === "1,2,3,4,5,6,7") return "Every day";
  return days.map((d) => DAY[d - 1]).join(", ");
}

/** When a shift starts, read in the company's primary zone. */
function startsIn(s: ShiftDTO, date: string, zone: string) {
  const start = zonedInstant(date, s.startLocal, s.timezone);
  return new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: zone }).format(start);
}

export default async function ShiftsPage() {
  const actor = await requirePageActor();
  if (!canManageShifts(actor)) forbidden();
  const [templates, assignments] = await Promise.all([listShiftTemplates(actor), listShiftAssignments(actor)]);
  const today = todayIn(actor.timezone);
  const officeZone = (await loadRegion()).defaultTimezone;
  const shifts: ShiftDTO[] = templates.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    timezone: t.timezone,
    startLocal: t.startLocal,
    endLocal: t.endLocal,
    workDays: t.workDays,
    breakMinutes: t.breakMinutes,
    graceLateMinutes: t.graceLateMinutes,
    graceEarlyMinutes: t.graceEarlyMinutes,
    isDefault: t.isDefault,
    assignedCount: t.assignedCount,
  }));
  const people: AssignmentRowDTO[] = assignments.map((p) => ({
    id: p.id,
    name: p.name,
    code: p.code,
    designation: p.designation,
    timezone: p.timezone,
    currentShiftId: p.current?.shiftTemplateId ?? null,
    currentFrom: p.current?.effectiveFrom ?? null,
    upcoming: p.upcoming ? { shiftId: p.upcoming.shiftTemplateId, from: p.upcoming.effectiveFrom } : null,
  }));
  const def = shifts.find((s) => s.isDefault);
  const assigned = shifts.reduce((n, s) => n + s.assignedCount, 0);
  const upcoming = people.filter((p) => p.upcoming).length;
  const standfirst = shifts.length
    ? `${countWord(shifts.length)} shift${shifts.length === 1 ? "" : "s"}, ${plural(assigned, "person", "people")} assigned${def ? `; ${def.name} is the default for anyone without one` : "; no default is set yet"}.${upcoming ? ` ${countWord(upcoming)} ${upcoming === 1 ? "move is" : "moves are"} scheduled.` : ""}`
    : "No shifts yet. The company's standard day becomes the default for anyone without an assignment.";

  return (
    <>
      <PageHeader
        title="Shifts"
        standfirst={standfirst}
        folio="Attendance · admin"
        clocks
        timeZone={actor.timezone}
        breadcrumbs={[{ label: "Attendance", href: "/attendance" }, { label: "Shifts" }]}
        tools={
          <ShiftTemplateDialog
            trigger={
              <Button variant="node" size="sm">
                New shift
              </Button>
            }
          />
        }
      />
      <div className="flex flex-col gap-5">
        <Section id="templates" index={1} title="Shift patterns" count={shifts.length ? String(shifts.length) : undefined} description="Changing a shift affects future days only. Days already recorded keep the hours they were checked against.">
          {shifts.length === 0 ? (
            <EmptyState compact piece="stem" title="No shifts yet." description="Create the company’s standard day first. Anyone without a shift gets it." />
          ) : (
            <Table>
              <caption className="sr-only">Shift patterns</caption>
              <TableHeader>
                <TableRow className="fine:hover:bg-transparent">
                  <TableHead>Shift</TableHead>
                  <TableHead>Hours</TableHead>
                  <TableHead>Starts in {cityOf(officeZone)}</TableHead>
                  <TableHead>Days</TableHead>
                  <TableHead className="text-right">Grace</TableHead>
                  <TableHead className="text-right">People</TableHead>
                  <TableHead className="text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shifts.map((s) => {
                  const winter = startsIn(s, "2027-01-12", officeZone);
                  const summer = startsIn(s, "2027-07-13", officeZone);
                  const tall = Boolean(s.description) || winter !== summer || s.endLocal <= s.startLocal;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className={tall ? "h-auto py-1.5 align-top whitespace-normal" : undefined}>
                        <span className="text-ink">{s.name}</span>
                        {s.isDefault && <span className="ml-2 text-ink-muted">· default</span>}
                        {s.description && <span className="block max-w-[40ch] text-ink-muted">{s.description}</span>}
                      </TableCell>
                      <TableCell className={tall ? "tabular h-auto py-1.5 align-top" : "tabular"}>
                        {s.startLocal}–{s.endLocal} <span className="text-ink-muted">{zoneAbbreviation(s.timezone)}</span>
                        {s.endLocal <= s.startLocal && <span className="block text-ink-muted">Crosses midnight</span>}
                      </TableCell>
                      <TableCell className={tall ? "tabular h-auto py-1.5 align-top" : "tabular"}>
                        {winter === summer ? (
                          winter
                        ) : (
                          <>
                            {winter} <span className="text-ink-muted">winter</span>
                            <span className="block">
                              {summer} <span className="text-ink-muted">summer</span>
                            </span>
                          </>
                        )}
                      </TableCell>
                      <TableCell className={tall ? "h-auto py-1.5 align-top" : undefined}>{daysLabel(s.workDays)}</TableCell>
                      <TableCell className={tall ? "tabular h-auto py-1.5 text-right align-top text-ink-muted" : "tabular text-right text-ink-muted"}>
                        {s.graceLateMinutes} m late · {s.graceEarlyMinutes} m early
                      </TableCell>
                      <TableCell className={tall ? "tabular h-auto py-1.5 text-right align-top" : "tabular text-right"}>{s.assignedCount}</TableCell>
                      <TableCell className={tall ? "h-auto py-1 align-top" : undefined}>
                        <ShiftRowActions shift={s} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Section>
        <Section id="assignments" index={2} title="Who works which shift" count={String(people.length)} description="Pick people, a shift and a start date. Their old shift ends the day before, so past days stay as they were.">
          {shifts.length === 0 ? (
            <p className="py-1 text-body text-ink-muted">Create a shift first.</p>
          ) : (
            <AssignShifts people={people} shifts={shifts.map((s) => ({ id: s.id, name: s.name }))} defaultShiftName={def?.name ?? null} today={today} />
          )}
        </Section>
      </div>
    </>
  );
}

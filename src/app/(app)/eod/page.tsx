import { Suspense } from "react";
import Link from "next/link";
import { EodLoadingView } from "./loading-view";
import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { EmptyState } from "@/components/shell/empty-state";
import { StatusBadge } from "@/components/shell/status-badge";
import { CircleCheck } from "lucide-react";
import { requirePagePermission } from "@/platform/authz";
import { todayIn, zoneAbbreviation } from "@/platform/time";
import { getMyDay, listMyReports, type EodHistoryRow, type MyEodDay } from "@/modules/eod/service";
import { formatMinutes } from "@/modules/eod/timing";
import { EodForm, type FormLine } from "@/modules/eod/components/eod-form";
import { DateSwitcher, EditSubmittedReport, ReportComments } from "@/modules/eod/components/report-actions";
import { BlockerList, EodStatusBadge, ReportLines } from "@/modules/eod/components/report-view";

export const metadata = { title: "End-of-day report" };

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function fmtLong(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}
function fmtShort(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}
function fmtTime(d: Date, tz: string) {
  return `${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz }).format(d)} ${zoneAbbreviation(tz, d)}`;
}

function formLines(day: MyEodDay): FormLine[] {
  if (day.report) {
    return day.report.lines.map((l) => ({ key: l.id, kind: l.kind, text: l.text, actionItemId: l.actionItemId, source: null }));
  }
  return (day.prefill?.lines ?? []).map((l, i) => ({ key: `p${i}`, kind: l.kind, text: l.text, actionItemId: l.actionItemId ?? null, source: l.source }));
}

/** The standfirst: the day, the shift, and what is true now (prefilled from · sent at · read by). */
function standfirst(day: MyEodDay, tz: string) {
  const r = day.report;
  const [eh, em] = day.shift.end.split(":").map(Number) as [number, number];
  const due = `Due by ${((eh + 11) % 12) + 1}:${String(em).padStart(2, "0")} ${eh < 12 ? "AM" : "PM"} ${zoneAbbreviation(day.shift.timezone)}, goes to your lead`;
  if (r && r.status !== "draft") {
    const sent = r.submittedAt ? `You sent it at ${fmtTime(r.submittedAt, tz)}${r.late ? ", after it was due" : ""}` : "You sent it";
    const read = r.reviewedAt ? `Read by ${r.reviewedByName}` : "Your lead has not read it yet";
    return `${fmtLong(day.workDate)}. ${sent}. ${read}. ${formatMinutes(r.minutesWorked)} worked.`;
  }
  if (!day.isWorkingDay && !r) return `${fmtLong(day.workDate)} is not a working day for you. No report is expected; if you worked anyway you can still file one.`;
  const n = day.prefill?.lines.length ?? 0;
  const from = n > 0 ? `We filled in ${n} ${n === 1 ? "line" : "lines"} from today’s tasks${day.attendanceMinutes !== null ? " and your hours" : ""}. Check them, then send. It takes about 3 minutes.` : "No task changes today. Write what you worked on.";
  return `${stillYesterday(day)}${fmtLong(day.workDate)} · ${due}. ${r ? "Your draft is saved. " : ""}${from}`;
}

/**
 * After midnight but before the next shift's window opens (4 hours before it starts), the current report
 * is still the previous day's. Say so in one line, so an early starter or night worker is not left
 * wondering why "today" is yesterday (E6). Wording only: the work-date rule itself is unchanged.
 */
function stillYesterday(day: MyEodDay): string {
  const today = todayIn(day.shift.timezone);
  if (day.workDate !== day.currentWorkDate || day.workDate >= today) return "";
  const [h, m] = day.shift.start.split(":").map(Number) as [number, number];
  const opens = (h * 60 + m - 240 + 1440) % 1440;
  const oh = Math.floor(opens / 60);
  const at = `${((oh + 11) % 12) + 1}:${String(opens % 60).padStart(2, "0")} ${oh < 12 ? "AM" : "PM"}`;
  const weekday = (d: string) => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
  return `This is still ${weekday(day.workDate)}’s report. ${weekday(today)}’s opens at ${at}, 4 hours before your shift. `;
}

export default async function EodPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  // Access is decided here, before anything streams; the report loads behind the designed skeleton.
  const actor = await requirePagePermission("eod.self");
  const { date } = await searchParams;
  return (
    <Suspense fallback={<EodLoadingView />}>
      <EodBody actor={actor} date={date} />
    </Suspense>
  );
}

async function EodBody({ actor, date }: { actor: Awaited<ReturnType<typeof requirePagePermission>>; date?: string }) {
  const day = await getMyDay(actor, date && ISO.test(date) ? date : undefined);
  const history = await listMyReports(actor, 14);
  const r = day.report;
  const isToday = day.workDate === todayIn(day.shift.timezone);
  const isCurrent = day.workDate === day.currentWorkDate;
  const writing = day.editable && (!r || r.status === "draft");

  return (
    <>
      <PageHeader
        title={isToday || isCurrent ? "End-of-day report" : `End-of-day report · ${fmtShort(day.workDate)}`}
        standfirst={standfirst(day, actor.timezone)}
        meta={r ? <EodStatusBadge status={r.status} /> : undefined}
        tools={
          <>
            {actor.permissions.has("eod.team.read") && (
              <Link href="/eod/team" className="hidden text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline md:inline">
                Team reports
              </Link>
            )}
            <DateSwitcher value={day.workDate} dates={day.editableDates} current={day.currentWorkDate} />
          </>
        }
      />

      <div className="space-y-5">
        {day.earlierBlockers.length > 0 && (
          <Section index={1} title="Still blocked from earlier" count={day.earlierBlockers.length} description="Your lead sees these on Home until someone marks them solved.">
            <BlockerList blockers={day.earlierBlockers} showPerson={false} />
          </Section>
        )}

        {writing ? (
          <section aria-label="Write your report" data-tour="eod.form" className="kw-settle" style={{ "--i": 2 } as React.CSSProperties}>
            <EodForm
              key={`${day.workDate}-${r?.id ?? "new"}`}
              workDate={day.workDate}
              initialLines={formLines(day)}
              initialMinutes={r?.minutesWorked ?? day.prefill?.minutesWorked ?? null}
              attendanceMinutes={day.attendanceMinutes}
              initialNotes={r?.notes ?? null}
              status={r ? "draft" : "new"}
            />
          </section>
        ) : r ? (
          <div className="kw-settle" style={{ "--i": 2 } as React.CSSProperties}>
            <EditSubmittedReport workDate={day.workDate} lines={formLines(day)} minutes={r.minutesWorked} attendanceMinutes={day.attendanceMinutes} notes={r.notes}>
              <PaperSheet
                index={2}
                kicker={{
                  left: `${fmtShort(r.workDate)} · ${r.employee.name}`,
                  right: `${r.submittedAt ? `Sent ${fmtTime(r.submittedAt, actor.timezone)}` : "Draft"} · ${formatMinutes(r.minutesWorked)}`,
                }}
                className="mx-auto max-w-[760px]"
              >
                <ReportLines lines={r.lines} canResolve={r.canResolveBlockers} timeZone={actor.timezone} />
                {r.notes && (
                  <section className="mt-6 border-t border-sheet-line pt-6">
                    <div className="grid grid-cols-[2.75rem_minmax(0,1fr)]">
                      <span aria-hidden />
                      <div>
                        <h2 className="mb-3 text-[1.125rem] font-semibold text-sheet-ink">Notes</h2>
                        <p className="kw-read whitespace-pre-wrap text-sheet-ink">{r.notes}</p>
                      </div>
                    </div>
                  </section>
                )}
                {r.status === "reviewed" && (
                  <p className="mt-8 inline-flex items-center gap-2 border-t border-sheet-line pt-4 text-cell text-sheet-muted">
                    <CircleCheck aria-hidden className="size-4 shrink-0 text-ok" />
                    Read by {r.reviewedByName}. A report your lead has read cannot be changed; add a comment if something changed.
                  </p>
                )}
              </PaperSheet>
            </EditSubmittedReport>
          </div>
        ) : (
          <EmptyState piece="stem" title="No report for this day." description="You can write a report for today and the past seven days. Pick a day above." />
        )}

        {r && r.status !== "draft" && (
          <Section index={3} title="Comments" id="comments" count={r.comments.length || undefined} className="mx-auto w-full max-w-[760px]">
            <ReportComments reportId={r.id} comments={r.comments} canComment={r.canComment} timeZone={actor.timezone} />
          </Section>
        )}

        <History rows={history} current={day.workDate} index={4} />
      </div>
    </>
  );
}

/** Recent reports as ledger rows: day · state word · hours · done · open blockers (Bad word) · comments. */
function History({ rows, current, index }: { rows: EodHistoryRow[]; current: string; index: number }) {
  const past = rows.filter((r) => r.workDate !== current);
  if (past.length === 0) {
    return (
      <Section index={index} title="Your recent reports" description="The last two weeks" variant="flush">
        <p className="text-body text-ink-muted">Nothing earlier yet. Each report you send lands here with your lead’s comments.</p>
      </Section>
    );
  }
  return (
    <Section index={index} title="Your recent reports" description="The last two weeks" contentClassName="px-0 pb-0">
      <ul className="ledger">
        {past.map((r) => (
          <li key={r.id}>
            <Link href={`/eod/reports/${r.id}`} className="ledger-row ledger-row--link px-5">
              <div className="flex min-w-0 items-center gap-4">
                <span className="tabular w-24 shrink-0 text-body text-ink">{fmtShort(r.workDate)}</span>
                <EodStatusBadge status={r.status} />
                {r.late && (
                  <StatusBadge tone="warning" size="sm">
                    Late
                  </StatusBadge>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-4 text-cell text-ink-muted">
                <span className="tabular hidden sm:inline">{formatMinutes(r.minutesWorked)}</span>
                <span className="tabular hidden sm:inline">{r.done} done</span>
                {r.openBlockers > 0 && (
                  <StatusBadge tone="danger" size="sm">
                    <span className="tabular">{r.openBlockers}</span> open {r.openBlockers > 1 ? "blockers" : "blocker"}
                  </StatusBadge>
                )}
                {r.comments > 0 && (
                  <span className="tabular">
                    {r.comments} {r.comments > 1 ? "comments" : "comment"}
                  </span>
                )}
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

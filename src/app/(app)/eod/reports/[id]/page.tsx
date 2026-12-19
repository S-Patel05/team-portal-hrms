import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { PaperSheet } from "@/components/shell/paper-sheet";
import { Section } from "@/components/shell/section";
import { CircleCheck, Clock3 } from "lucide-react";
import { requirePageActor } from "@/platform/authz";
import { isAppError } from "@/platform/errors";
import { zoneAbbreviation } from "@/platform/time";
import { fmtClock } from "@/platform/time/display";
import { getReport, type EodReportDTO } from "@/modules/eod/service";
import { formatMinutes } from "@/modules/eod/timing";
import { ReportComments, ReviewButton } from "@/modules/eod/components/report-actions";
import { EodStatusBadge, ReportLines } from "@/modules/eod/components/report-view";

export const metadata = { title: "EOD report" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fmtLong(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}
function fmtShort(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}
function fmtTime(d: Date, tz: string) {
  return `${fmtClock(d, tz)} ${zoneAbbreviation(tz, d)}`;
}
function relative(d: Date, now = new Date()) {
  const days = Math.round((now.getTime() - d.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return fmtShort(d.toISOString().slice(0, 10));
}

/** The facts line under the title: sent when (both zones when they differ) · late · read by whom. */
function standfirst(r: EodReportDTO, viewerTz: string) {
  const sent = r.submittedAt
    ? `Sent ${fmtTime(r.submittedAt, r.employee.timezone)}${viewerTz !== r.employee.timezone ? ` · ${fmtTime(r.submittedAt, viewerTz)}` : ""}${r.late ? ", late" : ""}`
    : "Not sent yet";
  const read = r.reviewedAt ? `read by ${r.reviewedByName} ${relative(r.reviewedAt)}` : r.canReview ? "waiting on you" : "waiting to be read";
  const edited = r.editedAfterSubmitAt ? " · edited after sending" : "";
  return `${fmtLong(r.workDate)} · ${sent} · ${read} · ${formatMinutes(r.minutesWorked)} reported${edited}.`;
}

export default async function EodReportPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageActor();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  let r: EodReportDTO;
  try {
    r = await getReport(actor, id);
  } catch (e) {
    if (isAppError(e) && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }
  const crumbs = r.isMine ? [{ label: "End-of-day report", href: "/eod" }, { label: fmtShort(r.workDate) }] : [{ label: "Team reports", href: `/eod/team?date=${r.workDate}` }, { label: r.employee.name }];
  const first = r.employee.name.split(" ")[0];

  return (
    <>
      <PageHeader
        variant="read"
        breadcrumbs={crumbs}
        title={r.isMine ? "Your end of day" : `${first}’s end of day`}
        standfirst={standfirst(r, actor.timezone)}
        meta={<EodStatusBadge status={r.status} />}
        tools={
          <>
            {r.isMine && r.status !== "reviewed" && (
              <Link href={`/eod?date=${r.workDate}`} className="text-ui text-ink underline-offset-[0.2em] decoration-line-strong fine:hover:underline">
                Edit report
              </Link>
            )}
            {r.canReview && <ReviewButton reportId={r.id} employeeName={r.employee.name} />}
          </>
        }
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,760px)_minmax(18rem,320px)] lg:items-start">
        <PaperSheet
          index={1}
          kicker={{
            left: `${fmtShort(r.workDate)} · ${r.employee.name}`,
            right: `${r.submittedAt ? `Sent ${fmtTime(r.submittedAt, r.employee.timezone)}` : "Draft"} · ${formatMinutes(r.minutesWorked)}${r.attendanceMinutes !== null ? ` of ${formatMinutes(r.attendanceMinutes)} clocked` : ""}`,
          }}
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
          <footer className="mt-10 flex flex-wrap items-center justify-between gap-2 border-t border-sheet-line pt-4 text-cell text-sheet-muted">
            <span>
              {r.employee.name} · {r.employee.designation}
            </span>
            {r.reviewedAt ? (
              <span className="inline-flex items-center gap-1.5">
                <CircleCheck aria-hidden className="size-4 text-ok" />
                Reviewed by {r.reviewedByName}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <Clock3 aria-hidden className="size-4 text-warn" />
                Not reviewed yet
              </span>
            )}
          </footer>
        </PaperSheet>

        <Section index={2} title="Comments" id="comments" count={r.comments.length || undefined} variant="plain">
          <ReportComments reportId={r.id} comments={r.comments} canComment={r.canComment} timeZone={actor.timezone} primary={!r.canReview} />
        </Section>
      </div>
    </>
  );
}

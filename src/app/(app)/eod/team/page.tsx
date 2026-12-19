import { PageHeader } from "@/components/shell/page-header";
import { Section } from "@/components/shell/section";
import { EmptyState } from "@/components/shell/empty-state";
import { KpiTile } from "@/components/shell/stat-card";
import { Ban, ClipboardCheck, Clock3, UserX } from "lucide-react";
import { requirePagePermission } from "@/platform/authz";
import { currentWorkDate, openTeamBlockers, teamDay } from "@/modules/eod/service";
import { TeamDayControls } from "@/modules/eod/components/report-actions";
import { BlockerList } from "@/modules/eod/components/report-view";
import { TeamTable } from "@/modules/eod/components/team-table";

export const metadata = { title: "Team reports" };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fmtLong(d: string) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
}

const WORDS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const word = (n: number, max = 12) => (n <= max ? (WORDS[n] ?? String(n)) : String(n));

export default async function TeamEodPage({ searchParams }: { searchParams: Promise<{ date?: string; team?: string }> }) {
  const actor = await requirePagePermission("eod.team.read");
  const sp = await searchParams;
  const today = await currentWorkDate(actor.employeeId, actor.timezone);
  // Without ?date= each person is shown for their OWN current work date (night and
  // US-hours shifts are on a different one than yours); with it, for that calendar date.
  const explicit = sp.date && ISO.test(sp.date) && sp.date <= today ? sp.date : undefined;
  const date = explicit ?? today;
  const teamId = sp.team && UUID.test(sp.team) ? sp.team : undefined;
  const [day, blockers] = await Promise.all([teamDay(actor, { date: explicit, teamId }), openTeamBlockers(actor, 100)]);
  const s = day.summary;
  const isToday = day.mode === "today";
  const notExpected = s.people - s.expected - s.notDueYet;
  const missingNames = day.rows.filter((r) => r.expected && !r.report && !r.onLeave && !r.holiday && !r.dueFrom).map((r) => r.employee.name);

  const when = isToday ? "today" : `for ${fmtLong(date)}`;
  const sent = s.expected === 0 ? `No reports are expected ${when}` : `${s.expected > 12 ? s.submitted : word(s.submitted)} of ${s.expected} sent ${when}`;
  const missing =
    missingNames.length === 0
      ? s.expected > 0
        ? "; everyone expected has reported"
        : ""
      : missingNames.length <= 2
        ? `; ${missingNames.join(" and ")} ${missingNames.length === 1 ? "has" : "have"} not sent one yet`
        : `; ${missingNames.length} people have not sent one yet`;
  const review = s.awaitingReview > 0 ? ` ${word(s.awaitingReview)} ${s.awaitingReview === 1 ? "waits" : "wait"} for your review` : "";
  const blocked = blockers.length > 0 ? `${review ? ", and" : ""} ${blockers.length === 1 ? "one blocker is" : `${blockers.length} blockers are`} open across the team.` : review ? "." : "";
  const standfirst = `${sent}${missing}.${review || blocked ? `${review}${blocked}` : ""}`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: "End-of-day report", href: "/eod" }, { label: "Team reports" }]}
        title="Team reports"
        standfirst={standfirst}
        clocks
        timeZone={actor.timezone}
        tools={<TeamDayControls date={date} today={today} teamId={teamId} teams={day.teams} />}
      />

      <div className="space-y-5">
        <section aria-label={`At a glance, ${isToday ? "each person’s own work date" : fmtLong(date)}`} className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-4">
          <KpiTile icon={UserX} label="Not sent yet" value={s.missing} tone={s.missing > 0 ? "attention" : "default"} hint={s.missing ? (isToday ? "Due and not sent yet" : "No report for this date") : "Everyone has reported"} />
          <KpiTile icon={ClipboardCheck} label="Waiting for your review" value={s.awaitingReview} hint={`${s.reviewed} reviewed`} />
          <KpiTile icon={Ban} label="Open blockers" value={blockers.length} tone={blockers.length > 0 ? "attention" : "default"} hint={blockers.length ? "Until someone resolves them" : "Nobody is blocked"} href="#blockers" />
          <KpiTile icon={Clock3} label="Not due yet" value={s.notDueYet} hint={notExpected > 0 ? `${notExpected} not expected today` : "Reminder windows still open"} />
        </section>

        <Section index={2} tour="eod-team.reports" title="Reports" count={day.rows.length || undefined} description="Missing first, then waiting for review, then not due yet" variant="plain">
          {day.rows.length === 0 ? (
            <EmptyState piece="node" title="No one to review here." description={teamId ? "This team has no other active members." : "People you lead or manage appear here once they’re on your team."} />
          ) : (
            <TeamTable rows={day.rows} viewerTz={actor.timezone} date={date} isToday={isToday} />
          )}
        </Section>

        <Section index={3} id="blockers" title="Open blockers" count={blockers.length || undefined} description="Reported in end-of-day reports and not solved yet. They stay here, and on Home, until someone marks them solved." variant={blockers.length ? "surface" : "flush"}>
          {blockers.length === 0 ? <p className="text-body text-ink-muted">Nothing in anyone’s way. A blocker listed in an EOD shows here until it is resolved.</p> : <BlockerList blockers={blockers} />}
        </Section>
      </div>
    </>
  );
}

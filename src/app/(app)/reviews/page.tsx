import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { DATE_LOCALE } from "@/platform/time/format";
import { listMyReviews } from "@/modules/specs/service";
import { ReviewList } from "@/modules/specs/components/review-list";

export const metadata = { title: "Reviews" };
export const dynamic = "force-dynamic";

function dueWord(iso: string, timeZone: string) {
  return new Intl.DateTimeFormat(DATE_LOCALE, { weekday: "long", timeZone }).format(new Date(iso));
}

export default async function ReviewsPage() {
  const actor = await requirePagePermission("specs.review");
  const { mine, assignedByMe } = await listMyReviews(actor);
  const open = mine.filter((r) => r.status === "assigned" || r.status === "in_progress");
  const done = mine.filter((r) => r.status === "submitted");
  const overdue = open.filter((r) => r.overdue);
  const waitingOnOthers = assignedByMe.filter((r) => r.status === "assigned" || r.status === "in_progress");
  const soonest = [...open].sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];

  // "2 specifications assigned to you · one due Friday."
  const standfirst =
    open.length === 0
      ? waitingOnOthers.length
        ? `Nothing is waiting for you. ${waitingOnOthers.length} review${waitingOnOthers.length === 1 ? "" : "s"} you asked for ${waitingOnOthers.length === 1 ? "is" : "are"} still open.`
        : "Nothing is waiting for you. When a manager asks you to review a specification, it appears here and in your Inbox."
      : `${open.length === 1 ? "1 specification is" : `${open.length} specifications are`} waiting for your review${overdue.length ? `, and ${overdue.length} ${overdue.length === 1 ? "is" : "are"} late` : soonest ? `. The next one is due ${dueWord(soonest.dueAt, actor.timezone)}` : ""}.`;

  return (
    <div>
      <PageHeader title="Reviews" standfirst={standfirst} clocks timeZone={actor.timezone} />

      <div className="space-y-5">
        <Section title="Waiting for you" index={1} contentClassName="pt-0" variant={open.length === 0 ? "plain" : "surface"}>
          {open.length === 0 ? (
            <EmptyState
              piece="lower"
              hue="green"
              compact
              title="You're all caught up"
              description="When someone asks for your review, you mark each section as fine or with an issue, then give an overall answer."
              action={
                <Button variant="outline" asChild>
                  <Link href="/specs">Browse specifications</Link>
                </Button>
              }
            />
          ) : (
            <ReviewList reviews={open} canCancel={false} showDocument selfId={actor.employeeId} timeZone={actor.timezone} />
          )}
        </Section>

        {waitingOnOthers.length > 0 && (
          <Section title="Reviews you asked for" count={waitingOnOthers.length} index={2} contentClassName="pt-0">
            <ReviewList reviews={waitingOnOthers} canCancel showDocument selfId={actor.employeeId} timeZone={actor.timezone} />
          </Section>
        )}

        {done.length > 0 && (
          <Section title="Answered" count={done.length} index={3} contentClassName="pt-0">
            <ReviewList reviews={done} canCancel={false} showDocument selfId={actor.employeeId} timeZone={actor.timezone} />
          </Section>
        )}
      </div>
    </div>
  );
}

import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { requirePagePermission } from "@/platform/authz";
import { listDocumentReviews } from "@/modules/specs/service";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { ReviewList } from "@/modules/specs/components/review-list";
import { outlineOf } from "@/modules/specs/model/blocks";

export const metadata = { title: "Reviews" };

export default async function DocReviewsPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const reviews = await listDocumentReviews(actor, docId);
  // section titles across the draft (block ids are stable across versions)
  const sectionTitles = Object.fromEntries(outlineOf(spec.blocks).map((o) => [o.id, `${o.number} ${o.text}`]));
  sectionTitles.document = "Whole document";

  if (reviews.length === 0) {
    return (
      <EmptyState
        piece="lower"
        hue="green"
        title="No reviews yet"
        description={
          spec.capabilities.canAssignReview
            ? "Choose “Ask someone to review” in the ••• menu above. Each reviewer marks every section as fine or with an issue, then gives an overall answer."
            : "A manager can ask colleagues to review a version. Their answers appear here."
        }
      />
    );
  }
  const open = reviews.filter((r) => r.status === "assigned" || r.status === "in_progress");
  const done = reviews.filter((r) => r.status === "submitted");
  const cancelled = reviews.filter((r) => r.status === "cancelled");
  const overdue = open.filter((r) => r.overdue).length;
  return (
    <div className="space-y-5">
      <p className="kw-settle max-w-[72ch] text-body text-pretty text-ink" style={{ "--i": 1 } as React.CSSProperties}>
        {open.length === 0 ? "No review is open." : open.length === 1 ? "1 review is open" : `${open.length} reviews are open`}
        {open.length > 0 && (overdue ? `, and ${overdue} ${overdue === 1 ? "is" : "are"} late.` : ".")} {done.length === 0 ? "None answered yet" : `${done.length} answered`}
        {cancelled.length ? `, ${cancelled.length} cancelled` : ""}.
      </p>
      {(
        [
          { title: "Open", list: open, i: 2 },
          { title: "Answered", list: done, i: 3 },
          { title: "Cancelled", list: cancelled, i: 4 },
        ] as const
      ).map(({ title, list, i }) =>
        list.length > 0 ? (
          <Section key={title} title={title} count={list.length} index={i} contentClassName="pt-0">
            <ReviewList reviews={list} sectionTitles={sectionTitles} canCancel={spec.capabilities.canAssignReview} selfId={actor.employeeId} timeZone={actor.timezone} />
          </Section>
        ) : null,
      )}
    </div>
  );
}

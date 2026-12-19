import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { DATE_LOCALE, formatInstantDate } from "@/platform/time/format";
import { isUuid } from "@/platform/ids";
import { getReview } from "@/modules/specs/service";
import { orNotFound } from "@/modules/specs/server/page-data";
import { ReviewWorkspace } from "@/modules/specs/components/review-workspace";
import { ReviewStatusBadge } from "@/modules/specs/components/badges";
import { versionWord } from "@/modules/specs/components/words";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Review" };
export const dynamic = "force-dynamic";

export default async function ReviewPage({ params }: { params: Promise<{ assignmentId: string }> }) {
  const { assignmentId } = await params;
  if (!isUuid(assignmentId)) notFound();
  const actor = await requirePagePermission("specs.read");
  const companyName = (await loadCompanySettings()).name;
  const r = await orNotFound(getReview(actor, assignmentId));
  const a = r.assignment;
  const due = `${formatInstantDate(a.dueAt, actor.timezone, "weekday")}, ${new Intl.DateTimeFormat(DATE_LOCALE, { hour: "numeric", minute: "2-digit", timeZone: actor.timezone }).format(new Date(a.dueAt))}`;
  const open = a.status === "assigned" || a.status === "in_progress";
  const v = versionWord(r.version.label);
  const standfirst = open
    ? `${r.isReviewer ? `${a.assignedByName} asked you to review` : `${a.assignedByName} asked ${a.reviewerName} to review`} ${v} for ${r.document.projectName}. It is due ${due}${a.overdue ? ", and it is late" : ""}.`
    : a.status === "submitted"
      ? `${a.reviewerName} reviewed ${v} for ${r.document.projectName} and ${a.verdict === "approved" ? "found that it fits and can be built" : "asked for changes"}.`
      : `${a.assignedByName} cancelled this review of ${v} for ${r.document.projectName}.`;
  return (
    <div>
      <PageHeader
        variant="read"
        breadcrumbs={[{ label: "Reviews", href: "/reviews" }, { label: `${r.document.title} · ${versionWord(r.version.label)}` }]}
        title={r.document.title}
        standfirst={standfirst}
        meta={
          <>
            <ReviewStatusBadge status={a.status} verdict={a.verdict} overdue={a.overdue} />
            {a.instructions && (
              <span className="basis-full text-ui text-ink">
                <span className="font-semibold">What to look at: </span>
                <span className="text-ink-2">{a.instructions}</span>
              </span>
            )}
          </>
        }
        tools={
          <Button variant="outline" asChild>
            <Link href={`/projects/${r.document.projectId}/specs/${r.document.id}?v=${r.version.id}`}>Open in the reader</Link>
          </Button>
        }
      />
      {a.status === "submitted" && a.summary && (
        <p className="mb-6 max-w-[72ch] rounded-[12px] bg-raised px-4 py-3 text-body text-ink">
          <span className="font-semibold">Overall answer: </span>
          {a.summary}
        </p>
      )}
      <ReviewWorkspace
        assignment={a}
        blocks={r.blocks}
        sections={r.sections}
        isReviewer={r.isReviewer}
        canSeePricing={actor.permissions.has("pricing.view")}
        kicker={{ left: `${companyName} · ${r.document.projectName}`, right: `${versionWord(r.version.label, true)}${r.version.state === "baselined" ? " · agreed" : ""}` }}
      />
    </div>
  );
}

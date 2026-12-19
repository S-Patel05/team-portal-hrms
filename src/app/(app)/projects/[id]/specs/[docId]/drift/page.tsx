import { EmptyState } from "@/components/shell/empty-state";
import { Section } from "@/components/shell/section";
import { requirePagePermission } from "@/platform/authz";
import { listDrift } from "@/modules/specs/service";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { DriftTimeline } from "@/modules/specs/components/drift-timeline";

export const metadata = { title: "History" };

export default async function DriftPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  await loadDocContext(actor, id, docId);
  const events = await listDrift(actor, docId);
  const base = `/projects/${id}/specs/${docId}`;
  if (events.length === 0) return <EmptyState piece="lower" hue="teal" title="No history yet" description="Every saved version, agreement, review and change request is recorded here for good." />;
  const baselines = events.filter((e) => e.kind === "baseline_created").length;
  const crs = events.filter((e) => e.kind === "cr_raised").length;

  return (
    <div className="max-w-3xl space-y-5">
      <p className="kw-settle max-w-[72ch] text-body text-pretty text-ink" style={{ "--i": 1 } as React.CSSProperties}>
        How this specification changed over time: {events.length} entries, {baselines === 1 ? "1 agreement" : `${baselines} agreements`} and{" "}
        {crs === 1 ? "1 change request" : `${crs} change requests`}. Entries are never edited or deleted.
      </p>
      <Section index={2} contentClassName="pt-0">
        <DriftTimeline events={events} timeZone={actor.timezone} base={base} />
      </Section>
    </div>
  );
}

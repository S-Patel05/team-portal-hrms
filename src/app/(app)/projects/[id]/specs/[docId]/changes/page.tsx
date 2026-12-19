import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/shell/empty-state";
import { DateTimeText } from "@/components/shell/date-time-text";
import { Section } from "@/components/shell/section";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { listChangeRequests } from "@/modules/specs/service";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { CrStatusBadge } from "@/modules/specs/components/badges";
import { ChangeRequestDialog } from "@/modules/specs/components/cr-form";

export const metadata = { title: "Change requests" };

const SCOPE_SENTENCE = { none: "Scope stays the same.", minor: "A small change to scope.", moderate: "A medium change to scope.", major: "A large change to scope." } as const;

/**
 * Change requests as plain sentences (SURFACE-GUIDE §13): who asked, when, what it does to scope and
 * timeline, and its state. "Raise a change" lives once, in the document header; the empty state offers it.
 */
export default async function ChangesPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const crs = await listChangeRequests(actor, docId);
  const base = `/projects/${id}/specs/${docId}`;
  const baselined = Boolean(spec.document.currentBaseline);
  const canRaise = baselined && spec.capabilities.canRequestChange && spec.document.status === "active";
  const open = crs.filter((c) => c.status === "proposed" || c.status === "in_progress" || c.status === "submitted").length;

  if (crs.length === 0) {
    return (
      <EmptyState
        piece="lower"
        hue="teal"
        title={baselined ? "No change requests yet" : "Change requests start once a version is agreed"}
        description={
          baselined
            ? "To change the agreed version, raise a change here. Say what changes, why, who asked, and what it does to scope and timeline."
            : "Until a manager marks a version as agreed, edit the draft directly."
        }
        action={
          canRaise ? (
            <ChangeRequestDialog
              documentId={docId}
              projectId={id}
              canViewPricing={spec.capabilities.canViewPricing}
              actorName={actor.name}
              trigger={<Button variant="tonal">Raise a change</Button>}
            />
          ) : null
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="kw-settle max-w-[72ch] text-body text-pretty text-ink" style={{ "--i": 1 } as React.CSSProperties}>
        {open === 0 ? "No change request is open." : open === 1 ? "1 change request is open." : `${open} change requests are open.`} When one is approved, the
        edited draft becomes the next agreed version.
      </p>
      <Section index={2} contentClassName="p-0">
        <ol aria-label="Change requests, newest first" className="divide-y divide-line">
          {crs.map((cr) => {
            const days = cr.timelineImpactDays;
            return (
              <li key={cr.id}>
                <Link
                  href={`${base}/changes/${cr.id}`}
                  className="group grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 rounded-[inherit] px-4 py-4 transition-colors duration-(--dur-hover) fine:hover:bg-raised sm:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5"
                >
                  <UserAvatar name={cr.requestedByName} size="sm" className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-row text-ink">{cr.title}</span>
                      <span className="tabular text-meta text-ink-2">{cr.key}</span>
                    </span>
                    <span className="mt-0.5 block text-body text-pretty text-ink-2">
                      {cr.requestedBySource === "client" ? "Client request. " : "Team request. "}
                      {cr.requestedByName} asked for this on{" "}
                      <DateTimeText value={cr.createdAt} timeZone={actor.timezone} format="date" />. {SCOPE_SENTENCE[cr.scopeImpact]}{" "}
                      {days === 0 ? "No change to the timeline." : `${days > 0 ? "Adds" : "Saves"} ${Math.abs(days)} working day${Math.abs(days) === 1 ? "" : "s"}.`}
                      {cr.resultBaselineLabel ? " It is now part of the agreed version." : ""}
                    </span>
                  </span>
                  <span className="col-start-2 flex items-center gap-2 sm:col-start-auto sm:self-center">
                    <CrStatusBadge status={cr.status} />
                    <ChevronRight className="hidden size-4 text-ink-3 transition-transform duration-(--dur-hover) fine:group-hover:translate-x-0.5 sm:block" aria-hidden />
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </Section>
    </div>
  );
}

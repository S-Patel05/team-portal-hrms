import Link from "next/link";
import { EmptyState } from "@/components/shell/empty-state";
import { DateTimeText } from "@/components/shell/date-time-text";
import { Columns2 } from "lucide-react";
import { UserAvatar } from "@/components/shell/user-avatar";
import { Section } from "@/components/shell/section";
import { Button } from "@/components/ui/button";
import { requirePagePermission } from "@/platform/authz";
import { loadDocContext, loadVersions } from "@/modules/specs/server/page-data";
import { VersionStateBadge } from "@/modules/specs/components/badges";
import { VersionRowActions } from "@/modules/specs/components/version-actions";
import { versionWord } from "@/modules/specs/components/words";

export const metadata = { title: "Versions" };

export default async function VersionsPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const versions = await loadVersions(actor, docId);
  const base = `/projects/${id}/specs/${docId}`;
  const baselines = versions.filter((v) => v.baselineNo !== null).sort((a, b) => (b.baselineNo ?? 0) - (a.baselineNo ?? 0));
  const canReopen = spec.capabilities.canEdit && spec.draft.editable;
  const all = versions.map((v) => ({ id: v.id, label: v.label }));

  if (versions.length === 0) {
    return (
      <EmptyState
        piece="lower"
        hue="teal"
        title="No saved versions yet"
        description="The draft saves itself as you edit. Save a version when it is worth keeping. A saved version never changes, and you can compare any two."
        action={
          <Button variant="outline" asChild>
            <Link href={base}>Back to the document</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      <p className="kw-settle max-w-[72ch] text-body text-pretty text-ink" style={{ "--i": 1 } as React.CSSProperties}>
        {versions.length === 1 ? "1 saved version" : `${versions.length} saved versions`}, {baselines.length === 0 ? "none agreed yet" : baselines.length === 1 ? "1 agreed with the client" : `${baselines.length} agreed with the client over time`}. A saved version
        never changes{canReopen ? ", and any of them can be the starting point for the draft" : ""}.
      </p>

      <Section index={2} contentClassName="p-0">
        <ol aria-label="Saved versions, newest first" className="divide-y divide-line">
          {versions.map((v, i) => {
            const prev = versions[i + 1];
            const agreed = v.baselineNo !== null;
            return (
              <li key={v.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-3 px-4 py-4 md:grid-cols-[auto_minmax(0,1fr)_auto] md:px-5">
                <UserAvatar name={v.createdByName} size="sm" className="mt-0.5" />
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-row text-ink">{versionWord(v.label, true)}</span>
                    <VersionStateBadge state={v.state} baselineNo={v.baselineNo} />
                  </p>
                  <p className="mt-0.5 text-body text-pretty text-ink-2">
                    {v.note ? <span className="text-ink">{v.note}. </span> : null}
                    Saved by {v.createdByName}, <DateTimeText value={v.createdAt} timeZone={actor.timezone} format="datetime" />.
                    {v.changeRequestKey ? ` Made under change request ${v.changeRequestKey}.` : ""}
                    {agreed && v.baselinedAt ? (
                      <>
                        {" "}
                        Agreed by {v.baselinedByName ?? "a manager"} on <DateTimeText value={v.baselinedAt} timeZone={actor.timezone} format="date" />.
                      </>
                    ) : null}
                  </p>
                </div>
                <span className="col-start-2 flex flex-wrap items-center gap-1 md:col-start-auto md:justify-end md:self-center">
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`${base}?v=${v.id}`}>Read</Link>
                  </Button>
                  {prev && (
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`${base}/compare?a=${prev.id}&b=${v.id}`}>
                        <Columns2 data-icon="inline-start" /> Compare with {versionWord(prev.label)}
                      </Link>
                    </Button>
                  )}
                  <VersionRowActions
                    documentId={docId}
                    projectId={id}
                    version={{ id: v.id, label: v.label }}
                    allVersions={all}
                    docTitle={spec.document.title}
                    canReopen={canReopen}
                    canDuplicate={spec.capabilities.canEdit || spec.capabilities.canManageMembers}
                  />
                </span>
              </li>
            );
          })}
        </ol>
      </Section>
    </div>
  );
}

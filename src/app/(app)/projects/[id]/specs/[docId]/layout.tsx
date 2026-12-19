import type { ReactNode } from "react";
import { DateTimeText } from "@/components/shell/date-time-text";
import { FileBadge, FileText } from "lucide-react";
import { AreaTile } from "@/components/shell/area-tile";
import { HelpPopover } from "@/components/shell/help-popover";
import { StatusBadge } from "@/components/shell/status-badge";
import { UserAvatar } from "@/components/shell/user-avatar";
import { requirePagePermission } from "@/platform/authz";
import { listMembers, listPeople } from "@/modules/specs/service";
import { loadDocContext, loadVersions } from "@/modules/specs/server/page-data";
import { DocActions, DocTabs } from "@/modules/specs/components/doc-header";
import type { DraftState, SpecDocumentSummary } from "@/modules/specs/model/dto";
import { SPEC_TERMS, versionOptionLabel, versionWord } from "@/modules/specs/components/words";

export const dynamic = "force-dynamic";

/**
 * One plain sentence that says what is true now (DIRECTION-V3 §10): "Version 3 is the agreed version. The draft is
 * open for changes under CR-002." Reviews and questions are counted once, on their tabs (R2).
 */
function standfirstOf(doc: SpecDocumentSummary, draft: DraftState): string {
  const parts: string[] = [];
  if (doc.status === "archived") parts.push("This specification is archived. You can read it and restore it.");
  parts.push(doc.currentBaseline ? `${versionWord(`v${doc.currentBaseline.versionNo}`, true)} is the agreed version.` : "No version is agreed with the client yet.");
  if (draft.changeRequest) {
    parts.push(
      draft.changeRequest.status === "submitted"
        ? `Change request ${draft.changeRequest.key} is waiting for approval.`
        : `The draft is open for changes under ${draft.changeRequest.key}.`,
    );
  } else if (doc.currentBaseline && !draft.editable) {
    parts.push("The draft is locked. Raise a change to edit it.");
  } else if (draft.hasUnsavedChanges) {
    parts.push(draft.baseVersionLabel ? `The draft has changes since ${versionWord(draft.baseVersionLabel)}.` : "The draft has changes that are not saved as a version yet.");
  } else if (doc.latestVersionNo > 0) {
    parts.push(`The draft matches ${versionWord(`v${doc.latestVersionNo}`)}.`);
  }
  return parts.join(" ");
}

export default async function SpecDocumentLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const spec = await loadDocContext(actor, id, docId);
  const needPeople = spec.capabilities.canAssignReview || spec.capabilities.canManageMembers;
  const [versions, people, members] = await Promise.all([
    loadVersions(actor, docId),
    needPeople ? listPeople(actor) : Promise.resolve([]),
    spec.capabilities.canManageMembers ? listMembers(actor, docId) : Promise.resolve([]),
  ]);
  const { document: doc, draft, capabilities: caps } = spec;
  const base = `/projects/${doc.projectId}/specs/${doc.id}`;
  const refOptions = [
    { ref: "draft", label: draft.hasUnsavedChanges ? "The draft (saves a new version)" : "The draft" },
    ...versions.filter((v) => v.state !== "superseded").map((v) => ({ ref: v.id, label: versionOptionLabel(v) })),
  ];
  const openQuestions = spec.blocks.filter((b) => b.type === "open_question" && b.status === "open").length;

  return (
    <div>
      {/* Inside the project frame (breadcrumb, project masthead, project tabs): the document's own
          head is a Head title, one sentence that says what is true now, and the state marks. */}
      <header
        className="kw-card kw-settle mb-5 flex flex-col gap-4 p-4 md:flex-row md:items-start md:justify-between md:p-5"
        style={{ "--i": 1 } as React.CSSProperties}
      >
        <div className="flex min-w-0 max-w-[72ch] gap-3.5">
          <AreaTile icon={doc.kind === "proposal" ? FileBadge : FileText} hue={doc.kind === "proposal" ? "gold" : "teal"} className="hidden sm:inline-grid" />
          <div className="min-w-0">
            <h2 className="kw-head text-balance text-ink">{doc.title}</h2>
            <p className="mt-1.5 text-body text-pretty text-ink">{standfirstOf(doc, draft)}</p>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-meta text-ink-2">
              {doc.currentBaseline ? (
                <span className="inline-flex items-center gap-1">
                  <StatusBadge tone="ok" size="sm">
                    Agreed · {versionWord(`v${doc.currentBaseline.versionNo}`)}
                  </StatusBadge>
                  <HelpPopover term="Agreed version">{SPEC_TERMS.agreed}</HelpPopover>
                </span>
              ) : (
                <StatusBadge tone="neutral" size="sm">
                  Not agreed yet
                </StatusBadge>
              )}
              {draft.changeRequest?.status === "submitted" ? (
                <StatusBadge tone="wait" size="sm">
                  Waiting for approval
                </StatusBadge>
              ) : !draft.changeRequest && doc.currentBaseline && !draft.editable ? (
                <StatusBadge tone="neutral" size="sm">
                  Draft locked
                </StatusBadge>
              ) : null}
              {doc.status === "archived" && (
                <StatusBadge tone="neutral" size="sm">
                  Archived
                </StatusBadge>
              )}
              {draft.updatedByName && (
                <span className="inline-flex items-center gap-1.5">
                  <UserAvatar name={draft.updatedByName} size="xs" />
                  <span>
                    Edited by <span className="font-semibold text-ink">{draft.updatedByName}</span> · <DateTimeText value={draft.updatedAt} timeZone={actor.timezone} format="relative" />
                  </span>
                </span>
              )}
              <span className="tabular" title="Document code">
                {doc.docCode}
              </span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <DocActions doc={doc} caps={caps} draft={draft} refOptions={refOptions} people={people} members={members} ownerId={doc.ownerId} self={{ id: actor.employeeId, name: actor.name }} />
        </div>
      </header>
      <DocTabs base={base} counts={{ questions: openQuestions, reviews: doc.openReviews, changes: doc.activeCr ? 1 : 0 }} />
      {children}
    </div>
  );
}

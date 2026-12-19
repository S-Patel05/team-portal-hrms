import { requirePagePermission } from "@/platform/authz";
import { loadDocContext } from "@/modules/specs/server/page-data";
import { SpecEditor } from "@/modules/specs/editor/spec-editor";
import { loadCompanySettings } from "@/modules/settings/service";

export const metadata = { title: "Edit specification" };

export default async function SpecEditPage({ params }: { params: Promise<{ id: string; docId: string }> }) {
  const { id, docId } = await params;
  const actor = await requirePagePermission("specs.read");
  const companyName = (await loadCompanySettings()).name;
  const spec = await loadDocContext(actor, id, docId);
  const base = `/projects/${id}/specs/${docId}`;
  const lockedReason = !spec.capabilities.canEdit ? "You can read and comment on this specification, but not edit it. Ask the document owner to add you as an editor." : spec.draft.lockReason;
  return (
    <SpecEditor
      // remount when the draft is replaced elsewhere (reopen, CR start/approval)
      key={`${spec.draft.baseVersionId ?? "blank"}-${spec.draft.changeRequest?.id ?? "none"}`}
      documentId={docId}
      initialBlocks={spec.blocks}
      initialRev={spec.draft.rev}
      canViewPricing={spec.capabilities.canViewPricing}
      readHref={base}
      lockedReason={spec.draft.editable ? (spec.capabilities.canEdit ? null : lockedReason) : lockedReason}
      kicker={{
        left: `${companyName} · for ${spec.document.clientName ?? spec.document.projectName}`,
        right: `Working draft${spec.draft.changeRequest ? ` · ${spec.draft.changeRequest.key}` : ""}`,
      }}
    />
  );
}

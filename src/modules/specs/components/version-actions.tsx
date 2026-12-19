"use client";

import { versionWord } from "./words";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Button } from "@/components/ui/button";
import { reopenVersionAction } from "../actions";
import { DuplicateDialog } from "./dialogs";
import { useAction } from "./use-action";

export function VersionRowActions({
  documentId,
  projectId,
  version,
  allVersions,
  docTitle,
  canReopen,
  canDuplicate,
}: {
  documentId: string;
  projectId: string;
  version: { id: string; label: string };
  allVersions: { id: string; label: string }[];
  docTitle: string;
  canReopen: boolean;
  canDuplicate: boolean;
}) {
  const { run } = useAction();
  return (
    <>
      {canReopen && (
        <ConfirmDialog
          trigger={
            <Button variant="quiet" size="sm">
              Start the draft from here
            </Button>
          }
          title={`Start the draft again from ${versionWord(version.label)}?`}
          description="If the draft has edits that are not in any saved version, they are saved as a new version first, so nothing is lost."
          confirmLabel={`Use ${versionWord(version.label)}`}
          onConfirm={async () => {
            const r = await run(reopenVersionAction, { documentId, versionId: version.id }, { success: `Draft now starts from ${versionWord(version.label)}` });
            return r.ok;
          }}
        />
      )}
      {canDuplicate && (
        <DuplicateDialog
          documentId={documentId}
          projectId={projectId}
          versions={[version, ...allVersions.filter((v) => v.id !== version.id)]}
          defaultTitle={`${docTitle} (from ${version.label})`}
          trigger={
            <Button variant="quiet" size="sm">
              New document
            </Button>
          }
        />
      )}
    </>
  );
}

"use client";

import Link from "next/link";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useAction } from "@/modules/specs/components/use-action";
import { requestExportAction } from "@/modules/exports/actions";
import { prepareBlueprintExportAction } from "../actions";

/**
 * ENG-10: export or share the Blueprint version on screen. Each version is an issued, hash-stamped
 * version of the project's Blueprint document, so the PDF (one US Letter page) and Word copies come
 * from the same exports pipeline as specifications and proposals; share links are made on the
 * Exports tab, pinned to an issued version. No orange here: the sheet is the object.
 */
export function BlueprintExport({
  projectId,
  documentId,
  documentNumber,
  issuedLabel,
  specVersionId,
  canExport,
  canShare,
  canPrepare,
}: {
  projectId: string;
  documentId: string | null;
  documentNumber: string | null;
  issuedLabel: string | null;
  specVersionId: string | null;
  canExport: boolean;
  canShare: boolean;
  /** Latest version that predates Blueprint documents, and the viewer can issue it. */
  canPrepare: boolean;
}) {
  const { run, pending } = useAction();
  const exportsHref = `/projects/${projectId}/exports`;

  if (!specVersionId || !documentId) {
    return (
      <div className="space-y-3">
        <p className="text-body text-ink-muted">This version was saved before Blueprints could be exported.</p>
        {canPrepare ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run(prepareBlueprintExportAction, { projectId }, { success: "Ready to export and share." })}>
            {pending && <Spinner data-icon="inline-start" />}
            Make it exportable
          </Button>
        ) : (
          <p className="text-cell text-ink-muted">Open the latest version to export it.</p>
        )}
      </div>
    );
  }

  const exportAs = (format: "pdf" | "docx") =>
    run(
      requestExportAction,
      { documentId: documentId ?? "", versionRef: specVersionId, format, audience: "client" as const },
      { success: (d) => (d.reused ? "Already rendered: download it from the Exports tab." : `${format === "pdf" ? "PDF" : "Word"} export queued. It appears on the Exports tab when ready.`) },
    );

  return (
    <div className="space-y-3">
      <p className="tabular text-body text-ink">
        {documentNumber}
        {issuedLabel ? <span className="text-ink-muted"> · {issuedLabel}</span> : null}
      </p>
      {canExport ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={pending} onClick={() => exportAs("pdf")}>
            {pending ? <Spinner data-icon="inline-start" /> : <FileDown data-icon="inline-start" />}
            PDF, one page
          </Button>
          <Button size="sm" variant="outline" disabled={pending} onClick={() => exportAs("docx")}>
            <FileDown data-icon="inline-start" />
            Word
          </Button>
        </div>
      ) : (
        <p className="text-cell text-ink-muted">Exporting needs the export permission.</p>
      )}
      {(canExport || canShare) && (
        <Button size="sm" variant="quiet" asChild className="-ml-1.5">
          <Link href={exportsHref}>{canShare ? "Share with the client →" : "Open exports →"}</Link>
        </Button>
      )}
      <p className="text-cell text-ink-muted">Client copies print the fixed note: not a technical specification, prototype, or fixed quote.</p>
    </div>
  );
}

"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DateTimeText } from "@/components/shell/date-time-text";
import { prepareClientDocumentAction } from "../actions";
import type { ClientDocumentDTO } from "../dto";
import { useAction } from "./use-action";

/**
 * The proposal's client document (a money-free spec document of kind "proposal"). It is
 * issued from the agreed content when the proposal is marked ready, and re-issued on demand;
 * clients receive it from the Exports tab as a PDF, a Word file or a share link.
 */
export function ClientDocumentPanel({
  projectId,
  proposalId,
  document,
  canPrepare,
  canExport,
  timeZone,
  now,
  docKind = "proposal",
  includePricing = true,
}: {
  projectId: string;
  proposalId: string;
  document: ClientDocumentDTO | null;
  canPrepare: boolean;
  canExport: boolean;
  timeZone: string;
  /** Server render time (ISO): relative times must not be recomputed at hydration. */
  now: string;
  docKind?: "brief" | "proposal";
  includePricing?: boolean;
}) {
  const { run, pending } = useAction();
  const issue = () =>
    run(prepareClientDocumentAction, { proposalId }, { success: (d) => (d.changed ? `Issued ${d.documentNumber} ${d.label}` : `${d.documentNumber} ${d.label} is already up to date`) });

  return (
    <div className="space-y-3 text-cell">
      {document ? (
        <dl className="space-y-1.5 text-ink">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-ink-muted">Document</dt>
            <dd className="tabular font-medium">{document.documentNumber}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-ink-muted">Issue</dt>
            <dd className="tabular">
              {document.versionLabel} · Baseline {document.baselineNo}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-ink-muted">Issued</dt>
            <dd>
              <DateTimeText value={document.issuedAt} timeZone={timeZone} format="relative" now={new Date(now)} />
            </dd>
          </div>
        </dl>
      ) : (
        <p className="text-ink-muted">
          Issued automatically when you mark the {docKind === "brief" ? "brief" : "proposal"} ready. The document itself carries no prices;{" "}
          {includePricing ? "commercial terms are added only to priced copies." : "this one is set to leave pricing out of every client copy."}
        </p>
      )}
      {document && !document.current && <p className="text-cell text-ink-muted">The document was reopened after this issue. Marking it ready again issues the updated document.</p>}
      <div className="flex flex-wrap gap-2">
        {canPrepare && (
          <Button size="sm" variant="outline" disabled={pending} onClick={issue}>
            {document ? "Re-issue" : "Issue client document"}
          </Button>
        )}
        {document && canExport && (
          <Button size="sm" variant={canPrepare ? "quiet" : "outline"} asChild>
            <Link href={`/projects/${projectId}/exports`}>Export or share</Link>
          </Button>
        )}
        {document && (
          <Button size="sm" variant="quiet" asChild>
            <Link href={`/projects/${projectId}/specs/${document.documentId}?v=${document.versionId}`}>Open</Link>
          </Button>
        )}
      </div>
    </div>
  );
}

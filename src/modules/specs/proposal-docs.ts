import "server-only";

/**
 * Issued PROPOSAL documents (PROPOSALS ↔ SPECS seam; PROP-02 → DOC-02/04). Additive file
 * added by the wave-2 integration; nothing else in SPECS changes behaviour.
 *
 * A proposal reaches clients as a spec document of kind "proposal" so the exports, share
 * and audit machinery work unchanged. Its body is written ONLY by the proposals module from
 * money-free records (`src/modules/proposals/document.ts`); nobody edits it in the spec
 * editor (once issued, the draft is locked like any baselined document).
 *
 * Each issue snapshots the body as an immutable version and makes it the current baseline
 * ("Baseline n" = issue n), superseding the previous issue. The SRS completeness gates are
 * NOT applied: they judge requirement documents (stories, NFRs, glossary, out of scope) and
 * a proposal has none of those blocks. Everything else matches `baselineVersionTx`: content
 * hash integrity, version immutability (DB trigger), append-only baselines, drift log, audit.
 *
 * Refuses: SRS documents (kind must be "proposal"), requirement-like blocks and pricing
 * placeholders (prices never sit in blocks). Prose is screened upstream by the proposal's
 * digit-aware price scanner (a blocking readiness check), and every export and share link of
 * the document runs the PROP-04 canary over its output; the specs free-text scanner (which
 * also flags wording such as "food cost is") stays a share-time warning, as for any document.
 */
import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { specDocumentMembers, specDocuments } from "./schema";
import { isRequirementLike, type Block } from "./model/blocks";
import type { GateReport } from "./model/gates";
import { drift, type DocRow } from "./server/core";
import { issueBodyTx, type IssuedBody } from "./server/issue";

export interface IssueProposalDocumentInput {
  /** Existing proposal document to issue again, or null to create it. */
  documentId: string | null;
  projectId: string;
  projectName: string;
  clientName: string | null;
  title: string;
  /** 2–10 uppercase letters/digits; the document number is DOC-PRP-{docCode}. */
  docCode: string;
  summary?: string;
  blocks: Block[];
  note: string;
}

export type IssuedProposalDocument = IssuedBody;

/** Stored on proposal issues: completeness gates do not apply to proposal documents. */
const PROPOSAL_ISSUE_REPORT: GateReport = { passed: true, gates: [], failing: 0 };

export async function issueProposalDocument(actor: Actor, input: IssueProposalDocumentInput): Promise<IssuedProposalDocument> {
  assertWritable(actor);
  authorize(actor, "proposals.manage", undefined, "Only a manager can issue a proposal document.");
  if (input.blocks.some((b) => b.type === "pricing_ref" || isRequirementLike(b))) {
    throw new DomainError("A proposal document carries no requirement blocks or pricing placeholders.");
  }
  const docCode = input.docCode.trim().toUpperCase().slice(0, 10);
  if (!/^[A-Z0-9]{2,10}$/.test(docCode)) throw new DomainError("The proposal reference cannot be used as a document code.");

  return db.transaction(async (tx) => {
    let doc: DocRow;
    if (input.documentId) {
      const [d] = await tx.select().from(specDocuments).where(eq(specDocuments.id, input.documentId)).for("update");
      if (!d || d.kind !== "proposal" || d.projectId !== input.projectId) throw new NotFoundError("Proposal document not found.");
      if (d.status !== "active") throw new DomainError("This proposal document is archived.");
      doc = d;
      const title = input.title.trim().slice(0, 300);
      const clientName = input.clientName?.trim() || null;
      if (d.title !== title || d.clientName !== clientName || d.projectName !== input.projectName.trim()) {
        await tx.update(specDocuments).set({ title, clientName, projectName: input.projectName.trim() }).where(eq(specDocuments.id, d.id));
        doc = { ...d, title, clientName, projectName: input.projectName.trim() };
      }
    } else {
      const [d] = await tx
        .insert(specDocuments)
        .values({
          projectId: input.projectId,
          projectName: input.projectName.trim(),
          clientName: input.clientName?.trim() || null,
          docCode,
          kind: "proposal",
          title: input.title.trim().slice(0, 300),
          summary: (input.summary ?? "").trim().slice(0, 1000),
          createdBy: actor.employeeId,
        })
        .returning();
      doc = d;
      await tx.insert(specDocumentMembers).values({ documentId: d.id, employeeId: actor.employeeId, role: "editor", addedBy: actor.employeeId });
      await drift(tx, { actor, documentId: d.id, kind: "document_created", summary: `Created “${d.title}” from proposal records` });
      await audit(actor, "specs.document.create", { type: "spec_document", id: d.id }, { projectId: input.projectId, kind: "proposal" }, { tx });
    }

    const issued = await issueBodyTx(tx, actor, doc, { blocks: input.blocks, note: input.note, gateReport: PROPOSAL_ISSUE_REPORT, what: "proposal" });
    if (!issued.changed) return issued;
    await audit(actor, "specs.proposal_document.issue", { type: "spec_document", id: doc.id }, { versionId: issued.versionId, baselineNo: issued.baselineNo }, { tx });
    return issued;
  });
}

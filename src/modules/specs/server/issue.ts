import "server-only";

/**
 * Issue a body written by another module as the document's current baseline, in the caller's
 * transaction. Shared by issued PROPOSAL documents (`proposal-docs.ts`) and BUILD BLUEPRINT
 * documents (`blueprint-docs.ts`): both reach clients as spec documents so exports, share links
 * and audit work unchanged, and neither is edited in the spec editor.
 *
 * Same integrity as `baselineVersionTx`: content hash recorded on the version, versions immutable
 * (DB trigger), append-only baselines, drift log. Each issue snapshots the body as a new version
 * ("Baseline n" = issue n) and supersedes the previous issue. When the body equals the current
 * baseline nothing is written (`changed: false`).
 */
import { eq } from "drizzle-orm";
import type { DbOrTx } from "@/platform/db/client";
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { specBaselines, specDocuments, specDrafts, specVersions } from "../schema";
import type { Block } from "../model/blocks";
import type { GateReport } from "../model/gates";
import { drift, getDraft, prepareBody, snapshotDraft, type DocRow } from "./core";

export interface IssuedBody {
  documentId: string;
  versionId: string;
  versionLabel: string;
  baselineId: string;
  baselineNo: number;
  contentHash: string;
  /** False when nothing changed since the current issue (no new version written). */
  changed: boolean;
}

export async function issueBodyTx(
  tx: DbOrTx,
  actor: Actor,
  doc: DocRow,
  input: { blocks: Block[]; note: string; gateReport: GateReport; what: string },
): Promise<IssuedBody> {
  const { body, hash } = await prepareBody(tx, actor, doc, { blocks: input.blocks });

  if (doc.currentBaselineId) {
    const [cur] = await tx
      .select({ b: specBaselines, v: specVersions })
      .from(specBaselines)
      .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
      .where(eq(specBaselines.id, doc.currentBaselineId));
    if (cur && cur.b.contentHash === hash) {
      return { documentId: doc.id, versionId: cur.v.id, versionLabel: cur.v.label, baselineId: cur.b.id, baselineNo: cur.b.number, contentHash: hash, changed: false };
    }
  }

  const [existingDraft] = await tx.select({ documentId: specDrafts.documentId }).from(specDrafts).where(eq(specDrafts.documentId, doc.id));
  if (existingDraft) {
    const draft = await getDraft(doc.id, tx);
    await tx.update(specDrafts).set({ body, contentHash: hash, rev: draft.rev + 1, changeRequestId: null, updatedBy: actor.employeeId }).where(eq(specDrafts.documentId, doc.id));
  } else {
    await tx.insert(specDrafts).values({ documentId: doc.id, body, contentHash: hash, updatedBy: actor.employeeId });
  }
  const version = await snapshotDraft(tx, actor, doc.id, { note: input.note.trim().slice(0, 300), changeRequestId: null, allowUnchanged: true });
  if (version.contentHash !== hash) throw new DomainError(`The ${input.what} changed while it was being issued. Try again.`);

  const now = new Date();
  let number = 1;
  if (doc.currentBaselineId) {
    const [current] = await tx.select().from(specBaselines).where(eq(specBaselines.id, doc.currentBaselineId));
    if (current) {
      number = current.number + 1;
      await tx.update(specVersions).set({ state: "superseded", supersededAt: now }).where(eq(specVersions.id, current.versionId));
    }
  }
  await tx.update(specVersions).set({ state: "baselined", baselineNo: number, baselinedAt: now, baselinedBy: actor.employeeId }).where(eq(specVersions.id, version.id));
  const [baseline] = await tx
    .insert(specBaselines)
    .values({
      documentId: doc.id,
      versionId: version.id,
      number,
      label: `Baseline ${number}`,
      contentHash: version.contentHash,
      changeRequestId: null,
      approvedBy: actor.employeeId,
      approvedAt: now,
      gateReport: input.gateReport,
    })
    .returning();
  await tx.update(specDocuments).set({ currentBaselineId: baseline.id, updatedAt: now }).where(eq(specDocuments.id, doc.id));
  await tx.update(specDrafts).set({ baseVersionId: version.id }).where(eq(specDrafts.documentId, doc.id));
  await drift(tx, {
    actor,
    documentId: doc.id,
    kind: "baseline_created",
    versionId: version.id,
    baselineId: baseline.id,
    changeRequestId: null,
    summary: `${input.what[0].toUpperCase()}${input.what.slice(1)} issued as ${baseline.label} from ${version.label} (sha256 ${version.contentHash.slice(0, 12)})`,
  });
  return { documentId: doc.id, versionId: version.id, versionLabel: version.label, baselineId: baseline.id, baselineNo: number, contentHash: hash, changed: true };
}

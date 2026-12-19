import "server-only";

/**
 * Export source: loads a spec/proposal version THROUGH the specs service (so document
 * visibility and pricing redaction are enforced for the actor) and mints the audience view
 * the renderers consume. Renderers never see a DB handle or raw blocks.
 *
 *  internal      → pricing_ref removed (internal blocks kept)
 *  manager       → specs' `renderAudienceView` (requires pricing.view, else refused)
 *  client(_priced) → specs' `renderClientView` (internal blocks + pricing_ref removed)
 */
import { DOCUMENT_NUMBER_PREFIX } from "@/config/brand";
import { asAudienceView } from "@/platform/audience";
import type { Actor } from "@/platform/authz/actor";
import { can } from "@/platform/authz/policy";
import { DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import * as specs from "@/modules/specs/service";
import { getClient, getProject } from "@/modules/clients/service";
import {
  renderAudienceView,
  renderClientView,
  stripPricingRefs,
  type ClientSpecView,
  type InternalSpecView,
  type ManagerSpecView,
  type SpecDoc,
} from "@/modules/specs/model/export";
import { documentNumberFor, exportKindOf, type ExportAudience, type ExportDocMeta } from "./model";
import { calendarDateOf, documentTimeZone, formatDocumentDate } from "./dates";
import { proposalFactsOf } from "@/modules/proposals/document";
import { loadCompanySettings } from "@/modules/settings/service";

export type ExportView = ClientSpecView | InternalSpecView | ManagerSpecView;

export interface LoadedExportSource {
  meta: ExportDocMeta;
  view: ExportView;
}

/**
 * Who may request which audience (PROP-06). A priced client copy needs BOTH pricing.view (the
 * pricing store answers nobody else) and the grant-only pricing.share_external; the worker
 * re-checks with the requester's current grants, so a revoked grant fails the render.
 */
export function assertAudienceAllowed(actor: Actor, audience: ExportAudience): void {
  if (audience === "manager" && !can(actor, "pricing.view")) throw new ForbiddenError("Only people who can view pricing can export the manager copy.");
  if (audience === "client_priced" && !(can(actor, "pricing.view") && can(actor, "pricing.share_external"))) {
    throw new ForbiddenError("Including pricing in a client copy needs the share-pricing grant (and access to pricing).");
  }
}

/**
 * Load a document version for export. `versionRef` is a version id or "draft".
 * Client audiences require an immutable saved version (never the live draft).
 * `timeZone` is the document's declared zone (the pinned brand kit's): dates in the frame data are
 * calendar dates in that zone, never in the server's.
 */
export async function loadExportSource(actor: Actor, documentId: string, versionRef: string, audience: ExportAudience, opts: { timeZone?: string | null } = {}): Promise<LoadedExportSource> {
  assertAudienceAllowed(actor, audience);
  const timeZone = documentTimeZone(opts.timeZone);
  const fmtDate = (iso: string | null | undefined) => formatDocumentDate(iso, timeZone);
  const isDraft = versionRef === "draft";
  if (isDraft && (audience === "client" || audience === "client_priced")) {
    throw new DomainError("Client copies are made from a saved version, never the working draft.");
  }
  const loaded = await specs.loadSpec(actor, documentId, { versionId: isDraft ? null : versionRef });
  const doc = loaded.document;
  const versions = await specs.listVersions(actor, documentId);
  const reviews = await specs.listDocumentReviews(actor, documentId).catch(() => []);

  const { client } = await getProject(actor, doc.projectId);
  let clientSignatory: ExportDocMeta["clientSignatory"] = null;
  try {
    const c = await getClient(actor, client.id);
    const primary = c.contacts.find((x) => x.isPrimary) ?? c.contacts[0];
    if (primary) clientSignatory = { name: primary.name, title: primary.title ?? "" };
  } catch {
    clientSignatory = null;
  }
  const { project } = await getProject(actor, doc.projectId);
  const companyName = (await loadCompanySettings()).name;

  const version = loaded.viewing.kind === "version" ? loaded.viewing.version : null;
  if (!isDraft && !version) throw new NotFoundError("Version not found.");
  const state = version ? version.state : "draft";
  const contentHash = version ? version.contentHash : loaded.draft.contentHash;

  const specDoc: SpecDoc = {
    documentId: doc.id,
    title: doc.title,
    projectName: doc.projectName,
    versionLabel: version ? version.label : "Working draft",
    state,
    contentHash,
    blocks: loaded.blocks,
  };

  let view: ExportView;
  if (audience === "manager") {
    const v = renderAudienceView(specDoc, actor);
    if ((v as unknown as { audience: string }).audience !== "manager") throw new ForbiddenError("Only people who can view pricing can export the manager copy.");
    view = v;
  } else if (audience === "internal") {
    view = asAudienceView("internal", { ...specDoc, blocks: stripPricingRefs(specDoc.blocks) });
  } else {
    view = renderClientView(specDoc);
  }

  const reviewerRows = reviews
    .filter((r) => r.status === "submitted" && (!version || r.versionId === version.id || versions.some((v) => v.id === r.versionId)))
    .map((r) => ({
      name: r.reviewerName,
      role: "Reviewer",
      decision: `${r.verdict === "approved" ? "Approved" : r.verdict === "changes_requested" ? "Changes requested" : "Reviewed"} ${r.versionLabel}${r.submittedAt ? ` · ${fmtDate(r.submittedAt)}` : ""}`,
    }));

  const kind = exportKindOf(doc.kind);
  const facts = kind === "proposal" ? proposalFactsOf(view.blocks) : null;
  const meta: ExportDocMeta = {
    kind,
    documentId: doc.id,
    // A Brief's client document is numbered DOC-BRF-…, read from the version's own blocks (old versions keep theirs).
    documentNumber: facts?.docKind === "brief" ? `${DOCUMENT_NUMBER_PREFIX}-BRF-${doc.docCode}` : documentNumberFor(kind, doc.docCode),
    title: doc.title,
    projectId: doc.projectId,
    projectName: doc.projectName,
    projectCode: project.code,
    clientName: doc.clientName ?? client.name,
    clientSignatory,
    versionId: version?.id ?? null,
    versionLabel: version ? (version.baselineNo ? `${version.label} · Baseline ${version.baselineNo}` : version.label) : "Working draft",
    versionState: state,
    baselineNo: version?.baselineNo ?? null,
    baselinedAt: version?.baselinedAt ?? null,
    baselinedOn: version?.baselinedAt ? calendarDateOf(version.baselinedAt, timeZone) : null,
    timeZone,
    approvedByName: version?.baselinedByName ?? null,
    contentHash,
    // A Blueprint is credited to whoever wrote the version (work name, resolved at read time; BUILD-CONTRACT §9).
    preparedBy: { name: kind === "blueprint" && version ? version.createdByName : doc.createdByName, role: companyName },
    revisions: [...versions]
      .sort((a, b) => a.versionNo - b.versionNo)
      .filter((v) => !version || v.versionNo <= version.versionNo)
      .map((v) => ({
        version: v.label,
        date: fmtDate(v.baselinedAt ?? v.createdAt),
        state: v.baselineNo ? `Baseline ${v.baselineNo}${v.state === "superseded" ? " (superseded)" : ""}` : v.state === "saved" ? "Saved" : v.state,
        change: v.note || (v.baselineNo ? "Baselined" : "Saved version"),
        changeRequest: v.changeRequestKey ?? "None",
        author: v.baselinedByName ?? v.createdByName,
      })),
    reviewers: reviewerRows,
    proposal: facts,
  };

  return { meta, view };
}

/** The versions an actor can export (newest first), for the export dialog. */
export async function exportableVersions(actor: Actor, documentId: string) {
  const versions = await specs.listVersions(actor, documentId);
  return versions.map((v) => ({
    id: v.id,
    label: v.baselineNo ? `${v.label} · Baseline ${v.baselineNo}` : v.label,
    state: v.state,
    baselined: v.state === "baselined" || v.state === "superseded",
    current: v.state === "baselined",
    createdAt: v.createdAt,
    contentHash: v.contentHash,
  }));
}

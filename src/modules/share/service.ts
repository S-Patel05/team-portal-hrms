import "server-only";

/**
 * Module "share" service (Actor-first DAL). Owner: EXPORTS. DOC-04, PROP-06.
 *
 * Creating a link: share.manage + project/document access; the version must be an
 * immutable baseline; the CLIENT audience view is frozen into the link (no internal blocks,
 * no pricing_ref). `client_priced` requires pricing.view + pricing.share_external, exists only
 * for documents that carry commercial terms (a proposal's client document), and is audited as
 * `share.pricing_included`. A client link is refused if any pricing-store amount that could
 * concern the document appears in its frozen snapshot (PROP-04 canary). Prices typed into prose (free-text scanner) block the link until
 * the manager acknowledges the warning. The token is returned once; only its hash is stored.
 * The public side (view, email code, acknowledgement) lives in `public.ts`.
 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { addDays } from "date-fns";
import { db } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can } from "@/platform/authz";
import type { Actor } from "@/platform/authz/actor";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { env } from "@/platform/env";
import { jobQueue } from "@/platform/jobs";
import { employees } from "@/modules/org/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import * as specs from "@/modules/specs/service";
import { scanForPrices } from "@/modules/specs/model/export";
import { loadExportSource } from "@/modules/exports/source";
import { pinnedKitFor, requestExport } from "@/modules/exports/service";
import { pricingNeedlesFor, requireCommercialSection } from "@/modules/exports/commercial";
import { findNeedles } from "@/modules/exports/canary";
import { assertCanaryNotThrottled, pricingBlockedMessage, reportPricingBlock } from "@/modules/exports/canary-guard";
import { findLegalNames, legalNameNeedles } from "@/modules/org/legal-name";
import { withoutFrameSections, isBaselinedState } from "@/modules/exports/frame";
import { kitSnapshot } from "@/modules/brandkit/service";
import { kitSummaryOf } from "@/modules/exports/kit-summary";
import { assertDemoShareable } from "@/modules/demos/service";
import { shareAcknowledgements, shareLinks, shareViews, type ShareAudience, type ShareLinkRow } from "./schema";
import type { ShareSnapshot } from "./snapshot";
import { hashToken, newShareToken } from "./token";

/** Worker job that draws a share link's diagrams into the render cache (payload: the link id only). */
export const SHARE_DIAGRAMS_JOB = "share.diagrams";

export interface CreateShareLinkInput {
  documentId: string;
  versionId: string;
  audience: ShareAudience;
  expiresInDays: number;
  label?: string;
  recipientName?: string;
  recipientEmail?: string;
  requireEmailCode?: boolean;
  /** Offer the stored PDF of the same version/audience as a download on the share page. */
  includePdf?: boolean;
  demoId?: string | null;
  /** The manager saw the free-text price warnings and confirms the prose is not pricing. */
  acknowledgePriceWarnings?: boolean;
}

export class PriceWarningError extends DomainError {
  constructor(readonly hits: { blockId: string; excerpt: string }[]) {
    super(`The document text mentions what look like prices (${hits.length}). Check them, then confirm to share anyway.`, {
      priceWarnings: hits.map((h) => h.excerpt),
    });
  }
}

export function shareUrl(token: string): string {
  return new URL(`/share/${token}`, env().APP_URL).toString();
}

export async function createShareLink(actor: Actor, input: CreateShareLinkInput): Promise<{ id: string; token: string; url: string; pdfArtifactId: string | null }> {
  authorize(actor, "share.manage");
  assertWritable(actor);
  if (input.audience === "client_priced" && !(can(actor, "pricing.view") && can(actor, "pricing.share_external"))) {
    await audit(actor, "share.create", { type: "share_link" }, { audience: input.audience }, { outcome: "denied", sensitive: true });
    throw new ForbiddenError("Sharing pricing with a client needs the share-pricing grant.");
  }
  const days = Math.round(input.expiresInDays);
  if (!Number.isFinite(days) || days < 1 || days > 180) throw new DomainError("Choose an expiry between 1 and 180 days.");

  // Repeated pricing-canary blocks on this document pause further copies for people without pricing.view.
  await assertCanaryNotThrottled(actor, input.documentId);
  // The kit pinned for this version declares the document's time zone; dates are frozen in it.
  const kitPin = await pinnedKitFor(input.versionId);
  const source = await loadExportSource(actor, input.documentId, input.versionId, input.audience, { timeZone: kitPin.timeZone });
  const { meta } = source;
  if (!meta.versionId || !isBaselinedState(meta.versionState)) throw new DomainError("Share links pin a baselined version. Baseline the document first.");
  await assertProjectAccess(actor, meta.projectId, "read");

  const view = withoutFrameSections(source.view);
  const warnings = scanForPrices(view.blocks);
  if (warnings.length && !input.acknowledgePriceWarnings) throw new PriceWarningError(warnings);

  const kit = await kitSnapshot(kitPin.id);
  const commercial = input.audience === "client_priced" ? await requireCommercialSection(actor, { documentId: meta.documentId, versionId: meta.versionId, audience: "client_priced" }) : null;
  const snapshot: ShareSnapshot = { schema: 1, meta, blocks: view.blocks, kit: kitSummaryOf(kit), commercial, frozenAt: new Date().toISOString() };

  // Canary (PROP-04): a client link without the pricing grant must carry no pricing value at all.
  if (input.audience === "client") {
    const hits = findNeedles(JSON.stringify(snapshot), await pricingNeedlesFor({ documentId: meta.documentId, versionId: meta.versionId }));
    if (hits.length) {
      // Only pricing.view holders learn that the reason is pricing (the answer would confirm a guessed price).
      await reportPricingBlock(actor, {
        channel: "share",
        documentId: meta.documentId,
        projectId: meta.projectId,
        documentNumber: meta.documentNumber,
        versionLabel: meta.versionLabel,
        entity: { type: "spec_document", id: meta.documentId },
        hits: hits.length,
      });
      throw new DomainError(pricingBlockedMessage(actor));
    }
  }

  // Legal-name canary (BUILD-CONTRACT §9): a share link is client-facing for every audience.
  const legalHits = findLegalNames(JSON.stringify(snapshot), await legalNameNeedles());
  if (legalHits.length) {
    await audit(actor, "share.canary_blocked", { type: "spec_document", id: meta.documentId }, { documentId: meta.documentId, hits: legalHits.length, kind: "legal_name" }, { outcome: "failure", sensitive: true });
    throw new DomainError("Blocked by the name check: a staff member's legal name appears in this copy. Client-facing documents use work names only.");
  }

  let demoId: string | null = null;
  if (input.demoId) {
    // ready, current (not stale) and of this exact version: a spec's own demo, or a demo of the
    // proposal whose client document is being shared (DEMO-03)
    await assertDemoShareable(input.demoId, { documentId: meta.documentId, versionId: meta.versionId, kind: meta.kind });
    demoId = input.demoId;
  }

  let pdfArtifactId: string | null = null;
  if (input.includePdf) {
    const r = await requestExport(actor, { documentId: meta.documentId, versionRef: meta.versionId, format: "pdf", audience: input.audience });
    pdfArtifactId = r.artifactId;
  }

  const token = newShareToken();
  const [row] = await db
    .insert(shareLinks)
    .values({
      tokenHash: hashToken(token),
      tokenHint: token.slice(-4),
      projectId: meta.projectId,
      documentId: meta.documentId,
      versionId: meta.versionId,
      versionLabel: meta.versionLabel,
      contentHash: meta.contentHash,
      audience: input.audience,
      kitId: kitPin.id,
      kitVersion: kitPin.version,
      snapshot,
      pdfArtifactId,
      demoId,
      label: (input.label ?? "").trim().slice(0, 120),
      recipientName: (input.recipientName ?? "").trim().slice(0, 120),
      recipientEmail: (input.recipientEmail ?? "").trim().toLowerCase().slice(0, 200),
      requireEmailCode: Boolean(input.requireEmailCode),
      expiresAt: addDays(new Date(), days),
      createdBy: actor.employeeId,
    })
    .returning({ id: shareLinks.id });
  await audit(
    actor,
    "share.create",
    { type: "share_link", id: row.id },
    { documentId: meta.documentId, versionId: meta.versionId, audience: input.audience, expiresInDays: days, kitVersion: kitPin.version, demo: Boolean(demoId), priceWarningsAcknowledged: warnings.length },
    { sensitive: input.audience === "client_priced" },
  );
  if (input.audience === "client_priced") {
    await audit(actor, "share.pricing_included", { type: "share_link", id: row.id }, { documentId: meta.documentId, versionId: meta.versionId, hasSection: Boolean(commercial) }, { sensitive: true });
  }
  // Draw the snapshot's Mermaid diagrams in the worker (cached by content hash) before the client opens the link.
  if (snapshot.blocks.some((b) => b.type === "diagram")) await jobQueue.enqueue(SHARE_DIAGRAMS_JOB, { linkId: row.id }, { singletonKey: `share-diagrams:${row.id}` });
  return { id: row.id, token, url: shareUrl(token), pdfArtifactId };
}

export type ShareLinkStatus = "active" | "expired" | "revoked";

export function linkStatus(row: Pick<ShareLinkRow, "revokedAt" | "expiresAt">, now = new Date()): ShareLinkStatus {
  if (row.revokedAt) return "revoked";
  if (row.expiresAt <= now) return "expired";
  return "active";
}

export interface ShareLinkDTO {
  id: string;
  documentId: string;
  documentTitle: string;
  documentNumber: string;
  versionLabel: string;
  contentHash: string;
  audience: ShareAudience;
  kitVersion: number;
  label: string;
  recipientName: string;
  recipientEmail: string;
  requireEmailCode: boolean;
  tokenHint: string;
  status: ShareLinkStatus;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
  viewCount: number;
  lastViewedAt: string | null;
  createdByName: string;
  createdAt: string;
  hasPdf: boolean;
  hasDemo: boolean;
  acknowledgements: { id: string; signerName: string; signerTitle: string; signerEmail: string; emailVerified: boolean; acknowledgedAt: string; contentHash: string }[];
}

/** Links for a project. `client_priced` links are listed only to pricing holders. */
export async function listShareLinks(actor: Actor, projectId: string): Promise<ShareLinkDTO[]> {
  authorize(actor, "share.manage");
  await assertProjectAccess(actor, projectId, "read");
  const audiences: ShareAudience[] = can(actor, "pricing.view") ? ["client", "client_priced"] : ["client"];
  const rows = await db
    .select({ l: shareLinks, createdByName: employees.displayName })
    .from(shareLinks)
    .leftJoin(employees, eq(employees.id, shareLinks.createdBy))
    .where(and(eq(shareLinks.projectId, projectId), inArray(shareLinks.audience, audiences)))
    .orderBy(desc(shareLinks.createdAt));
  const ids = rows.map((r) => r.l.id);
  const acks = ids.length ? await db.select().from(shareAcknowledgements).where(inArray(shareAcknowledgements.linkId, ids)).orderBy(desc(shareAcknowledgements.acknowledgedAt)) : [];
  const readable = new Map<string, boolean>();
  const out: ShareLinkDTO[] = [];
  for (const { l, createdByName } of rows) {
    if (!readable.has(l.documentId)) readable.set(l.documentId, await specs.canReadDocument(actor, l.documentId));
    if (!readable.get(l.documentId)) continue;
    out.push({
      id: l.id,
      documentId: l.documentId,
      documentTitle: l.snapshot.meta.title,
      documentNumber: l.snapshot.meta.documentNumber,
      versionLabel: l.versionLabel,
      contentHash: l.contentHash,
      audience: l.audience,
      kitVersion: l.kitVersion,
      label: l.label,
      recipientName: l.recipientName,
      recipientEmail: l.recipientEmail,
      requireEmailCode: l.requireEmailCode,
      tokenHint: l.tokenHint,
      status: linkStatus(l),
      expiresAt: l.expiresAt.toISOString(),
      revokedAt: l.revokedAt?.toISOString() ?? null,
      revokeReason: l.revokeReason,
      viewCount: l.viewCount,
      lastViewedAt: l.lastViewedAt?.toISOString() ?? null,
      createdByName: createdByName ?? "Unknown",
      createdAt: l.createdAt.toISOString(),
      hasPdf: Boolean(l.pdfArtifactId),
      hasDemo: Boolean(l.demoId),
      acknowledgements: acks
        .filter((a) => a.linkId === l.id)
        .map((a) => ({
          id: a.id,
          signerName: a.signerName,
          signerTitle: a.signerTitle,
          signerEmail: a.signerEmail,
          emailVerified: a.emailVerified,
          acknowledgedAt: a.acknowledgedAt.toISOString(),
          contentHash: a.contentHash,
        })),
    });
  }
  return out;
}

async function linkForManager(actor: Actor, linkId: string): Promise<ShareLinkRow> {
  authorize(actor, "share.manage");
  const [l] = await db.select().from(shareLinks).where(eq(shareLinks.id, linkId)).limit(1);
  if (!l) throw new NotFoundError("Share link not found.");
  await assertProjectAccess(actor, l.projectId, "read");
  if (!(await specs.canReadDocument(actor, l.documentId))) throw new NotFoundError("Share link not found.");
  if (l.audience === "client_priced" && !can(actor, "pricing.view")) throw new NotFoundError("Share link not found.");
  return l;
}

/** Revoke immediately and permanently (the public page then shows the generic unavailable page). */
export async function revokeShareLink(actor: Actor, linkId: string, reason: string): Promise<void> {
  assertWritable(actor);
  const l = await linkForManager(actor, linkId);
  if (l.revokedAt) throw new ConflictError("This link is already revoked.");
  await db
    .update(shareLinks)
    .set({ revokedAt: new Date(), revokedBy: actor.employeeId, revokeReason: reason.trim().slice(0, 300) || "Revoked" })
    .where(and(eq(shareLinks.id, linkId), sql`${shareLinks.revokedAt} is null`));
  await audit(actor, "share.revoke", { type: "share_link", id: linkId }, { documentId: l.documentId, versionId: l.versionId });
}

/** Recent access log of a link (for the manager). */
export async function shareLinkActivity(actor: Actor, linkId: string) {
  await linkForManager(actor, linkId);
  const views = await db.select().from(shareViews).where(eq(shareViews.linkId, linkId)).orderBy(desc(shareViews.createdAt)).limit(50);
  return views.map((v) => ({ id: v.id, outcome: v.outcome, at: v.createdAt.toISOString(), userAgent: v.userAgent }));
}

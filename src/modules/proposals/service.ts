import "server-only";
import { DOCUMENT_NUMBER_PREFIX } from "@/config/brand";
import { activeKitRow } from "@/modules/brandkit/service";
import { and, asc, desc, eq, inArray, max, ne, notInArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { assertWritable, authorize, can, scopeOf } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { asAudienceView, type AudienceView } from "@/platform/audience";
import { cancelApprovalRequest, createApprovalRequest, decideApproval } from "@/platform/approvals";
import type { ApprovalDecision, ApprovalRequestRow } from "@/platform/approvals/types";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { todayIn } from "@/platform/time";
import { addCalendarDays, DEFAULT_DOCUMENT_TIME_ZONE } from "@/modules/exports/dates";
import { notify } from "@/platform/notifications";
import { publish } from "@/platform/realtime/publish";
import { employees } from "@/modules/org/schema";
import { clients, projectMembers, projects } from "@/modules/clients/schema";
import { assertProjectAccess } from "@/modules/clients/service";
import { PROJECT_TYPE_LABELS } from "@/modules/clients/labels";
import { specBaselines, specDocuments, specVersions } from "@/modules/specs/schema";
import { renderAudienceView, scanForPrices, toPlainText } from "@/modules/specs/model/export";
import { issueProposalDocument } from "@/modules/specs/proposal-docs";
import { CLASSIFICATION_LABEL, PRIORITY_LABEL, type Block } from "@/modules/specs/model/blocks";
import { createRun } from "@/modules/engine/runs";
import { engineRuns } from "@/modules/engine/schema";
import {
  proposalEstimates,
  proposalEvents,
  proposalNarrativeVersions,
  proposalReviews,
  proposalTiers,
  proposals,
  type NarrativeSections,
  type ProposalRow,
  type ProposalTierRow,
  type TierFeedback,
} from "./schema";
import {
  EDITABLE_STATUSES,
  MAX_TIERS,
  NARRATIVE_LIMITS,
  DOC_KIND_LABEL,
  NAMING_PRESET_LABEL,
  OPTION_NAME_MAX_CHARS,
  PROPOSAL_STATUS_LABEL,
  TIER_KEYS,
  TIER_PRESETS,
  comparisonRows,
  comparisonText,
  defaultScopeFor,
  narrativeSchema,
  nextTierKey,
  defaultSetupFor,
  defaultTermsFor,
  duplicateNameIssue,
  isDocKind,
  isNamingPreset,
  isVersionsMode,
  optionNameIssue,
  phaseSchema,
  presetNames,
  pricingRefForTier,
  SINGLE_VERSION_TEXT,
  defaultDocumentTitle,
  isDefaultTerms,
  isEngineSubtitle,
  isPresetSummary,
  setupKeyOf,
  recommendedPreset,
  setupLabel,
  suggestOutcomeNames,
  versionBounds,
  versionNameHint,
  reconcileScope,
  scanNarrativeForPrices,
  redactFlaggedNarrative,
  scopeGroups,
  scopeItems,
  suggestedOverhead,
  tierEffort,
  tierKeysFor,
  timelineWeeks,
  type DocKind,
  type DocumentSetup,
  type NamingPreset,
  type Narrative,
  type ProposalStatusValue,
  type SuggestedVersionName,
  type VersionCount,
  type VersionsMode,
  type ScopeGroup,
  type TierKey,
} from "./model";
import { type DraftTierInput, type NamesInput, type ProposalDraftInput, type ProposalDraftView } from "./ai-context";
import { proposalDocumentBlocks, proposalFactsOf } from "./document";
import { briefDocumentBlocks } from "./brief-document";
import { logger } from "@/platform/logger";
import { documentNumberFor } from "@/modules/exports/model";
import { baselineVersionLabel, cleanBaselineLabel } from "@/modules/specs/model/labels";
import { assertTeamTextClean } from "@/modules/ai/egress";
import type {
  ClientDocumentDTO,
  DocumentSetupDTO,
  EstimateDTO,
  MyProposalReview,
  NarrativeDTO,
  NarrativeVersionSummary,
  ProposalCaps,
  ProposalDTO,
  ProposalEventDTO,
  ProposalListItem,
  ProposalReviewDTO,
  ReadinessItem,
  ReviewerCopyView,
  SpecPin,
  TierDTO,
} from "./dto";
import { orgTimezone } from "@/modules/settings/region";

/**
 * Proposals (PROP-01, PROP-02, PROP-05). Actor-first DAL.
 *
 * Access:
 *  - manage:  `proposals.manage` (Manager, Admin, Super Admin) on a project the actor can read.
 *  - read:    managers, plus `proposals.read` at team/org scope (leads) on readable projects;
 *             employees (self scope) only see proposals they are asked to review.
 *  - pricing: never here. This module cannot import the pricing module (ESLint boundary);
 *             every DTO and audience view it mints is money-free by construction.
 *
 * Spec content always passes through SPECS' `renderAudienceView` with a permission holder
 * that lacks `pricing.view`, so `pricing_ref` placeholders never leave this module either.
 */

export const REVIEW_APPROVAL_TYPE = "proposals.review";
/** Statuses whose content is agreed, so the client document can be issued from it. */
export const DOCUMENT_STATUSES: readonly ProposalStatusValue[] = ["ready", "sent", "accepted"];
export const DRAFT_RUN_KIND = "proposal_draft";
const NO_PRICING = { permissions: [] as const };

const projectChannel = (projectId: string) => `project:${projectId}`;

// ------------------------------------------------------------------ access

type Level = "read" | "manage";

async function loadProposalRow(proposalId: string, conn: DbOrTx = db): Promise<ProposalRow> {
  if (!/^[0-9a-f-]{36}$/i.test(proposalId)) throw new NotFoundError("Proposal not found.");
  const [p] = await conn.select().from(proposals).where(eq(proposals.id, proposalId)).limit(1);
  if (!p) throw new NotFoundError("Proposal not found.");
  return p;
}

function readsAllOnProject(actor: Actor): boolean {
  if (can(actor, "proposals.manage")) return true;
  const s = scopeOf(actor, "proposals.read");
  return s === "org" || s === "team";
}

async function isReviewer(proposalId: string, employeeId: string, conn: DbOrTx = db): Promise<boolean> {
  const [r] = await conn
    .select({ id: proposalReviews.id })
    .from(proposalReviews)
    .where(and(eq(proposalReviews.proposalId, proposalId), eq(proposalReviews.reviewerId, employeeId), ne(proposalReviews.status, "cancelled")))
    .limit(1);
  return Boolean(r);
}

/**
 * Load a proposal the actor may access at `level`, or throw. Proposals the actor cannot read
 * are reported as not found so their existence does not leak.
 */
export async function assertProposalAccess(actor: Actor, proposalId: string, level: Level = "read", conn: DbOrTx = db): Promise<ProposalRow> {
  const p = await loadProposalRow(proposalId, conn);
  if (level === "manage") {
    if (!can(actor, "proposals.manage")) {
      if (await canRead(actor, p, conn)) throw new ForbiddenError("Only a manager can change this proposal.");
      throw new NotFoundError("Proposal not found.");
    }
    await assertProjectAccess(actor, p.projectId, "read", conn);
    assertWritable(actor);
    return p;
  }
  if (!(await canRead(actor, p, conn))) {
    await audit(actor, "proposals.access", { type: "proposal", id: proposalId }, {}, { outcome: "denied" }).catch(() => undefined);
    throw new NotFoundError("Proposal not found.");
  }
  return p;
}

async function canRead(actor: Actor, p: ProposalRow, conn: DbOrTx): Promise<boolean> {
  if (!scopeOf(actor, "proposals.read") && !can(actor, "proposals.manage")) return false;
  if (await isReviewer(p.id, actor.employeeId, conn)) return true;
  if (!readsAllOnProject(actor)) return false;
  try {
    await assertProjectAccess(actor, p.projectId, "read", conn);
    return true;
  } catch {
    return false;
  }
}

function assertEditable(p: ProposalRow) {
  if (!EDITABLE_STATUSES.includes(p.status)) {
    throw new ConflictError(`This proposal is ${p.status.replace("_", " ")}. Reopen it as a draft to change it.`);
  }
}

// ------------------------------------------------------------------ spec pin

async function pinnedBlocks(versionId: string, conn: DbOrTx = db): Promise<{ blocks: Block[]; label: string; hash: string }> {
  const [v] = await conn.select().from(specVersions).where(eq(specVersions.id, versionId)).limit(1);
  if (!v) throw new NotFoundError("The pinned specification version is missing.");
  // internal audience: pricing placeholders removed before anything else sees the blocks
  const view = renderAudienceView(
    { documentId: v.documentId, title: "", projectName: "", versionLabel: v.label, state: v.state, contentHash: v.contentHash, blocks: v.body.blocks },
    NO_PRICING,
  );
  return { blocks: view.blocks, label: v.label, hash: v.contentHash };
}

async function specPin(p: ProposalRow, conn: DbOrTx = db): Promise<SpecPin> {
  const [doc] = await conn.select().from(specDocuments).where(eq(specDocuments.id, p.specDocumentId)).limit(1);
  let newer: string | null = null;
  if (doc?.currentBaselineId && doc.currentBaselineId !== p.baselineId) {
    const [b] = await conn.select({ label: specBaselines.label }).from(specBaselines).where(eq(specBaselines.id, doc.currentBaselineId));
    newer = b?.label ?? "a newer baseline";
  }
  return {
    documentId: p.specDocumentId,
    title: doc?.title ?? "Specification",
    baselineId: p.baselineId,
    baselineLabel: cleanBaselineLabel(p.baselineLabel),
    versionId: p.specVersionId,
    contentHash: p.baselineHash,
    newerBaselineLabel: newer,
    stale: newer !== null,
  };
}

async function baselineFor(documentId: string, conn: DbOrTx = db) {
  const [doc] = await conn.select().from(specDocuments).where(eq(specDocuments.id, documentId)).limit(1);
  if (!doc) throw new NotFoundError("Specification not found.");
  if (!doc.currentBaselineId) throw new DomainError("Baseline the specification before building a proposal on it.", { specDocumentId: ["Not baselined yet"] });
  const [row] = await conn
    .select({ b: specBaselines, v: specVersions })
    .from(specBaselines)
    .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
    .where(eq(specBaselines.id, doc.currentBaselineId));
  if (!row) throw new NotFoundError("Baseline not found.");
  return { doc, baseline: row.b, version: row.v, label: baselineVersionLabel(row.b.label, row.v.label) };
}

// ------------------------------------------------------------------ events

async function logEvent(conn: DbOrTx, p: { id: string; projectId: string }, actor: Actor | null, kind: string, summary: string) {
  await conn.insert(proposalEvents).values({ proposalId: p.id, kind, actorId: actor && actor.kind === "user" ? actor.employeeId : null, summary });
  await publish(conn, projectChannel(p.projectId), { type: "proposal.changed", proposalId: p.id });
}

async function touch(conn: DbOrTx, proposalId: string, actor: Actor) {
  await conn.update(proposals).set({ updatedBy: actor.employeeId, updatedAt: new Date() }).where(eq(proposals.id, proposalId));
}

// ------------------------------------------------------------------ DTO assembly

async function namesOf(ids: (string | null | undefined)[], conn: DbOrTx = db): Promise<Map<string, { name: string; designation: string }>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await conn.select({ id: employees.id, name: employees.displayName, designation: employees.designation }).from(employees).where(inArray(employees.id, list));
  return new Map(rows.map((r) => [r.id, { name: r.name, designation: r.designation }]));
}

/** The document setup of a row (type, versions, pricing, naming), with the version count from its tiers. */
export function setupOf(p: Pick<ProposalRow, "docKind" | "versionsMode" | "includePricing" | "namingPreset">, tierCount: number): DocumentSetup {
  return {
    docKind: isDocKind(p.docKind) ? p.docKind : "proposal",
    versionsMode: isVersionsMode(p.versionsMode) ? p.versionsMode : tierCount > 1 ? "multiple" : "single",
    versionCount: Math.min(3, Math.max(1, tierCount)) as VersionCount,
    includePricing: p.includePricing,
    namingPreset: isNamingPreset(p.namingPreset) ? p.namingPreset : "custom",
  };
}

/** Why the setup can no longer change ("until it is issued", user decision 2026-11-24), or null. */
export function setupLockedReason(p: Pick<ProposalRow, "proposalDocumentId" | "status">): string | null {
  if (p.proposalDocumentId) return "The client document has been issued, so its setup is fixed. Create a new client document to use a different setup.";
  if (!EDITABLE_STATUSES.includes(p.status)) return "Reopen the document as a draft to change its setup.";
  return null;
}

const docNumberPrefix = (kind: DocKind) => `${DOCUMENT_NUMBER_PREFIX}-${kind === "brief" ? "BRF" : "PRP"}`;

function tierDTO(t: ProposalTierRow, estimates: ReadonlyMap<string, number>): TierDTO {
  return {
    id: t.id,
    key: t.key,
    position: t.position,
    name: t.name,
    nameHint: versionNameHint(t.name),
    tagline: t.tagline,
    summary: t.summary,
    phases: t.phases,
    weeks: timelineWeeks(t.phases),
    deliverables: t.deliverables,
    scopeBlockIds: t.scopeBlockIds,
    overheadTenths: t.overheadTenths,
    overheadNote: t.overheadNote,
    effort: tierEffort(t.scopeBlockIds, estimates, t.overheadTenths),
  };
}

async function loadTiers(proposalId: string, conn: DbOrTx = db) {
  return conn.select().from(proposalTiers).where(eq(proposalTiers.proposalId, proposalId)).orderBy(asc(proposalTiers.position));
}

async function loadEstimates(proposalId: string, conn: DbOrTx = db) {
  const rows = await conn.select().from(proposalEstimates).where(eq(proposalEstimates.proposalId, proposalId));
  const map = new Map(rows.map((r) => [r.blockId, r.effortTenths]));
  const dto: Record<string, EstimateDTO> = Object.fromEntries(rows.map((r) => [r.blockId, { effortTenths: r.effortTenths, note: r.note }]));
  return { map, dto };
}

async function latestNarrative(proposalId: string, conn: DbOrTx = db) {
  const [n] = await conn
    .select()
    .from(proposalNarrativeVersions)
    .where(eq(proposalNarrativeVersions.proposalId, proposalId))
    .orderBy(desc(proposalNarrativeVersions.versionNo))
    .limit(1);
  return n ?? null;
}

function reviewDTO(r: typeof proposalReviews.$inferSelect, names: Map<string, { name: string; designation: string }>): ProposalReviewDTO {
  return {
    id: r.id,
    reviewerId: r.reviewerId,
    reviewerName: names.get(r.reviewerId)?.name ?? "Unknown",
    reviewerDesignation: names.get(r.reviewerId)?.designation ?? "",
    assignedByName: names.get(r.assignedBy)?.name ?? "Unknown",
    status: r.status,
    verdict: r.verdict ?? null,
    summary: r.summary,
    instructions: r.instructions,
    dueAt: r.dueAt.toISOString(),
    submittedAt: r.submittedAt?.toISOString() ?? null,
    overdue: r.status === "assigned" && r.dueAt.getTime() < Date.now(),
    tierFeedback: r.tierFeedback,
  };
}

/** Readiness checklist for "Mark ready" (pure over the DTO parts). */
export function readinessOf(input: { spec: SpecPin; tiers: TierDTO[]; narrative: NarrativeDTO | null; reviews: ProposalReviewDTO[]; setup?: Pick<DocumentSetup, "docKind" | "versionsMode"> }): ReadinessItem[] {
  const bounds = versionBounds(input.setup?.versionsMode ?? (input.tiers.length > 1 ? "multiple" : "single"));
  const brief = input.setup?.docKind === "brief";
  const unestimated = input.tiers.reduce((s, t) => s + t.effort.unestimated, 0);
  const openReviews = input.reviews.filter((r) => r.status === "assigned").length;
  const changes = input.reviews.filter((r) => r.status === "submitted" && r.verdict === "changes_requested").length;
  return [
    {
      id: "baseline",
      label: "Built on the current spec baseline",
      ok: !input.spec.stale,
      detail: input.spec.stale ? `${input.spec.newerBaselineLabel} exists. Re-pin the proposal to it.` : undefined,
      blocking: true,
    },
    {
      id: "scope",
      label: input.tiers.length > 1 ? "Every version has scope and a timeline" : "The version has scope and a timeline",
      ok: input.tiers.length >= bounds.min && input.tiers.length <= bounds.max && input.tiers.every((t) => t.scopeBlockIds.length > 0 && t.weeks > 0),
      detail: input.tiers.filter((t) => t.scopeBlockIds.length === 0 || t.weeks === 0).map((t) => t.name).join(", ") || undefined,
      blocking: true,
    },
    {
      id: "estimates",
      label: "Every in-scope requirement has an effort estimate",
      ok: unestimated === 0,
      detail: unestimated ? `${unestimated} scope line${unestimated === 1 ? "" : "s"} without an estimate` : undefined,
      blocking: false,
    },
    { id: "narrative", label: brief ? "The brief text is written" : "The proposal text is written", ok: Boolean(input.narrative && input.narrative.sections.summary.trim()), blocking: true },
    {
      id: "narrative_setup",
      label: "The text fits the current setup",
      ok: !input.narrative || input.narrative.fitsSetup,
      detail: input.narrative && !input.narrative.fitsSetup ? `Written for ${input.narrative.writtenFor ?? "another setup"}. Redraft it with the engine, or review and save it by hand.` : undefined,
      blocking: true,
    },
    {
      id: "prices",
      label: "No prices typed into the prose",
      ok: !input.narrative || input.narrative.priceFlags.length === 0,
      detail: input.narrative?.priceFlags.length ? `${input.narrative.priceFlags.length} flagged passage${input.narrative.priceFlags.length === 1 ? "" : "s"}` : undefined,
      blocking: true,
    },
    {
      id: "reviews",
      label: "Dev review finished without open change requests",
      ok: openReviews === 0 && changes === 0 && input.reviews.some((r) => r.status === "submitted"),
      detail: openReviews ? `${openReviews} review${openReviews === 1 ? "" : "s"} still open` : changes ? `${changes} review${changes === 1 ? "" : "s"} asked for changes` : input.reviews.length === 0 ? "No reviewer asked yet" : undefined,
      blocking: false,
    },
  ];
}

/** "Proposal · 3 versions" for a stored setup key (`setupKeyOf`), or null when it cannot be read. */
function setupKeyLabel(key: string): string | null {
  const [kind, mode, keys] = key.split("|");
  if (!isDocKind(kind) || !isVersionsMode(mode)) return null;
  const n = keys ? keys.split(",").filter(Boolean).length : 0;
  return `${DOC_KIND_LABEL[kind]} · ${mode === "single" ? "single version" : `${n} versions`}`;
}

/** The setup key of a document as it stands (type, versions mode and its versions' internal keys). */
function currentSetupKey(p: Pick<ProposalRow, "docKind" | "versionsMode" | "includePricing" | "namingPreset">, tiers: readonly { key: string }[]): string {
  const s = setupOf(p, tiers.length);
  return setupKeyOf(s.docKind, s.versionsMode, tiers.map((t) => t.key));
}

function narrativeDTO(n: typeof proposalNarrativeVersions.$inferSelect, names: Map<string, { name: string }>, setupKey: string | null = null, legacyStale = false): NarrativeDTO {
  const { setup: writtenFor, ...sections } = n.sections;
  const fits = writtenFor ? !setupKey || writtenFor === setupKey : !legacyStale;
  return {
    id: n.id,
    versionNo: n.versionNo,
    source: n.source,
    model: n.model,
    note: n.note,
    createdAt: n.createdAt.toISOString(),
    createdByName: n.createdBy ? (names.get(n.createdBy)?.name ?? null) : null,
    priceFlags: n.priceFlags,
    sections,
    fitsSetup: fits,
    writtenFor: fits || !writtenFor ? null : setupKeyLabel(writtenFor),
  };
}

/** The full (money-free) proposal for any reader. */
export async function getProposal(actor: Actor, proposalId: string): Promise<ProposalDTO> {
  const p = await assertProposalAccess(actor, proposalId, "read");
  const [proj] = await db
    .select({ name: projects.name, code: projects.code, clientName: clients.name })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, p.projectId));
  const [tiers, { map, dto: estimates }, pin, pinned, narrativeRow, reviewRows, eventRows] = await Promise.all([
    loadTiers(p.id),
    loadEstimates(p.id),
    specPin(p),
    pinnedBlocks(p.specVersionId),
    latestNarrative(p.id),
    db.select().from(proposalReviews).where(eq(proposalReviews.proposalId, p.id)).orderBy(desc(proposalReviews.createdAt)),
    db.select().from(proposalEvents).where(eq(proposalEvents.proposalId, p.id)).orderBy(desc(proposalEvents.createdAt)).limit(40),
  ]);
  const names = await namesOf([p.createdBy, narrativeRow?.createdBy, ...reviewRows.flatMap((r) => [r.reviewerId, r.assignedBy]), ...eventRows.map((e) => e.actorId)]);
  const groups = scopeGroups(pinned.blocks);
  const tierDtos = tiers.map((t) => tierDTO(t, map));
  const setup: DocumentSetupDTO = { ...setupOf(p, tiers.length), lockedReason: setupLockedReason(p), recommendedPreset: recommendedPreset(groups) };
  const reviews = reviewRows.filter((r) => r.status !== "cancelled" || can(actor, "proposals.manage")).map((r) => reviewDTO(r, names));
  // Text saved before setups were recorded with it: out of date once the type or the versions changed after it.
  const legacyStale =
    narrativeRow && !narrativeRow.sections.setup
      ? (
          await db
            .select({ id: proposalEvents.id })
            .from(proposalEvents)
            .where(and(eq(proposalEvents.proposalId, p.id), eq(proposalEvents.kind, "setup.structure"), sql`${proposalEvents.createdAt} > ${narrativeRow.createdAt}`))
            .limit(1)
        ).length > 0
      : false;
  const narrative = narrativeRow ? narrativeDTO(narrativeRow, names, currentSetupKey(p, tiers), legacyStale) : null;
  const manage = can(actor, "proposals.manage") && !actor.readOnly;
  const clientDocument = await clientDocumentOf(p);
  const openReview = reviewRows.find((r) => r.reviewerId === actor.employeeId && r.status === "assigned");
  const caps: ProposalCaps = {
    canManage: manage,
    canPrepareDocument: manage && DOCUMENT_STATUSES.includes(p.status) && Boolean(narrative),
    canEdit: manage && EDITABLE_STATUSES.includes(p.status),
    canDraft: manage && EDITABLE_STATUSES.includes(p.status) && can(actor, "engine.run"),
    canViewPricing: can(actor, "pricing.view"),
    openReviewId: openReview?.id ?? null,
  };
  return {
    id: p.id,
    projectId: p.projectId,
    projectName: proj?.name ?? "",
    projectCode: proj?.code ?? "",
    clientName: proj?.clientName ?? "",
    reference: p.reference,
    title: p.title,
    status: p.status,
    validUntil: p.validUntil,
    setup,
    recommendedTierId: p.recommendedTierId,
    acceptedTierId: p.acceptedTierId,
    decisionNote: p.decisionNote,
    createdByName: names.get(p.createdBy)?.name ?? "Unknown",
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    sentAt: p.sentAt?.toISOString() ?? null,
    spec: pin,
    tiers: tierDtos,
    groups,
    estimates,
    narrative,
    reviews,
    events: eventRows.map<ProposalEventDTO>((e) => ({
      id: e.id,
      kind: e.kind,
      summary: e.summary,
      actorName: e.actorId ? (names.get(e.actorId)?.name ?? null) : null,
      createdAt: e.createdAt.toISOString(),
    })),
    comparison: comparisonRows(groups, tierDtos.map((t) => ({ ...t, effortTenths: t.effort.totalTenths }))),
    readiness: readinessOf({ spec: pin, tiers: tierDtos, narrative, reviews, setup }),
    clientDocument,
    caps,
  };
}

/** The issued client document of a proposal (money-free metadata; null before the first issue). */
async function clientDocumentOf(p: ProposalRow, conn: DbOrTx = db): Promise<ClientDocumentDTO | null> {
  if (!p.proposalDocumentId) return null;
  const [row] = await conn
    .select({ docCode: specDocuments.docCode, v: specVersions, b: specBaselines })
    .from(specDocuments)
    .innerJoin(specBaselines, eq(specBaselines.id, specDocuments.currentBaselineId))
    .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
    .where(eq(specDocuments.id, p.proposalDocumentId));
  if (!row) return null;
  return {
    documentId: p.proposalDocumentId,
    documentNumber: `${docNumberPrefix(setupOf(p, 1).docKind)}-${row.docCode}`,
    versionId: row.v.id,
    versionLabel: row.v.label,
    baselineNo: row.b.number,
    issuedAt: row.b.approvedAt.toISOString(),
    current: DOCUMENT_STATUSES.includes(p.status),
  };
}

/** Proposals on a project the actor may see. */
export async function listProposals(actor: Actor, projectId: string, opts: { includeArchived?: boolean } = {}): Promise<ProposalListItem[]> {
  if (!scopeOf(actor, "proposals.read") && !can(actor, "proposals.manage")) throw new ForbiddenError("You cannot view proposals.");
  await assertProjectAccess(actor, projectId, "read");
  const conds = [eq(proposals.projectId, projectId)];
  if (!opts.includeArchived) conds.push(ne(proposals.status, "archived"));
  if (!readsAllOnProject(actor)) {
    conds.push(
      sql`exists (select 1 from ${proposalReviews} r where r.proposal_id = ${proposals.id} and r.reviewer_id = ${actor.employeeId} and r.status <> 'cancelled')`,
    );
  }
  const rows = await db
    .select({ p: proposals, specTitle: specDocuments.title, currentBaselineId: specDocuments.currentBaselineId, createdByName: employees.displayName })
    .from(proposals)
    .innerJoin(specDocuments, eq(specDocuments.id, proposals.specDocumentId))
    .innerJoin(employees, eq(employees.id, proposals.createdBy))
    .where(and(...conds))
    .orderBy(desc(proposals.updatedAt));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.p.id);
  const [tiers, estimates, open] = await Promise.all([
    db.select().from(proposalTiers).where(inArray(proposalTiers.proposalId, ids)).orderBy(asc(proposalTiers.position)),
    db.select().from(proposalEstimates).where(inArray(proposalEstimates.proposalId, ids)),
    db
      .select({ id: proposalReviews.proposalId, n: sql<number>`count(*)::int` })
      .from(proposalReviews)
      .where(and(inArray(proposalReviews.proposalId, ids), eq(proposalReviews.status, "assigned")))
      .groupBy(proposalReviews.proposalId),
  ]);
  const estBy = new Map<string, Map<string, number>>();
  for (const e of estimates) {
    const m = estBy.get(e.proposalId) ?? new Map<string, number>();
    m.set(e.blockId, e.effortTenths);
    estBy.set(e.proposalId, m);
  }
  const openBy = new Map(open.map((o) => [o.id, o.n]));
  return rows.map(({ p, specTitle, currentBaselineId, createdByName }) => ({
    id: p.id,
    reference: p.reference,
    title: p.title,
    status: p.status,
    specTitle,
    baselineLabel: cleanBaselineLabel(p.baselineLabel),
    stale: Boolean(currentBaselineId && currentBaselineId !== p.baselineId),
    setup: (({ docKind, versionsMode, versionCount, includePricing }) => ({ docKind, versionsMode, versionCount, includePricing }))(setupOf(p, tiers.filter((t) => t.proposalId === p.id).length)),
    tiers: tiers
      .filter((t) => t.proposalId === p.id)
      .map((t) => ({ id: t.id, name: t.name, weeks: timelineWeeks(t.phases), effortTenths: tierEffort(t.scopeBlockIds, estBy.get(p.id) ?? new Map(), t.overheadTenths).totalTenths })),
    openReviews: openBy.get(p.id) ?? 0,
    createdByName,
    updatedAt: p.updatedAt.toISOString(),
  }));
}

/** Baselined specifications on a project a new proposal can be built on. */
export async function listBaselinedSpecs(actor: Actor, projectId: string): Promise<{ id: string; title: string; baselineLabel: string; recommendedPreset: DocumentSetupDTO["recommendedPreset"]; requirementCount: number }[]> {
  authorize(actor, "proposals.manage");
  await assertProjectAccess(actor, projectId, "read");
  const rows = await db
    .select({ id: specDocuments.id, title: specDocuments.title, baselineLabel: specBaselines.label, versionId: specBaselines.versionId })
    .from(specDocuments)
    .innerJoin(specBaselines, eq(specBaselines.id, specDocuments.currentBaselineId))
    .where(and(eq(specDocuments.projectId, projectId), eq(specDocuments.status, "active"), eq(specDocuments.kind, "srs")))
    .orderBy(asc(specDocuments.title));
  return Promise.all(
    rows.map(async ({ versionId, ...r }) => {
      const groups = scopeGroups((await pinnedBlocks(versionId)).blocks);
      return { ...r, recommendedPreset: recommendedPreset(groups), requirementCount: scopeItems(groups).length };
    }),
  );
}

/** Reviews assigned to the actor that are still open (dashboard + inbox). */
export async function listMyProposalReviews(actor: Actor): Promise<MyProposalReview[]> {
  const rows = await db
    .select({ r: proposalReviews, title: proposals.title, projectId: proposals.projectId, code: projects.code })
    .from(proposalReviews)
    .innerJoin(proposals, eq(proposals.id, proposalReviews.proposalId))
    .innerJoin(projects, eq(projects.id, proposals.projectId))
    .where(and(eq(proposalReviews.reviewerId, actor.employeeId), eq(proposalReviews.status, "assigned")))
    .orderBy(asc(proposalReviews.dueAt));
  return rows.map(({ r, title, projectId, code }) => ({
    reviewId: r.id,
    proposalId: r.proposalId,
    projectId,
    projectCode: code,
    title,
    dueAt: r.dueAt.toISOString(),
    overdue: r.dueAt.getTime() < Date.now(),
  }));
}

// ------------------------------------------------------------------ create

export interface CreateProposalInput {
  projectId: string;
  specDocumentId: string;
  title?: string | null;
  /** Brief or Proposal (default proposal). */
  docKind?: DocKind;
  /** Single or multiple versions (default: single for a Brief, multiple for a Proposal). */
  versionsMode?: VersionsMode;
  /** Number of versions in multiple mode, 2 or 3 (default 3). Ignored for a single version. */
  versionCount?: 2 | 3;
  /** Legacy alias of `versionCount` (2 or 3 options). */
  tierCount?: 2 | 3;
  /** Whether client copies may carry commercial terms (default: off for a Brief, on for a Proposal). */
  includePricing?: boolean;
  /** Naming preset (default: the professional preset the engine suggests for the scope). */
  namingPreset?: NamingPreset;
  validUntil?: string | null;
}

/** Resolve a create/update request into a complete, valid setup. */
function resolveSetup(input: { docKind?: DocKind; versionsMode?: VersionsMode; versionCount?: number; includePricing?: boolean; namingPreset?: NamingPreset }, groups: readonly ScopeGroup[]): DocumentSetup {
  const docKind: DocKind = input.docKind && isDocKind(input.docKind) ? input.docKind : "proposal";
  const defaults = defaultSetupFor(docKind);
  const versionsMode: VersionsMode = input.versionsMode && isVersionsMode(input.versionsMode) ? input.versionsMode : input.versionCount ? (input.versionCount > 1 ? "multiple" : "single") : defaults.versionsMode;
  const bounds = versionBounds(versionsMode);
  const requested = input.versionCount ?? (versionsMode === defaults.versionsMode ? defaults.versionCount : bounds.max);
  const versionCount = Math.min(bounds.max, Math.max(bounds.min, requested)) as VersionCount;
  const namingPreset: NamingPreset = input.namingPreset && isNamingPreset(input.namingPreset) ? input.namingPreset : versionsMode === "single" ? "outcome" : recommendedPreset(groups);
  return { docKind, versionsMode, versionCount, includePricing: input.includePricing ?? defaults.includePricing, namingPreset };
}

/**
 * Suggested names (and one-line subtitles) for versions with the given scope sets, without any AI call (pure, so it
 * is safe in the web process and inside a transaction). Fixed presets give their names; one version is always named
 * from its scope ("Full platform"); the outcome-based preset gives the engine's deterministic suggestion, which the
 * worker can refine with the AI (`requestVersionNames`, run kind "proposal_names"); custom keeps the given names.
 */
function engineNames(preset: NamingPreset, groups: readonly ScopeGroup[], versions: readonly { scopeBlockIds: readonly string[]; currentName?: string; key: TierKey }[]): SuggestedVersionName[] {
  const fallback = suggestOutcomeNames(groups, versions.map((v) => v.scopeBlockIds));
  if (versions.length === 1) return preset === "custom" && versions[0].currentName?.trim() ? [{ name: versions[0].currentName.trim(), subtitle: fallback[0].subtitle }] : fallback;
  const fixed = presetNames(preset, versions.length as VersionCount);
  const taglineOf = (i: number) => TIER_PRESETS[versions[i].key]?.tagline ?? "";
  if (fixed) return fixed.map((name, i) => ({ name, subtitle: taglineOf(i) }));
  if (preset === "custom") return versions.map((v, i) => ({ name: v.currentName?.trim() || fallback[i].name, subtitle: taglineOf(i) }));
  return fallback;
}

/** Validate names a manager chose (a preview they accepted): the hard rules only. Returns the cleaned list. */
function checkedNames(names: readonly SuggestedVersionName[], count: number): SuggestedVersionName[] {
  if (names.length !== count) throw new DomainError("The suggested names no longer match the versions. Suggest names again.");
  const out = names.map((n) => ({ name: sanitizeName(n.name), subtitle: sanitizeName(n.subtitle).slice(0, 160) }));
  for (const n of out) {
    const issue = optionNameIssue(n.name);
    if (issue) throw new DomainError(issue, { names: [issue] });
  }
  const dup = duplicateNameIssue(out.map((n) => n.name));
  if (dup) throw new DomainError(dup, { names: [dup] });
  return out;
}

function sanitizeName(v: string): string {
  return v.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim();
}

async function clientContext(projectId: string, conn: DbOrTx = db) {
  const [proj] = await conn
    .select({ name: projects.name, clientName: clients.name, industry: clients.industry })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, projectId));
  return { projectName: proj?.name ?? "", clientName: proj?.clientName ?? "", clientIndustry: proj?.industry ?? null };
}

export async function createProposal(actor: Actor, input: CreateProposalInput): Promise<{ id: string; reference: string }> {
  assertWritable(actor);
  authorize(actor, "proposals.manage", undefined, "Only a manager can create client documents.");
  const { project } = await assertProjectAccess(actor, input.projectId, "read");
  const { doc, baseline, version, label } = await baselineFor(input.specDocumentId);
  if (doc.projectId !== project.id) throw new NotFoundError("Specification not found on this project.");
  if (doc.kind !== "srs") throw new DomainError("Build a client document on a specification, not on another client document.", { specDocumentId: ["Choose a specification"] });
  const { blocks } = await pinnedBlocks(version.id);
  const groups = scopeGroups(blocks);
  const items = scopeItems(groups);
  if (items.length === 0) throw new DomainError("The baselined specification has no requirements to scope.");
  await assertTeamTextClean(project.id, { title: input.title });

  const setup = resolveSetup({ ...input, versionCount: input.versionsMode === "single" ? 1 : (input.versionCount ?? input.tierCount) }, groups);
  const keys = tierKeysFor(setup.versionCount);
  const versions = keys.map((key) => ({ key, scopeBlockIds: defaultScopeFor(key, items), weeks: timelineWeeks(TIER_PRESETS[key].phases) }));
  // Names come from the preset or the engine (pure). The AI refines outcome-based names in the worker afterwards.
  const names = engineNames(setup.namingPreset, groups, versions);
  const single = setup.versionCount === 1;
  const kindLabel = DOC_KIND_LABEL[setup.docKind].toLowerCase();

  const created = await db.transaction(async (tx) => {
    const reference = await nextReference(tx, project.id, project.code, setup.docKind);
    // A Brief states no validity (it is not an offer). A Proposal: 30 days from the creator's local "today".
    const validUntil = input.validUntil ?? (setup.docKind === "brief" ? null : addCalendarDays(todayIn(actor.timezone || DEFAULT_DOCUMENT_TIME_ZONE), 30));
    const [p] = await tx
      .insert(proposals)
      .values({
        projectId: project.id,
        specDocumentId: doc.id,
        baselineId: baseline.id,
        specVersionId: version.id,
        baselineLabel: label,
        baselineHash: version.contentHash,
        title: input.title?.trim() || defaultDocumentTitle(project.name, setup.docKind),
        reference,
        validUntil,
        docKind: setup.docKind,
        versionsMode: setup.versionsMode,
        includePricing: setup.includePricing,
        namingPreset: setup.namingPreset,
        createdBy: actor.employeeId,
        updatedBy: actor.employeeId,
      })
      .returning();
    const tierIds: string[] = [];
    for (const [i, v] of versions.entries()) {
      const id = newId();
      tierIds.push(id);
      const preset = TIER_PRESETS[v.key];
      await tx.insert(proposalTiers).values({
        id,
        proposalId: p.id,
        position: i,
        key: v.key,
        name: names[i].name.slice(0, OPTION_NAME_MAX_CHARS),
        tagline: (single ? names[i].subtitle : names[i].subtitle || preset.tagline).slice(0, 160),
        summary: single ? SINGLE_VERSION_TEXT.summary : preset.summary,
        phases: preset.phases,
        deliverables: preset.deliverables,
        scopeBlockIds: v.scopeBlockIds,
        pricingRef: pricingRefForTier(id),
      });
    }
    await tx.update(proposals).set({ recommendedTierId: tierIds[Math.min(1, tierIds.length - 1)] }).where(eq(proposals.id, p.id));
    await logEvent(tx, p, actor, "created", `${actor.name} created ${kindLabel} ${reference} (${setupLabel(setup)}) on ${label}`);
    await audit(
      actor,
      "proposals.create",
      { type: "proposal", id: p.id },
      { projectId: project.id, specDocumentId: doc.id, docKind: setup.docKind, versionsMode: setup.versionsMode, versions: setup.versionCount, includePricing: setup.includePricing, namingPreset: setup.namingPreset },
      { tx },
    );
    return { id: p.id, reference };
  });
  // Outcome-based names for several versions: the worker asks the AI and applies its names if nobody renamed them.
  if (setup.namingPreset === "outcome" && !single && can(actor, "engine.run")) {
    await requestVersionNames(actor, created.id, { apply: true }).catch((err) => logger.warn({ err: err instanceof Error ? err.message : String(err) }, "version name run not queued"));
  }
  return created;
}

/** The next free reference of a type on a project ("SH-TABL-B2"): B for a Brief, P for a Proposal. */
async function nextReference(tx: DbOrTx, projectId: string, projectCode: string, docKind: DocKind): Promise<string> {
  const letter = docKind === "brief" ? "B" : "P";
  const [{ n }] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(proposals)
    .where(and(eq(proposals.projectId, projectId), eq(proposals.docKind, docKind)));
  let reference = `${projectCode}-${letter}${n + 1}`;
  for (let i = 2; (await tx.select({ id: proposals.id }).from(proposals).where(eq(proposals.reference, reference))).length; i++) reference = `${projectCode}-${letter}${n + i}`;
  return reference;
}

// ------------------------------------------------------------------ meta and tiers

export async function updateProposalMeta(actor: Actor, proposalId: string, input: { title: string; validUntil: string | null; recommendedTierId: string | null }) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const title = input.title.trim();
  if (!title) throw new DomainError("Give the document a title.", { title: ["Required"] });
  await assertTeamTextClean(p.projectId, { title });
  if (input.recommendedTierId) {
    const [t] = await db.select({ id: proposalTiers.id }).from(proposalTiers).where(and(eq(proposalTiers.id, input.recommendedTierId), eq(proposalTiers.proposalId, p.id)));
    if (!t) throw new NotFoundError("Version not found.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(proposals)
      // A Brief is not an offer: it states no validity.
      .set({ title: title.slice(0, 200), validUntil: p.docKind === "brief" ? null : input.validUntil, recommendedTierId: input.recommendedTierId, updatedBy: actor.employeeId })
      .where(eq(proposals.id, p.id));
    await logEvent(tx, p, actor, "meta", `${actor.name} updated the document details`);
    await audit(actor, "proposals.update", { type: "proposal", id: p.id }, { fields: ["title", "validUntil", "recommendedTierId"] }, { tx });
  });
}

export interface DocumentSetupInput {
  docKind: DocKind;
  versionsMode: VersionsMode;
  /** 2 or 3 in multiple mode; ignored for a single version. */
  versionCount?: 2 | 3;
  includePricing: boolean;
  namingPreset: NamingPreset;
  /** Re-apply the naming preset to every version (default: only when the versions change or the preset changes). */
  applyNames?: boolean;
  /**
   * Names the manager accepted from a preview ("Use these names"), one per version after the change, smallest
   * first. Applied exactly as given (hard rules only); never re-suggested.
   */
  names?: SuggestedVersionName[];
}

export interface DocumentSetupResult {
  setup: DocumentSetup;
  /** Names of the versions removed. */
  removed: string[];
  added: number;
  /** The document's reference after the change (a type change moves it to the new type's letter). */
  reference: string;
  /** True when the drafted text was written for another setup and now blocks Mark ready until it is redrafted. */
  textOutOfDate: boolean;
}

/**
 * Change the document setup (type, versions, pricing, naming) until the client document is issued.
 *
 *  - Going to one version keeps the recommended version (else the largest), names it from its scope and gives it
 *    single-scope text where the old text was a preset's (typed text stays). Adding versions starts each new one
 *    from the default scope for its position; one version becoming two turns the full-scope version into the
 *    larger of the two (must + should), so the pair reads "must-haves, then improvements".
 *  - Names follow the chosen preset when the versions or the preset change, or `names` when given; subtitles a
 *    manager typed are kept.
 *  - A type change moves the reference to the new type's letter, updates a default title, and states validity
 *    only for a Proposal. Drafted text written for another type or other versions becomes out of date
 *    (`readinessOf` → "The text fits the current setup").
 *  - Everything is decided and written in one transaction holding the per-proposal issue lock, after re-reading
 *    the row: a document issued meanwhile is refused (its setup is fixed). Pricing changes are audited as sensitive.
 */
export async function updateDocumentSetup(actor: Actor, proposalId: string, input: DocumentSetupInput): Promise<DocumentSetupResult> {
  assertWritable(actor);
  const p0 = await assertProposalAccess(actor, proposalId, "manage");
  const locked0 = setupLockedReason(p0);
  if (locked0) throw new ConflictError(locked0);
  const { blocks } = await pinnedBlocks(p0.specVersionId);
  const groups = scopeGroups(blocks);
  const items = scopeItems(groups);
  const [proj] = await db.select({ name: projects.name, code: projects.code }).from(projects).where(eq(projects.id, p0.projectId));
  if (input.names?.length) await assertTeamTextClean(p0.projectId, { names: input.names.map((n) => `${n.name}\n${n.subtitle}`).join("\n") });

  return db.transaction(async (tx) => {
    // The same lock the client-document issue takes ("one issue at a time per proposal"), then a fresh read: a
    // document issued (or moved off draft, or re-pinned) since the checks above is refused, never changed.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`proposal-document:${p0.id}`}, 0))`);
    const [p] = await tx.select().from(proposals).where(eq(proposals.id, p0.id)).for("update");
    if (!p) throw new NotFoundError("Document not found.");
    const locked = setupLockedReason(p);
    if (locked) throw new ConflictError(locked);
    if (p.specVersionId !== p0.specVersionId) throw new ConflictError("The document moved to another baseline while you were editing. Reload and try again.");
    const tiers = await loadTiers(p.id, tx);
    const before = setupOf(p, tiers.length);
    const resolved = resolveSetup({ ...input, versionCount: input.versionsMode === "single" ? 1 : (input.versionCount ?? Math.max(2, tiers.length)) }, groups);
    // One version is always named from its scope (as in the create dialog), unless its name is the manager's own.
    const next: DocumentSetup = resolved.versionCount === 1 && resolved.namingPreset !== "custom" ? { ...resolved, namingPreset: "outcome" } : resolved;

    // Which versions stay: single keeps the recommended (else the largest); fewer keeps the recommended and the first others.
    let keep = [...tiers];
    if (next.versionCount < tiers.length) {
      const pick = tiers.find((t) => t.id === p.recommendedTierId) ?? [...tiers].sort((a, b) => b.scopeBlockIds.length - a.scopeBlockIds.length)[0];
      keep = next.versionCount === 1 ? [pick] : [...new Set([pick, ...tiers])].slice(0, next.versionCount).sort((a, b) => a.position - b.position);
    }
    const removed = tiers.filter((t) => !keep.includes(t));
    const expected = tierKeysFor(next.versionCount);
    // When versions are added, a kept version whose key is not part of the new set takes the largest missing key and
    // that key's default scope (one version, the full specification, becomes the "improvements" version of two).
    const rekey = new Map<string, TierKey>();
    if (next.versionCount > tiers.length) {
      const missing = expected.filter((k) => !keep.some((t) => t.key === k));
      for (const t of keep) if (!expected.includes(t.key as TierKey) && missing.length) rekey.set(t.id, missing.pop()!);
    }
    const keyOf = (t: ProposalTierRow) => rekey.get(t.id) ?? (t.key as TierKey);
    const addKeys: TierKey[] = [];
    for (const k of expected) {
      if (keep.length + addKeys.length >= next.versionCount) break;
      if (!keep.some((t) => keyOf(t) === k)) addKeys.push(k);
    }
    const order = (k: string) => TIER_KEYS.indexOf(k as TierKey);
    const final = [
      ...keep.map((t) => ({ id: t.id, key: keyOf(t), existing: t as ProposalTierRow | null })),
      ...addKeys.map((k) => ({ id: newId(), key: k, existing: null as ProposalTierRow | null })),
    ].sort((a, b) => order(a.key) - order(b.key));
    const scopeOfFinal = (f: (typeof final)[number]) => (f.existing && !rekey.has(f.existing.id) ? f.existing.scopeBlockIds : defaultScopeFor(f.key, items));
    const versionsChanged = removed.length > 0 || addKeys.length > 0 || rekey.size > 0;
    const single = next.versionCount === 1;
    const rename = Boolean(input.names?.length) || (input.applyNames ?? (versionsChanged || next.namingPreset !== before.namingPreset));
    const names = input.names?.length
      ? checkedNames(input.names, final.length)
      : rename
        ? engineNames(next.namingPreset, groups, final.map((f) => ({ key: f.key, scopeBlockIds: scopeOfFinal(f), currentName: f.existing?.name })))
        : null;
    const nameDup = names ? duplicateNameIssue(names.map((n) => n.name)) : null;
    if (nameDup) throw new DomainError(nameDup);

    for (const t of removed) await tx.delete(proposalTiers).where(eq(proposalTiers.id, t.id));
    for (const [i, f] of final.entries()) {
      const suggestion = names?.[i];
      if (f.existing) {
        const t = f.existing;
        const preset = TIER_PRESETS[f.key];
        const fresh = rekey.has(t.id);
        // Text a preset wrote follows the new shape (single scope, or the version's new position); typed text stays.
        const tagline = suggestion && isEngineSubtitle(t.tagline) ? suggestion.subtitle : fresh && isEngineSubtitle(t.tagline) ? preset.tagline : null;
        const summary = isPresetSummary(t.summary) && (single || fresh || versionsChanged) ? (single ? SINGLE_VERSION_TEXT.summary : preset.summary) : null;
        await tx
          .update(proposalTiers)
          .set({
            position: i,
            ...(fresh ? { key: f.key, scopeBlockIds: defaultScopeFor(f.key, items), phases: preset.phases, deliverables: preset.deliverables } : {}),
            ...(suggestion ? { name: suggestion.name.slice(0, OPTION_NAME_MAX_CHARS) } : {}),
            ...(tagline !== null ? { tagline: tagline.slice(0, 160) } : {}),
            ...(summary !== null ? { summary } : {}),
          })
          .where(eq(proposalTiers.id, t.id));
      } else {
        const preset = TIER_PRESETS[f.key];
        await tx.insert(proposalTiers).values({
          id: f.id,
          proposalId: p.id,
          position: i,
          key: f.key,
          name: (suggestion?.name ?? preset.name).slice(0, OPTION_NAME_MAX_CHARS),
          tagline: (suggestion?.subtitle || preset.tagline).slice(0, 160),
          summary: preset.summary,
          phases: preset.phases,
          deliverables: preset.deliverables,
          scopeBlockIds: defaultScopeFor(f.key, items),
          pricingRef: pricingRefForTier(f.id),
        });
      }
    }
    const recommended = final.some((f) => f.id === p.recommendedTierId) ? p.recommendedTierId : (final[Math.min(1, final.length - 1)]?.id ?? null);
    const kindChanged = before.docKind !== next.docKind;
    const reference = kindChanged ? await nextReference(tx, p.projectId, proj?.code ?? p.reference.replace(/-[A-Z]\d+$/, ""), next.docKind) : p.reference;
    const title = kindChanged && proj && p.title === defaultDocumentTitle(proj.name, before.docKind) ? defaultDocumentTitle(proj.name, next.docKind) : p.title;
    // Validity belongs to an offer: a Brief states none; a Proposal without one gets 30 days.
    const validUntil = next.docKind === "brief" ? null : (p.validUntil ?? (kindChanged ? addCalendarDays(todayIn(actor.timezone || DEFAULT_DOCUMENT_TIME_ZONE), 30) : null));
    await tx
      .update(proposals)
      .set({
        docKind: next.docKind,
        versionsMode: next.versionsMode,
        includePricing: next.includePricing,
        namingPreset: next.namingPreset,
        recommendedTierId: recommended,
        reference,
        title,
        validUntil,
        updatedBy: actor.employeeId,
        updatedAt: new Date(),
      })
      .where(eq(proposals.id, p.id));
    const narrative = await latestNarrative(p.id, tx);
    const nextKey = setupKeyOf(next.docKind, next.versionsMode, final.map((f) => f.key));
    const textOutOfDate = Boolean(narrative?.sections.setup && narrative.sections.setup !== nextKey) || Boolean(narrative && !narrative.sections.setup && (kindChanged || versionsChanged));
    const changes = [
      kindChanged ? `type to ${DOC_KIND_LABEL[next.docKind].toLowerCase()}${reference !== p.reference ? ` (reference ${p.reference} is now ${reference})` : ""}` : null,
      before.versionCount !== next.versionCount || before.versionsMode !== next.versionsMode ? (single ? "to a single version" : `to ${next.versionCount} versions`) : null,
      before.includePricing !== next.includePricing ? (next.includePricing ? "to include pricing in client copies" : "to leave pricing out of client copies") : null,
      names ? (input.names?.length ? "names to the suggested names" : `names to ${NAMING_PRESET_LABEL[next.namingPreset]}`) : null,
    ].filter(Boolean);
    // "setup.structure" marks a change of type or versions: text drafted before it (and saved before setups were
    // recorded with the text) is out of date.
    await logEvent(tx, p, actor, kindChanged || versionsChanged ? "setup.structure" : "setup", `${actor.name} changed the setup${changes.length ? `: ${changes.join("; ")}` : ""} (${setupLabel(next)})`);
    await audit(
      actor,
      "proposals.setup.update",
      { type: "proposal", id: p.id },
      { from: before, to: next, removedVersions: removed.map((t) => t.id), addedVersions: addKeys.length, renamed: Boolean(names), reference: reference !== p.reference ? { from: p.reference, to: reference } : undefined, textOutOfDate },
      { tx, sensitive: before.includePricing !== next.includePricing },
    );
    return { setup: next, removed: removed.map((t) => t.name), added: addKeys.length, reference, textOutOfDate };
  });
}

/** Suggested names for the document's versions under a preset (no save, no AI): the setup form's preview. */
export async function previewVersionNames(actor: Actor, proposalId: string, preset: NamingPreset): Promise<SuggestedVersionName[]> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  const [tiers, { blocks }] = await Promise.all([loadTiers(p.id), pinnedBlocks(p.specVersionId)]);
  return engineNames(
    preset,
    scopeGroups(blocks),
    tiers.map((t) => ({ key: t.key as TierKey, scopeBlockIds: t.scopeBlockIds, currentName: t.name })),
  );
}

// ------------------------------------------------------------------ AI version names (worker run "proposal_names")

export const NAMES_RUN_KIND = "proposal_names";

/**
 * Ask the engine (worker) for outcome-based version names drawn from each version's scope. The AI is called only
 * in the worker (provider keys never open in the web process), metered under the run. With `apply`, the worker
 * applies its names if the versions still carry the names they had when this was requested; otherwise the names
 * are only returned (`versionNamesRun`) for the manager to accept with "Use these names".
 */
export async function requestVersionNames(actor: Actor, proposalId: string, opts: { apply: boolean }): Promise<{ runId: string }> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  authorize(actor, "engine.run", undefined, "You cannot start engine runs.");
  if (setupLockedReason(p)) throw new ConflictError(setupLockedReason(p)!);
  const tiers = await loadTiers(p.id);
  if (tiers.length < 2) throw new DomainError("A single version is named from its scope. Rename it on the Versions tab if you prefer another name.");
  const run = await createRun(db, {
    projectId: p.projectId,
    kind: NAMES_RUN_KIND,
    title: `Version names: ${p.reference}`,
    requestedBy: actor.employeeId,
    input: { proposalId: p.id, apply: opts.apply, expected: tiers.map((t) => ({ id: t.id, name: t.name })) },
    steps: [{ key: "names", label: "Suggest version names" }],
  });
  await audit(actor, "proposals.names.request", { type: "proposal", id: p.id }, { runId: run.id, apply: opts.apply });
  return { runId: run.id };
}

/** State of a names run for the setup form (no prompt text, money-free). */
export async function versionNamesRun(actor: Actor, proposalId: string, runId: string): Promise<{ status: string; names: SuggestedVersionName[] | null; source: "ai" | "engine" | null; error: string | null }> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  const [r] = await db
    .select({ id: engineRuns.id, status: engineRuns.status, error: engineRuns.error, result: engineRuns.result })
    .from(engineRuns)
    .where(and(eq(engineRuns.id, runId), eq(engineRuns.kind, NAMES_RUN_KIND), sql`${engineRuns.input}->>'proposalId' = ${p.id}`))
    .limit(1);
  if (!r) throw new NotFoundError("Name suggestion not found.");
  const out = (r.result ?? {}) as { names?: SuggestedVersionName[]; source?: "ai" | "engine" };
  return { status: r.status, names: r.status === "succeeded" ? (out.names ?? null) : null, source: out.source ?? null, error: r.error };
}

/** Worker: the money-free names input for a document's current versions. */
export async function namesInputFor(proposalId: string, conn: DbOrTx = db): Promise<{ view: AudienceView<"internal", NamesInput>; tierIds: string[] }> {
  const p = await loadProposalRow(proposalId, conn);
  const [tiers, pinned] = await Promise.all([loadTiers(p.id, conn), pinnedBlocks(p.specVersionId, conn)]);
  const groups = scopeGroups(pinned.blocks);
  const ctx = await clientContext(p.projectId, conn);
  const view = asAudienceView<"internal", NamesInput>("internal", {
    clientName: ctx.clientName,
    clientIndustry: ctx.clientIndustry,
    projectName: ctx.projectName,
    docKind: setupOf(p, tiers.length).docKind,
    versions: tiers.map((t, i) => ({ promptKey: `option-${i + 1}`, scopeText: scopeText(groups, new Set(t.scopeBlockIds)), weeks: timelineWeeks(t.phases) })),
    fallback: suggestOutcomeNames(groups, tiers.map((t) => t.scopeBlockIds)),
  });
  return { view, tierIds: tiers.map((t) => t.id) };
}

/** Worker: the AI's answer checked against the hard rules (present, at most 40 characters, unique), else null. */
export function acceptedAiNames(view: AudienceView<"internal", NamesInput>, answer: { versions: { key: string; name: string; subtitle: string }[] }): SuggestedVersionName[] | null {
  const byKey = new Map(answer.versions.map((v) => [v.key, v]));
  const out = view.versions.map((v, i) => {
    const got = byKey.get(v.promptKey);
    const name = got ? sanitizeName(got.name) : "";
    return { name: name || view.fallback[i].name, subtitle: got ? sanitizeName(got.subtitle).slice(0, 160) : view.fallback[i].subtitle };
  });
  if (out.some((o) => optionNameIssue(o.name)) || duplicateNameIssue(out.map((o) => o.name))) return null;
  return out;
}

/**
 * Worker (run success transaction): apply suggested names when the run asked to and nothing changed since it was
 * requested (same versions, same names, still editable and not issued). Subtitles a manager typed are kept.
 */
export async function applyNamesFromRun(tx: DbOrTx, input: { proposalId: string; expected: { id: string; name: string }[]; names: SuggestedVersionName[] }): Promise<boolean> {
  const [p] = await tx.select().from(proposals).where(eq(proposals.id, input.proposalId)).for("update");
  if (!p || setupLockedReason(p) || p.namingPreset !== "outcome") return false;
  const tiers = await loadTiers(p.id, tx);
  if (tiers.length !== input.expected.length || tiers.length !== input.names.length) return false;
  if (tiers.some((t, i) => t.id !== input.expected[i].id || t.name !== input.expected[i].name)) return false;
  for (const [i, t] of tiers.entries()) {
    const n = input.names[i];
    await tx
      .update(proposalTiers)
      .set({ name: n.name.slice(0, OPTION_NAME_MAX_CHARS), ...(isEngineSubtitle(t.tagline) && n.subtitle ? { tagline: n.subtitle.slice(0, 160) } : {}) })
      .where(eq(proposalTiers.id, t.id));
  }
  await tx.insert(proposalEvents).values({ proposalId: p.id, kind: "names.suggested", actorId: null, summary: `The engine named the versions ${input.names.map((n) => n.name).join(", ")}` });
  await publish(tx, projectChannel(p.projectId), { type: "proposal.changed", proposalId: p.id });
  return true;
}

export interface TierInput {
  name: string;
  /** Optional one-line subtitle. */
  tagline: string;
  summary: string;
  phases: { name: string; weeks: number }[];
  deliverables: string[];
  overheadTenths: number;
  overheadNote: string;
}

async function tierOf(actor: Actor, tierId: string) {
  const [t] = await db.select().from(proposalTiers).where(eq(proposalTiers.id, tierId)).limit(1);
  if (!t) throw new NotFoundError("Version not found.");
  const p = await assertProposalAccess(actor, t.proposalId, "manage");
  assertEditable(p);
  return { t, p };
}

export async function updateTier(actor: Actor, tierId: string, input: TierInput): Promise<{ hint: string | null }> {
  const { t, p } = await tierOf(actor, tierId);
  const name = input.name.trim().replace(/\s+/g, " ");
  // The only hard checks (user decision 2026-11-24): required, 40 characters at most, unique in the document.
  // No word is refused; a name that reads like an internal code gets a soft hint back.
  const nameIssue = optionNameIssue(name);
  if (nameIssue) throw new DomainError(nameIssue, { name: [nameIssue] });
  const phases = input.phases.map((ph) => phaseSchema.parse(ph));
  if (phases.length === 0) throw new DomainError("Add at least one delivery phase.", { phases: ["Required"] });
  const deliverables = input.deliverables.map((d) => d.trim()).filter(Boolean);
  if (deliverables.length === 0) throw new DomainError("List at least one deliverable.", { deliverables: ["Required"] });
  const siblings = await db.select({ id: proposalTiers.id, name: proposalTiers.name }).from(proposalTiers).where(and(eq(proposalTiers.proposalId, p.id), ne(proposalTiers.id, t.id)));
  const dup = duplicateNameIssue([name, ...siblings.map((x) => x.name)]);
  if (dup) throw new DomainError("Another version already has that name. Give each version its own name.", { name: ["Must be unique"] });
  if (!Number.isInteger(input.overheadTenths) || input.overheadTenths < 0 || input.overheadTenths > 100_000) throw new DomainError("Overhead must be zero or more person-days.", { overheadTenths: ["Invalid"] });
  // PROP-04: option text is read by every proposals.read holder and sent to the AI.
  await assertTeamTextClean(p.projectId, {
    name,
    tagline: input.tagline,
    summary: input.summary,
    deliverables: deliverables.join("\n"),
    overheadNote: input.overheadNote,
    phases: phases.map((ph) => ph.name).join("\n"),
  });
  await db.transaction(async (tx) => {
    await tx
      .update(proposalTiers)
      .set({
        name: name.slice(0, OPTION_NAME_MAX_CHARS),
        tagline: input.tagline.trim().slice(0, 160),
        summary: input.summary.trim().slice(0, 1200),
        phases,
        deliverables: deliverables.slice(0, 20).map((d) => d.slice(0, 240)),
        overheadTenths: input.overheadTenths,
        overheadNote: input.overheadNote.trim().slice(0, 400),
      })
      .where(eq(proposalTiers.id, t.id));
    await touch(tx, p.id, actor);
    // A typed name is the manager's own: the document's naming becomes custom.
    if (name !== t.name && p.namingPreset !== "custom") await tx.update(proposals).set({ namingPreset: "custom" }).where(eq(proposals.id, p.id));
    await logEvent(tx, p, actor, "tier.updated", name !== t.name ? `${actor.name} renamed the ${t.name} version to ${name}` : `${actor.name} updated the ${name} version`);
    await audit(actor, "proposals.tier.update", { type: "proposal_tier", id: t.id }, { proposalId: p.id, renamed: name !== t.name }, { tx });
  });
  return { hint: versionNameHint(name) };
}

export async function addTier(actor: Actor, proposalId: string): Promise<{ id: string }> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const tiers = await loadTiers(p.id);
  const setup = setupOf(p, tiers.length);
  if (setup.versionsMode === "single") throw new DomainError("This document has a single version. Switch it to multiple versions in its setup to add another.");
  if (tiers.length >= MAX_TIERS) throw new DomainError(`A document has at most ${MAX_TIERS} versions.`);
  const key = nextTierKey(tiers.map((t) => t.key)) as TierKey;
  const { blocks } = await pinnedBlocks(p.specVersionId);
  const preset = TIER_PRESETS[key];
  const fixed = presetNames(setup.namingPreset, 3);
  const suggested = fixed?.[TIER_KEYS.indexOf(key)] ?? preset.name;
  const id = newId();
  await db.transaction(async (tx) => {
    await tx.insert(proposalTiers).values({
      id,
      proposalId: p.id,
      position: tiers.length,
      key,
      name: tiers.some((t) => t.name.toLowerCase() === suggested.toLowerCase()) ? `${suggested} ${tiers.length + 1}` : suggested,
      tagline: preset.tagline,
      summary: preset.summary,
      phases: preset.phases,
      deliverables: preset.deliverables,
      scopeBlockIds: defaultScopeFor(key, scopeItems(scopeGroups(blocks))),
      pricingRef: pricingRefForTier(id),
    });
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "tier.added", `${actor.name} added the ${suggested} version`);
    await audit(actor, "proposals.tier.add", { type: "proposal_tier", id }, { proposalId: p.id }, { tx });
  });
  return { id };
}

export async function removeTier(actor: Actor, tierId: string) {
  const { t, p } = await tierOf(actor, tierId);
  const tiers = await loadTiers(p.id);
  const setup = setupOf(p, tiers.length);
  const min = versionBounds(setup.versionsMode).min;
  if (tiers.length <= min) {
    throw new DomainError(
      setup.versionsMode === "single" ? "A document needs one version." : `Multiple versions means at least ${min}. To keep one, switch the document to a single version in its setup.`,
    );
  }
  await db.transaction(async (tx) => {
    await tx.delete(proposalTiers).where(eq(proposalTiers.id, t.id));
    const rest = tiers.filter((x) => x.id !== t.id);
    for (const [i, r] of rest.entries()) if (r.position !== i) await tx.update(proposalTiers).set({ position: i }).where(eq(proposalTiers.id, r.id));
    if (p.recommendedTierId === t.id) await tx.update(proposals).set({ recommendedTierId: rest[Math.min(1, rest.length - 1)]?.id ?? null }).where(eq(proposals.id, p.id));
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "tier.removed", `${actor.name} removed the ${t.name} version`);
    await audit(actor, "proposals.tier.remove", { type: "proposal_tier", id: t.id }, { proposalId: p.id }, { tx });
  });
}

/** Include or exclude requirement blocks in one tier (PROP-01: tiers are scope sets). */
export async function setTierScope(actor: Actor, tierId: string, input: { blockIds: string[]; include: boolean }) {
  const { t, p } = await tierOf(actor, tierId);
  const { blocks } = await pinnedBlocks(p.specVersionId);
  const valid = new Set(scopeItems(scopeGroups(blocks)).map((i) => i.blockId));
  const ids = [...new Set(input.blockIds)];
  if (ids.length === 0) return { size: t.scopeBlockIds.length };
  if (ids.some((id) => !valid.has(id))) throw new DomainError("Some of those requirements are not in the pinned baseline.");
  const current = new Set(t.scopeBlockIds);
  for (const id of ids) {
    if (input.include) current.add(id);
    else current.delete(id);
  }
  // keep spec order so the scope reads like the document
  const order = scopeItems(scopeGroups(blocks)).map((i) => i.blockId);
  const next = order.filter((id) => current.has(id));
  await db.transaction(async (tx) => {
    await tx.update(proposalTiers).set({ scopeBlockIds: next }).where(eq(proposalTiers.id, t.id));
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "scope", `${actor.name} ${input.include ? "added" : "removed"} ${ids.length} requirement${ids.length === 1 ? "" : "s"} ${input.include ? "to" : "from"} ${t.name}`);
  });
  return { size: next.length };
}

/** Person-day estimates per requirement (null removes the estimate). */
export async function setEstimates(actor: Actor, proposalId: string, entries: { blockId: string; effortTenths: number | null; note?: string }[]) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const { blocks } = await pinnedBlocks(p.specVersionId);
  const valid = new Set(scopeItems(scopeGroups(blocks)).map((i) => i.blockId));
  for (const e of entries) {
    if (!valid.has(e.blockId)) throw new DomainError("That requirement is not in the pinned baseline.");
    if (e.effortTenths !== null && (!Number.isInteger(e.effortTenths) || e.effortTenths < 0 || e.effortTenths > 100_000)) {
      throw new DomainError("Estimates are person-days between 0 and 10,000.", { [`effort.${e.blockId}`]: ["Invalid"] });
    }
  }
  await db.transaction(async (tx) => {
    for (const e of entries) {
      if (e.effortTenths === null) {
        await tx.delete(proposalEstimates).where(and(eq(proposalEstimates.proposalId, p.id), eq(proposalEstimates.blockId, e.blockId)));
      } else {
        await tx
          .insert(proposalEstimates)
          .values({ proposalId: p.id, blockId: e.blockId, effortTenths: e.effortTenths, note: (e.note ?? "").slice(0, 400), updatedBy: actor.employeeId })
          .onConflictDoUpdate({
            target: [proposalEstimates.proposalId, proposalEstimates.blockId],
            set: { effortTenths: e.effortTenths, ...(e.note !== undefined ? { note: e.note.slice(0, 400) } : {}), updatedBy: actor.employeeId, updatedAt: new Date() },
          });
      }
    }
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "estimates", `${actor.name} updated ${entries.length} effort estimate${entries.length === 1 ? "" : "s"}`);
  });
}

/** Set every tier's overhead to the preset percentage of its requirement estimates. */
export async function applySuggestedOverhead(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const [tiers, { map }] = await Promise.all([loadTiers(p.id), loadEstimates(p.id)]);
  await db.transaction(async (tx) => {
    for (const t of tiers) {
      const pct = TIER_PRESETS[t.key as TierKey]?.overheadPercent ?? 15;
      const req = tierEffort(t.scopeBlockIds, map, 0).requirementsTenths;
      await tx
        .update(proposalTiers)
        .set({ overheadTenths: suggestedOverhead(req, pct), overheadNote: `Project management, QA and release: ${pct}% of the requirement estimates` })
        .where(eq(proposalTiers.id, t.id));
    }
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "estimates", `${actor.name} applied the suggested delivery overhead to every tier`);
  });
}

/** Move the proposal onto the spec's current baseline, dropping requirements that no longer exist. */
export async function repinBaseline(actor: Actor, proposalId: string): Promise<{ label: string; dropped: number; added: number }> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const { baseline, version, label } = await baselineFor(p.specDocumentId);
  if (baseline.id === p.baselineId) throw new ConflictError("The proposal is already on the current baseline.");
  const [{ blocks: oldBlocks }, { blocks }] = await Promise.all([pinnedBlocks(p.specVersionId), pinnedBlocks(version.id)]);
  const items = scopeItems(scopeGroups(blocks));
  const oldIds = new Set(scopeItems(scopeGroups(oldBlocks)).map((i) => i.blockId));
  const added = items.filter((i) => !oldIds.has(i.blockId)).length;
  const tiers = await loadTiers(p.id);
  let dropped = 0;
  await db.transaction(async (tx) => {
    for (const t of tiers) {
      const r = reconcileScope(t.scopeBlockIds, items);
      dropped += r.dropped.length;
      if (r.dropped.length) await tx.update(proposalTiers).set({ scopeBlockIds: r.kept }).where(eq(proposalTiers.id, t.id));
    }
    await tx
      .update(proposals)
      .set({ baselineId: baseline.id, specVersionId: version.id, baselineLabel: label, baselineHash: version.contentHash, updatedBy: actor.employeeId })
      .where(eq(proposals.id, p.id));
    await logEvent(
      tx,
      p,
      actor,
      "repinned",
      `${actor.name} moved the proposal from ${cleanBaselineLabel(p.baselineLabel)} to ${label}${dropped ? `; ${dropped} option line${dropped === 1 ? "" : "s"} dropped` : ""}${added ? `; ${added} new requirement${added === 1 ? "" : "s"} to scope` : ""}`,
    );
    await audit(actor, "proposals.repin", { type: "proposal", id: p.id }, { from: p.baselineId, to: baseline.id, dropped, added }, { tx });
  });
  return { label, dropped, added };
}

// ------------------------------------------------------------------ status

export async function markReady(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const dto = await getProposal(actor, proposalId);
  const blocking = dto.readiness.filter((r) => r.blocking && !r.ok);
  if (blocking.length) throw new DomainError(`Not ready yet: ${blocking.map((b) => b.label.toLowerCase()).join("; ")}.`);
  await setStatus(actor, p, "ready", `${actor.name} marked the proposal ready to send`);
  // Issue the client document from the agreed content. A failure here leaves the proposal
  // ready and is reported; "Prepare client document" retries it explicitly.
  try {
    const doc = await prepareClientDocument(actor, proposalId);
    return { clientDocument: doc, issueError: null as string | null };
  } catch (err) {
    return { clientDocument: null, issueError: err instanceof Error ? err.message : "The client document could not be issued." };
  }
}

export async function reopenDraft(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  if (!["ready", "sent", "declined"].includes(p.status)) throw new ConflictError("Only a ready, sent or declined proposal can be reopened.");
  await setStatus(actor, p, "draft", `${actor.name} reopened the proposal as a draft`);
}

export async function markSent(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  if (p.status !== "ready") throw new ConflictError("Mark the proposal ready before recording it as sent.");
  // What was sent is the issued client document: make sure it exists and is current.
  const doc = await prepareClientDocument(actor, proposalId);
  await setStatus(actor, p, "sent", `${actor.name} recorded the proposal as sent to the client (${doc.label})`, { sentAt: new Date() });
  return { clientDocument: doc };
}

export async function recordDecision(actor: Actor, proposalId: string, input: { decision: "accepted" | "declined"; tierId: string | null; note: string }) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  if (p.status !== "sent") throw new ConflictError("Record the client's decision once the proposal has been sent.");
  let tierName = "";
  if (input.decision === "accepted") {
    if (!input.tierId) throw new DomainError("Choose the tier the client accepted.", { tierId: ["Required"] });
    const [t] = await db.select().from(proposalTiers).where(and(eq(proposalTiers.id, input.tierId), eq(proposalTiers.proposalId, p.id)));
    if (!t) throw new NotFoundError("Tier not found.");
    tierName = t.name;
  }
  await setStatus(
    actor,
    p,
    input.decision,
    input.decision === "accepted" ? `${actor.name} recorded that the client accepted ${tierName}` : `${actor.name} recorded that the client declined`,
    { acceptedTierId: input.decision === "accepted" ? input.tierId : null, decisionNote: input.note.trim().slice(0, 2000) || null, decidedAt: new Date() },
  );
}

export async function archiveProposal(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  if (p.status === "archived") return;
  await db.transaction(async (tx) => {
    const open = await tx.select().from(proposalReviews).where(and(eq(proposalReviews.proposalId, p.id), eq(proposalReviews.status, "assigned")));
    for (const r of open) if (r.approvalRequestId) await cancelApprovalRequest(tx, null, r.approvalRequestId);
  });
  await setStatus(actor, p, "archived", `${actor.name} archived the proposal`, { archivedAt: new Date() });
}

async function setStatus(actor: Actor, p: ProposalRow, status: ProposalStatusValue, summary: string, extra: Partial<typeof proposals.$inferInsert> = {}) {
  await db.transaction(async (tx) => {
    await tx.update(proposals).set({ status, updatedBy: actor.employeeId, ...extra }).where(eq(proposals.id, p.id));
    await logEvent(tx, p, actor, `status.${status}`, summary);
    await audit(actor, "proposals.status", { type: "proposal", id: p.id }, { from: p.status, to: status }, { tx });
  });
}

// ------------------------------------------------------------------ client document (PROP-02 → DOC-02/04)

/** DOC-PRP-{code}: the proposal reference without separators ("SH-TABL-P1" → "SHTABLP1"). */
export function documentCodeFor(reference: string): string {
  const code = reference.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return (code.length > 10 ? code.slice(-10) : code).padEnd(2, "0");
}

export interface PreparedClientDocument {
  documentId: string;
  versionId: string;
  /** "v3 · Baseline 2". */
  label: string;
  documentNumber: string;
  /** False when the agreed content had not changed since the current issue. */
  changed: boolean;
}

/**
 * Issue the client document: write the money-free proposal blocks (DOC-STYLE A3) into the
 * proposal's spec document of kind "proposal" and make them its current baseline. Allowed once
 * the content is agreed (ready, sent or accepted); idempotent when nothing changed. Exports and
 * share links then pin that version; commercial terms are added only by the pricing module.
 */
export async function prepareClientDocument(actor: Actor, proposalId: string): Promise<PreparedClientDocument> {
  assertWritable(actor);
  const p = await assertProposalAccess(actor, proposalId, "manage");
  if (!DOCUMENT_STATUSES.includes(p.status)) {
    throw new ConflictError("Mark the proposal ready first: the client document is issued from the agreed proposal.");
  }
  const dto = await getProposal(actor, proposalId);
  const kind = dto.setup.docKind;
  const noun = kind === "brief" ? "brief" : "proposal";
  if (!dto.narrative || !dto.narrative.sections.summary.trim()) throw new DomainError(`Write the ${noun} text before issuing it.`);
  if (dto.narrative.priceFlags.length) throw new DomainError(`The ${noun} text mentions prices. Remove them before issuing the client document.`);
  if (!dto.narrative.fitsSetup) throw new DomainError(`The ${noun} text was written for ${dto.narrative.writtenFor ?? "another setup"}. Redraft it, or review and save it, before issuing the client document.`);
  // The pinned specification: its document number and content hash ("Based on", DOC-STYLE D4) and its
  // client-visible risks (the proposal repeats the top three, DOC-STYLE A3 `risks_assumptions`).
  const [specDoc] = await db.select({ docCode: specDocuments.docCode }).from(specDocuments).where(eq(specDocuments.id, dto.spec.documentId)).limit(1);
  const pinned = await pinnedBlocks(dto.spec.versionId);
  // Risks whose wording trips the free-text price scanner ("monthly AI budget") stay in the spec's register only:
  // the client document never repeats prose that would need a price warning before sharing.
  const risks = pinned.blocks.flatMap((b) =>
    b.type === "risk" && b.visibility === "all" && b.text.trim() && scanForPrices([b]).length === 0 ? [{ text: b.text, mitigation: b.mitigation, likelihood: b.likelihood, impact: b.impact }] : [],
  );
  const docInput = {
    clientName: dto.clientName,
    projectName: dto.projectName,
    specTitle: dto.spec.title,
    baselineLabel: dto.spec.baselineLabel,
    specDocumentNumber: specDoc ? documentNumberFor("spec", specDoc.docCode) : undefined,
    specContentHash: dto.spec.contentHash,
    risks,
    // Validity belongs to an offer: a Brief never states one.
    validUntil: kind === "brief" ? null : dto.validUntil,
    recommendedTierId: dto.recommendedTierId,
    tiers: dto.tiers.map((t) => ({ ...t, effortTenths: t.effort.totalTenths })),
    groups: dto.groups,
    narrative: dto.narrative.sections,
    house: await (async () => {
      const kit = await activeKitRow();
      return kit ? { whyUs: kit.proposalWhyUs, deliveryCommitments: kit.proposalCommitments } : undefined;
    })(),
  };
  // A Brief is written from the pinned specification's client-visible blocks; a Proposal from the records alone.
  const blocks =
    kind === "brief"
      ? briefDocumentBlocks({ ...docInput, specBlocks: pinned.blocks.filter((b) => b.visibility === "all" && b.type !== "pricing_ref"), includePricing: dto.setup.includePricing })
      : proposalDocumentBlocks({ ...docInput, includePricing: dto.setup.includePricing });
  const docCode = documentCodeFor(p.reference);
  return db.transaction(async (tx) => {
    // one issue at a time per proposal (a double click must not create two documents)
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`proposal-document:${p.id}`}, 0))`);
    const [fresh] = await tx.select({ documentId: proposals.proposalDocumentId }).from(proposals).where(eq(proposals.id, p.id));
    const issued = await issueProposalDocument(actor, {
      documentId: fresh?.documentId ?? null,
      projectId: p.projectId,
      projectName: dto.projectName,
      clientName: dto.clientName,
      title: dto.title,
      docCode,
      summary: `Client document of ${noun} ${p.reference} (${setupLabel(dto.setup)}), scoped on ${dto.spec.title} (${dto.spec.baselineLabel}).`,
      blocks,
      note: `Issued from ${noun} ${p.reference} (${PROPOSAL_STATUS_LABEL[p.status].toLowerCase()})`,
    });
    if (fresh?.documentId !== issued.documentId) {
      await tx.update(proposals).set({ proposalDocumentId: issued.documentId }).where(eq(proposals.id, p.id));
    }
    const label = `${issued.versionLabel} · Baseline ${issued.baselineNo}`;
    if (issued.changed) {
      await logEvent(tx, p, actor, "client_document.issued", `${actor.name} issued the client document (${label})`);
      await audit(
        actor,
        "proposals.client_document.issue",
        { type: "proposal", id: p.id },
        { documentId: issued.documentId, versionId: issued.versionId, baselineNo: issued.baselineNo, docKind: kind, versions: dto.setup.versionCount, includePricing: dto.setup.includePricing },
        { tx },
      );
    }
    return { documentId: issued.documentId, versionId: issued.versionId, label, documentNumber: `${docNumberPrefix(kind)}-${docCode}`, changed: issued.changed };
  });
}

/** System lookup (no actor, ids only): the proposal whose client document is `documentId`. */
export async function proposalIdForClientDocument(documentId: string): Promise<string | null> {
  const [r] = await db.select({ id: proposals.id }).from(proposals).where(eq(proposals.proposalDocumentId, documentId)).limit(1);
  return r?.id ?? null;
}

/** The setup of a client document, as exports, share and pricing see it (money-free). */
export interface ClientDocumentSetup {
  proposalId: string;
  docKind: DocKind;
  versionsMode: VersionsMode;
  versionCount: VersionCount;
  /** Off: no client copy of this document may carry commercial terms (priced client copies are refused). */
  includePricing: boolean;
}

/**
 * System lookup (no actor, ids only): the setup of the proposals issued AS these documents (a Brief's or a
 * Proposal's client document). Documents that are not a client document are absent from the map.
 */
export async function clientDocumentSetups(documentIds: readonly string[]): Promise<Map<string, ClientDocumentSetup>> {
  const ids = [...new Set(documentIds)].filter((d) => /^[0-9a-f-]{36}$/i.test(d));
  if (!ids.length) return new Map();
  const rows = await db.select().from(proposals).where(inArray(proposals.proposalDocumentId, ids));
  if (!rows.length) return new Map();
  const counts = await db
    .select({ id: proposalTiers.proposalId, n: sql<number>`count(*)::int` })
    .from(proposalTiers)
    .where(inArray(proposalTiers.proposalId, rows.map((r) => r.id)))
    .groupBy(proposalTiers.proposalId);
  const n = new Map(counts.map((c) => [c.id, c.n]));
  // What was ISSUED decides too: the current issue's own blocks record its type and whether it left pricing out, so a
  // setup column changed after issue (it cannot be, but defence in depth) never makes an unpriced issue priceable.
  const issued = await db
    .select({ documentId: specDocuments.id, body: specVersions.body })
    .from(specDocuments)
    .innerJoin(specBaselines, eq(specBaselines.id, specDocuments.currentBaselineId))
    .innerJoin(specVersions, eq(specVersions.id, specBaselines.versionId))
    .where(inArray(specDocuments.id, rows.map((r) => r.proposalDocumentId!)));
  const facts = new Map(issued.map((i) => [i.documentId, proposalFactsOf(i.body.blocks)]));
  return new Map(
    rows.map((r) => {
      const s = setupOf(r, n.get(r.id) ?? 0);
      const f = facts.get(r.proposalDocumentId!);
      return [
        r.proposalDocumentId!,
        {
          proposalId: r.id,
          docKind: f?.docKind ?? s.docKind,
          versionsMode: s.versionsMode,
          versionCount: s.versionCount,
          includePricing: s.includePricing && (f ? f.pricingIncluded : true),
        },
      ];
    }),
  );
}

/**
 * System lookup (no actor, ids only) for the pricing canary: every proposal whose prices could
 * leak into `documentId` — proposals built on it (an SRS) or issued as it (a proposal document).
 */
export async function proposalsTouchingDocument(documentId: string): Promise<{ id: string; specDocumentId: string; tierIds: string[] }[]> {
  const rows = await db
    .select({ id: proposals.id, specDocumentId: proposals.specDocumentId })
    .from(proposals)
    .where(sql`${proposals.specDocumentId} = ${documentId} or ${proposals.proposalDocumentId} = ${documentId}`);
  if (!rows.length) return [];
  const tiers = await db.select({ id: proposalTiers.id, proposalId: proposalTiers.proposalId }).from(proposalTiers).where(inArray(proposalTiers.proposalId, rows.map((r) => r.id)));
  return rows.map((r) => ({ ...r, tierIds: tiers.filter((t) => t.proposalId === r.id).map((t) => t.id) }));
}

/** What a proposal's demos are generated from (DEMO-01 via PROP-01 scope sets). Money-free. */
export interface ProposalDemoSource {
  proposalId: string;
  projectId: string;
  reference: string;
  status: ProposalStatusValue;
  specDocumentId: string;
  specVersionId: string;
  tiers: { id: string; position: number; name: string; scopeBlockIds: string[] }[];
  groups: ScopeGroup[];
  /** Client document (for share links that embed a demo), if issued. */
  proposalDocumentId: string | null;
}

export async function proposalDemoSource(actor: Actor, proposalId: string): Promise<ProposalDemoSource> {
  const dto = await getProposal(actor, proposalId);
  const p = await loadProposalRow(dto.id);
  return {
    proposalId: dto.id,
    projectId: dto.projectId,
    reference: dto.reference,
    status: dto.status,
    specDocumentId: dto.spec.documentId,
    specVersionId: dto.spec.versionId,
    tiers: dto.tiers.map((t) => ({ id: t.id, position: t.position, name: t.name, scopeBlockIds: [...t.scopeBlockIds] })),
    groups: dto.groups,
    proposalDocumentId: p.proposalDocumentId,
  };
}

/** System read (no actor, money-free) of the current scope of proposals, for demo staleness. */
export async function proposalScopes(proposalIds: string[]): Promise<Map<string, { specVersionId: string; status: ProposalStatusValue; proposalDocumentId: string | null; tiers: { id: string; name: string; scopeBlockIds: string[] }[] }>> {
  const ids = [...new Set(proposalIds)];
  if (!ids.length) return new Map();
  const [rows, tiers] = await Promise.all([
    db.select({ id: proposals.id, specVersionId: proposals.specVersionId, status: proposals.status, proposalDocumentId: proposals.proposalDocumentId }).from(proposals).where(inArray(proposals.id, ids)),
    db.select({ id: proposalTiers.id, proposalId: proposalTiers.proposalId, name: proposalTiers.name, scopeBlockIds: proposalTiers.scopeBlockIds }).from(proposalTiers).where(inArray(proposalTiers.proposalId, ids)),
  ]);
  return new Map(
    rows.map((r) => [
      r.id,
      { specVersionId: r.specVersionId, status: r.status, proposalDocumentId: r.proposalDocumentId, tiers: tiers.filter((t) => t.proposalId === r.id).map((t) => ({ id: t.id, name: t.name, scopeBlockIds: t.scopeBlockIds })) },
    ]),
  );
}

// ------------------------------------------------------------------ narrative (PROP-02)

export async function saveNarrative(actor: Actor, proposalId: string, input: { sections: Narrative; baseVersionNo: number | null; note?: string }) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  const sections = narrativeSchema.parse({
    ...input.sections,
    assumptions: input.sections.assumptions.map((a) => a.trim()).filter(Boolean),
  });
  const tiers = await loadTiers(p.id);
  const keys = new Set(tiers.map((t) => t.key));
  sections.solutions = Object.fromEntries(Object.entries(sections.solutions).filter(([k]) => keys.has(k)));
  const flags = scanNarrativeForPrices(sections, Object.fromEntries(tiers.map((t) => [t.key, t.name])));
  await assertTeamTextClean(p.projectId, {
    summary: sections.summary,
    understanding: sections.understanding,
    solutions: Object.values(sections.solutions).join("\n\n"),
    timeline: sections.timeline,
    assumptions: sections.assumptions.join("\n"),
  });
  return db.transaction(async (tx) => {
    const [{ latest }] = await tx
      .select({ latest: max(proposalNarrativeVersions.versionNo) })
      .from(proposalNarrativeVersions)
      .where(eq(proposalNarrativeVersions.proposalId, p.id));
    if ((latest ?? null) !== input.baseVersionNo) throw new ConflictError("Someone saved a newer version of this document. Reload to see it before saving.");
    const versionNo = (latest ?? 0) + 1;
    // Saved by hand: the manager has read it against the current setup, so it is stamped with that setup.
    const [fresh] = await tx.select().from(proposals).where(eq(proposals.id, p.id));
    const freshTiers = await loadTiers(p.id, tx);
    await tx.insert(proposalNarrativeVersions).values({
      proposalId: p.id,
      versionNo,
      sections: { ...(sections as NarrativeSections), setup: currentSetupKey(fresh ?? p, freshTiers) },
      source: "manual",
      priceFlags: flags,
      note: (input.note ?? "").trim().slice(0, 300),
      createdBy: actor.employeeId,
    });
    await touch(tx, p.id, actor);
    await logEvent(tx, p, actor, "narrative.saved", `${actor.name} saved version ${versionNo} of the ${setupOf(p, freshTiers.length).docKind === "brief" ? "brief" : "proposal"} text${flags.length ? ` (${flags.length} price flag${flags.length === 1 ? "" : "s"})` : ""}`);
    await audit(actor, "proposals.narrative.save", { type: "proposal", id: p.id }, { versionNo, flags: flags.length }, { tx });
    return { versionNo, flags };
  });
}

export async function listNarrativeVersions(actor: Actor, proposalId: string): Promise<NarrativeVersionSummary[]> {
  const p = await assertProposalAccess(actor, proposalId, "read");
  const rows = await db.select().from(proposalNarrativeVersions).where(eq(proposalNarrativeVersions.proposalId, p.id)).orderBy(desc(proposalNarrativeVersions.versionNo));
  const names = await namesOf(rows.map((r) => r.createdBy));
  return rows.map((r) => ({
    versionNo: r.versionNo,
    source: r.source,
    createdAt: r.createdAt.toISOString(),
    createdByName: r.createdBy ? (names.get(r.createdBy)?.name ?? null) : null,
    flags: r.priceFlags.length,
    note: r.note,
  }));
}

export async function getNarrativeVersion(actor: Actor, proposalId: string, versionNo: number): Promise<NarrativeDTO> {
  const p = await assertProposalAccess(actor, proposalId, "read");
  const [n] = await db
    .select()
    .from(proposalNarrativeVersions)
    .where(and(eq(proposalNarrativeVersions.proposalId, p.id), eq(proposalNarrativeVersions.versionNo, versionNo)));
  if (!n) throw new NotFoundError("Version not found.");
  return narrativeDTO(n, await namesOf([n.createdBy]));
}

/** Start an engine run that drafts the narrative (worker). Returns the run id. */
export async function requestDraft(actor: Actor, proposalId: string): Promise<{ runId: string }> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  authorize(actor, "engine.run", undefined, "You cannot start engine runs.");
  const tiers = await loadTiers(p.id);
  if (tiers.some((t) => t.scopeBlockIds.length === 0)) throw new DomainError("Give every version some scope before drafting the document.");
  return db.transaction(async (tx) => {
    const [running] = await tx
      .select({ id: engineRuns.id })
      .from(engineRuns)
      .where(
        and(
          eq(engineRuns.projectId, p.projectId),
          eq(engineRuns.kind, DRAFT_RUN_KIND),
          notInArray(engineRuns.status, ["succeeded", "failed", "cancelled", "stopped_budget"]),
          sql`${engineRuns.input}->>'proposalId' = ${p.id}`,
        ),
      )
      .limit(1);
    if (running) throw new ConflictError("A draft of this document's text is already being written.");
    const run = await createRun(tx, {
      projectId: p.projectId,
      kind: DRAFT_RUN_KIND,
      title: `${setupOf(p, tiers.length).docKind === "brief" ? "Brief" : "Proposal"} text draft: ${p.reference}`,
      requestedBy: actor.employeeId,
      input: { proposalId: p.id },
      steps: [{ key: "draft", label: `Draft the ${setupOf(p, tiers.length).docKind === "brief" ? "brief" : "proposal"} text` }],
    });
    await logEvent(tx, p, actor, "narrative.draft_requested", `${actor.name} asked the engine to draft the proposal document`);
    await audit(actor, "proposals.draft.request", { type: "proposal", id: p.id }, { runId: run.id }, { tx });
    return { runId: run.id };
  });
}

/** Latest draft run state for the document page (id + status only). */
export async function latestDraftRun(actor: Actor, proposalId: string) {
  const p = await assertProposalAccess(actor, proposalId, "read");
  const [r] = await db
    .select({ id: engineRuns.id, status: engineRuns.status, error: engineRuns.error, createdAt: engineRuns.createdAt })
    .from(engineRuns)
    .where(and(eq(engineRuns.projectId, p.projectId), eq(engineRuns.kind, DRAFT_RUN_KIND), sql`${engineRuns.input}->>'proposalId' = ${p.id}`))
    .orderBy(desc(engineRuns.createdAt))
    .limit(1);
  return r ? { id: r.id, status: r.status, error: r.error, createdAt: r.createdAt.toISOString() } : null;
}

// ------------------------------------------------------------------ worker side (no actor)

/**
 * Build the redacted AI input for a draft run (worker). Spec content is the internal
 * audience view of the PINNED baseline; tiers and the comparison carry no money because
 * nothing in this module can reach the pricing store.
 */
export async function draftInputFor(proposalId: string, conn: DbOrTx = db): Promise<ProposalDraftView> {
  const p = await loadProposalRow(proposalId, conn);
  const [proj] = await conn
    .select({ name: projects.name, code: projects.code, type: projects.type, clientName: clients.name, industry: clients.industry })
    .from(projects)
    .innerJoin(clients, eq(clients.id, projects.clientId))
    .where(eq(projects.id, p.projectId));
  const [doc] = await conn.select({ title: specDocuments.title, projectName: specDocuments.projectName }).from(specDocuments).where(eq(specDocuments.id, p.specDocumentId));
  const [tiers, { map }, pinned] = await Promise.all([loadTiers(p.id, conn), loadEstimates(p.id, conn), pinnedBlocks(p.specVersionId, conn)]);
  const groups = scopeGroups(pinned.blocks);
  const tierDtos = tiers.map((t) => tierDTO(t, map));
  const setup = setupOf(p, tiers.length);
  const draftTiers: DraftTierInput[] = tierDtos.map((t, i) => ({
    key: t.key,
    promptKey: `option-${i + 1}`,
    name: t.name,
    tagline: t.tagline,
    summary: t.summary,
    weeks: t.weeks,
    phases: t.phases,
    deliverables: t.deliverables,
    effortTenths: t.effort.totalTenths,
    scopeText: scopeText(groups, new Set(t.scopeBlockIds)),
  }));
  const input: ProposalDraftInput = {
    proposalTitle: p.title,
    reference: p.reference,
    projectName: proj?.name ?? doc?.projectName ?? "",
    projectCode: proj?.code ?? "",
    projectType: proj ? PROJECT_TYPE_LABELS[proj.type] : "",
    clientName: proj?.clientName ?? "",
    clientIndustry: proj?.industry ?? null,
    specTitle: doc?.title ?? "",
    baselineLabel: cleanBaselineLabel(p.baselineLabel),
    specText: toPlainText({ title: doc?.title ?? "", blocks: pinned.blocks, versionLabel: cleanBaselineLabel(p.baselineLabel) }),
    comparisonText: comparisonText(groups, tierDtos.map((t) => ({ ...t, effortTenths: t.effort.totalTenths }))),
    docKind: setup.docKind,
    versionsMode: setup.versionsMode,
    tiers: draftTiers,
  };
  return asAudienceView("internal", input);
}

function scopeText(groups: readonly ScopeGroup[], scope: ReadonlySet<string>): string {
  const lines: string[] = [];
  for (const g of groups) {
    const items = g.items.filter((i) => scope.has(i.blockId));
    if (!items.length) continue;
    lines.push(`${g.title}${g.classification ? ` [${CLASSIFICATION_LABEL[g.classification]}]` : ""}:`);
    for (const i of items) lines.push(`- ${i.reqKey ?? ""} ${i.title} [${PRIORITY_LABEL[i.priority]}${i.classification ? `, ${CLASSIFICATION_LABEL[i.classification]}` : ""}]`.replace("-  ", "- "));
  }
  return lines.join("\n") || "(nothing selected)";
}

/** Persist an AI draft as a new narrative version (called inside the run's success transaction). */
export async function saveDraftFromRun(
  tx: DbOrTx,
  input: { proposalId: string; runId: string | null; requestedBy: string | null; model: string | null; draft: Omit<Narrative, "terms"> },
): Promise<{ versionNo: number; flags: number }> {
  const p = await loadProposalRow(input.proposalId, tx);
  const tiers = await loadTiers(p.id, tx);
  const prev = await latestNarrative(p.id, tx);
  const keys = new Set(tiers.map((t) => t.key));
  const setup = setupOf(p, tiers.length);
  const setupKey = setupKeyOf(setup.docKind, setup.versionsMode, tiers.map((t) => t.key));
  // Terms are human-authored and carried over, unless they are a house draft for another setup or the type changed
  // (a Proposal's terms never become a Brief's change control): then the house draft for this setup.
  const prevKind = prev?.sections.setup?.split("|")[0];
  const keepTerms = prev && !isDefaultTerms(prev.sections.terms) && (!prevKind || prevKind === setup.docKind);
  const sections: NarrativeSections = {
    summary: input.draft.summary.slice(0, NARRATIVE_LIMITS.summary),
    understanding: input.draft.understanding.slice(0, NARRATIVE_LIMITS.understanding),
    solutions: Object.fromEntries(Object.entries(input.draft.solutions).filter(([k]) => keys.has(k)).map(([k, v]) => [k, v.slice(0, NARRATIVE_LIMITS.solution)])),
    timeline: input.draft.timeline.slice(0, NARRATIVE_LIMITS.timeline),
    assumptions: input.draft.assumptions.slice(0, 12).map((a) => a.slice(0, NARRATIVE_LIMITS.assumption)).filter(Boolean),
    // terms are human-authored: carried from the previous version or the house template
    terms: prev && keepTerms ? prev.sections.terms : defaultTermsFor(setup.docKind, setup.versionsMode),
    setup: setupKey,
  };
  const flags = scanNarrativeForPrices(sections, Object.fromEntries(tiers.map((t) => [t.key, t.name])));
  const versionNo = (prev?.versionNo ?? 0) + 1;
  await tx.insert(proposalNarrativeVersions).values({
    proposalId: p.id,
    versionNo,
    sections: sections as NarrativeSections,
    source: "ai",
    runId: input.runId,
    model: input.model,
    priceFlags: flags,
    note: "Drafted by the requirements engine",
    createdBy: input.requestedBy,
  });
  await tx.insert(proposalEvents).values({
    proposalId: p.id,
    kind: "narrative.drafted",
    actorId: null,
    summary: `The engine drafted version ${versionNo} of the ${setup.docKind === "brief" ? "brief" : "proposal"} text${flags.length ? ` (${flags.length} passage${flags.length === 1 ? "" : "s"} flagged for prices)` : ""}`,
  });
  await publish(tx, projectChannel(p.projectId), { type: "proposal.changed", proposalId: p.id });
  return { versionNo, flags: flags.length };
}

// ------------------------------------------------------------------ reviews (PROP-05)

export async function assignReviewers(actor: Actor, proposalId: string, input: { reviewerIds: string[]; dueAt: Date; instructions?: string }) {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  assertEditable(p);
  // PROP-05: reviewers (who do not see pricing) never receive prose that mentions a price.
  const narrative = await latestNarrative(p.id);
  if (narrative?.priceFlags.length) throw new DomainError("The proposal text mentions prices. Remove them before assigning reviewers.");
  const reviewerIds = [...new Set(input.reviewerIds)];
  if (!reviewerIds.length) throw new DomainError("Choose at least one reviewer.", { reviewerIds: ["Required"] });
  if (reviewerIds.includes(actor.employeeId)) throw new DomainError("You cannot ask yourself to review.", { reviewerIds: ["Remove yourself"] });
  if (input.dueAt.getTime() < Date.now() + 60 * 60 * 1000) throw new DomainError("Set a deadline at least an hour from now.", { dueAt: ["Too soon"] });
  const people = await db.select({ id: employees.id }).from(employees).where(and(inArray(employees.id, reviewerIds), eq(employees.status, "active")));
  if (people.length !== reviewerIds.length) throw new DomainError("One of the reviewers is not an active employee.");
  const due = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: await orgTimezone() }).format(input.dueAt);
  const ids = await db.transaction(async (tx) => {
    const out: string[] = [];
    for (const reviewerId of reviewerIds) {
      const [open] = await tx
        .select({ id: proposalReviews.id })
        .from(proposalReviews)
        .where(and(eq(proposalReviews.proposalId, p.id), eq(proposalReviews.reviewerId, reviewerId), eq(proposalReviews.status, "assigned")));
      if (open) throw new ConflictError("That reviewer already has an open review of this proposal.");
      const [r] = await tx
        .insert(proposalReviews)
        .values({ proposalId: p.id, reviewerId, assignedBy: actor.employeeId, dueAt: input.dueAt, instructions: (input.instructions ?? "").trim().slice(0, 2000) })
        .returning();
      const req = await createApprovalRequest(tx, {
        type: REVIEW_APPROVAL_TYPE,
        subjectType: "proposal_review",
        subjectId: r.id,
        requesterId: actor.employeeId,
        title: `Review proposal ${p.reference}`,
        summary: `Check scope, effort and timeline per tier by ${due}.`,
        href: `/projects/${p.projectId}/proposals/${p.id}/review`,
        data: { proposalId: p.id },
        steps: [{ label: "Reviewer", approverIds: [reviewerId] }],
      });
      await tx.update(proposalReviews).set({ approvalRequestId: req.id }).where(eq(proposalReviews.id, r.id));
      out.push(r.id);
    }
    if (p.status === "draft") await tx.update(proposals).set({ status: "in_review" }).where(eq(proposals.id, p.id));
    const names = await namesOf(reviewerIds, tx);
    await logEvent(tx, p, actor, "review.assigned", `${actor.name} asked ${reviewerIds.map((id) => names.get(id)?.name).join(", ")} to review (due ${due})`);
    await audit(actor, "proposals.review.assign", { type: "proposal", id: p.id }, { reviewers: reviewerIds.length }, { tx });
    return out;
  });
  return { ids };
}

async function loadReview(actor: Actor, reviewId: string) {
  const [r] = await db.select().from(proposalReviews).where(eq(proposalReviews.id, reviewId)).limit(1);
  if (!r) throw new NotFoundError("Review not found.");
  const p = await assertProposalAccess(actor, r.proposalId, "read");
  return { r, p };
}

export async function submitReview(
  actor: Actor,
  reviewId: string,
  input: { verdict: "approved" | "changes_requested"; summary: string; tierFeedback: TierFeedback[] },
) {
  assertWritable(actor);
  const { r, p } = await loadReview(actor, reviewId);
  if (r.reviewerId !== actor.employeeId) throw new ForbiddenError("Only the assigned reviewer can submit this review.");
  if (r.status !== "assigned") throw new ConflictError("This review is already closed.");
  if (!r.approvalRequestId) throw new DomainError("This review has no approval request.");
  const summary = input.summary.trim();
  if (input.verdict === "changes_requested" && !summary) throw new DomainError("Say what needs to change.", { summary: ["Required when requesting changes"] });
  const tiers = await loadTiers(p.id);
  const ids = new Set(tiers.map((t) => t.id));
  const feedback = input.tierFeedback
    .filter((f) => ids.has(f.tierId))
    .map((f) => ({ tierId: f.tierId, effortOk: f.effortOk, timelineOk: f.timelineOk, note: f.note.trim().slice(0, 2000) }));
  await db.update(proposalReviews).set({ tierFeedback: feedback, summary: summary.slice(0, 4000) }).where(eq(proposalReviews.id, r.id));
  await decideApproval(actor, { requestId: r.approvalRequestId, decision: input.verdict === "approved" ? "approved" : "rejected", comment: summary || null });
}

/** approvals kernel hook (inside its transaction). */
export async function onReviewDecided(tx: DbOrTx, ctx: { request: ApprovalRequestRow; decision: ApprovalDecision; actor: Actor; comment: string | null }) {
  const [r] = await tx.select().from(proposalReviews).where(eq(proposalReviews.id, ctx.request.subjectId)).for("update");
  if (!r) throw new NotFoundError("Review not found.");
  if (r.status !== "assigned") throw new ConflictError("This review is already closed.");
  const verdict = ctx.decision === "approved" ? "approved" : "changes_requested";
  await tx
    .update(proposalReviews)
    .set({ status: "submitted", verdict, summary: ctx.comment ?? r.summary, submittedAt: new Date() })
    .where(eq(proposalReviews.id, r.id));
  const [p] = await tx.select().from(proposals).where(eq(proposals.id, r.proposalId));
  await logEvent(tx, p, ctx.actor, "review.submitted", `${ctx.actor.name} reviewed the proposal: ${verdict === "approved" ? "feasible as scoped" : "changes requested"}`);
  await audit(ctx.actor, "proposals.review.submit", { type: "proposal_review", id: r.id }, { verdict }, { tx });
}

export async function onReviewCancelled(tx: DbOrTx, ctx: { request: ApprovalRequestRow }) {
  await tx
    .update(proposalReviews)
    .set({ status: "cancelled" })
    .where(and(eq(proposalReviews.id, ctx.request.subjectId), eq(proposalReviews.status, "assigned")));
}

export async function cancelReview(actor: Actor, reviewId: string) {
  const [r] = await db.select().from(proposalReviews).where(eq(proposalReviews.id, reviewId)).limit(1);
  if (!r) throw new NotFoundError("Review not found.");
  const p = await assertProposalAccess(actor, r.proposalId, "manage");
  if (r.status !== "assigned") throw new ConflictError("This review is already closed.");
  await db.transaction(async (tx) => {
    // any proposal manager may cancel (not only the requester): the module checked manage access
    if (r.approvalRequestId) await cancelApprovalRequest(tx, null, r.approvalRequestId);
    await tx.update(proposalReviews).set({ status: "cancelled" }).where(eq(proposalReviews.id, r.id));
    const names = await namesOf([r.reviewerId], tx);
    await logEvent(tx, p, actor, "review.cancelled", `${actor.name} cancelled ${names.get(r.reviewerId)?.name ?? "a reviewer"}'s review`);
    await audit(actor, "proposals.review.cancel", { type: "proposal_review", id: r.id }, {}, { tx });
  });
  await notify({
    to: [r.reviewerId],
    type: "proposals.review.cancelled",
    title: `Your review of ${p.reference} is no longer needed`,
    href: `/projects/${p.projectId}/proposals`,
    entity: { type: "proposal", id: p.id },
    actorId: actor.employeeId,
  });
}

/**
 * The reviewer copy (PROP-05): proposal + pinned spec, pricing structurally absent (the
 * types carry no money and the spec blocks are the internal audience), effort visible.
 */
export async function getReviewerCopy(actor: Actor, proposalId: string): Promise<ReviewerCopyView> {
  const dto = await getProposal(actor, proposalId);
  const { blocks } = await pinnedBlocks(dto.spec.versionId);
  const mine = dto.reviews.find((r) => r.reviewerId === actor.employeeId && r.status !== "cancelled") ?? null;
  return asAudienceView("reviewer", {
    proposalId: dto.id,
    // The pricing SETTING only (a yes/no for wording); no reviewer copy ever carries a price.
    setup: { docKind: dto.setup.docKind, versionsMode: dto.setup.versionsMode, versionCount: dto.setup.versionCount, includePricing: dto.setup.includePricing },
    projectId: dto.projectId,
    reference: dto.reference,
    title: dto.title,
    clientName: dto.clientName,
    projectName: dto.projectName,
    status: dto.status,
    spec: dto.spec,
    tiers: dto.tiers,
    groups: dto.groups,
    estimates: dto.estimates,
    comparison: dto.comparison,
    // Passages flagged for prices are withheld from anyone who may not see pricing (PROP-05).
    narrative: dto.narrative ? (can(actor, "pricing.view") ? dto.narrative.sections : redactFlaggedNarrative(dto.narrative.sections)) : null,
    narrativeVersionNo: dto.narrative?.versionNo ?? null,
    specBlocks: blocks,
    review: mine,
  });
}

/** For the pricing module and exports: the money-free proposal skeleton by id (authorized read). */
export async function proposalSkeleton(actor: Actor, proposalId: string) {
  const dto = await getProposal(actor, proposalId);
  return {
    id: dto.id,
    projectId: dto.projectId,
    reference: dto.reference,
    title: dto.title,
    status: dto.status,
    recommendedTierId: dto.recommendedTierId,
    validUntil: dto.validUntil,
    setup: dto.setup,
    spec: dto.spec,
    tiers: dto.tiers,
    groups: dto.groups,
    comparison: dto.comparison,
    caps: dto.caps,
  };
}

/** Open proposals across projects for managers (dashboard). Money-free. */
export async function listActiveProposals(actor: Actor, limit = 6) {
  if (!can(actor, "proposals.manage")) return [];
  const rows = await db
    .select({ id: proposals.id, projectId: proposals.projectId, reference: proposals.reference, title: proposals.title, status: proposals.status, updatedAt: proposals.updatedAt, code: projects.code })
    .from(proposals)
    .innerJoin(projects, eq(projects.id, proposals.projectId))
    .where(inArray(proposals.status, ["draft", "in_review", "ready", "sent"]))
    .orderBy(desc(proposals.updatedAt))
    .limit(limit);
  if (!rows.length) return [];
  const tiers = await db.select({ id: proposalTiers.id, proposalId: proposalTiers.proposalId }).from(proposalTiers).where(inArray(proposalTiers.proposalId, rows.map((r) => r.id)));
  return rows.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString(), tierIds: tiers.filter((t) => t.proposalId === r.id).map((t) => t.id) }));
}

/** People a manager can ask to review: active colleagues, project members first. */
export async function listReviewerCandidates(actor: Actor, proposalId: string): Promise<{ id: string; name: string; designation: string; onProject: boolean }[]> {
  const p = await assertProposalAccess(actor, proposalId, "manage");
  const [people, members] = await Promise.all([
    db
      .select({ id: employees.id, name: employees.displayName, designation: employees.designation })
      .from(employees)
      .where(and(eq(employees.status, "active"), ne(employees.id, actor.employeeId)))
      .orderBy(asc(employees.displayName)),
    db.select({ id: projectMembers.employeeId }).from(projectMembers).where(eq(projectMembers.projectId, p.projectId)),
  ]);
  const onProject = new Set(members.map((m) => m.id));
  return people.map((x) => ({ ...x, onProject: onProject.has(x.id) })).sort((a, b) => Number(b.onProject) - Number(a.onProject));
}

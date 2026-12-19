/**
 * Client-safe proposal DTOs. Money-free by construction: no type here has a price, rate,
 * line item or milestone field (PROP-04/05). `canViewPricing` is a capability flag only.
 */
import type { AudienceView } from "@/platform/audience";
import type { Block } from "@/modules/specs/model/blocks";
import type { ProposalStatusValue, ScopeGroup, TierEffort, Narrative, ComparisonRow, DocumentSetup, NamingPreset } from "./model";

export interface TimelinePhaseDTO {
  name: string;
  weeks: number;
}

export interface TierDTO {
  id: string;
  key: string;
  position: number;
  name: string;
  /** Soft hint when the name reads like an internal code (never blocks a save); null otherwise. */
  nameHint: string | null;
  /** Optional one-line subtitle. */
  tagline: string;
  summary: string;
  phases: TimelinePhaseDTO[];
  weeks: number;
  deliverables: string[];
  scopeBlockIds: string[];
  overheadTenths: number;
  overheadNote: string;
  effort: TierEffort;
}

export interface EstimateDTO {
  effortTenths: number;
  note: string;
}

export interface NarrativeDTO {
  id: string;
  versionNo: number;
  source: "ai" | "manual";
  model: string | null;
  note: string;
  createdAt: string;
  createdByName: string | null;
  priceFlags: { section: string; excerpt: string }[];
  sections: Narrative;
  /**
   * False when the text was written for another setup (document type, single or multiple versions, or other
   * versions): it then blocks Mark ready until it is redrafted, or saved again by hand to confirm it.
   */
  fitsSetup: boolean;
  /** "Proposal · 3 versions": what the text was written for, when it no longer fits; else null. */
  writtenFor: string | null;
}

export interface NarrativeVersionSummary {
  versionNo: number;
  source: "ai" | "manual";
  createdAt: string;
  createdByName: string | null;
  flags: number;
  note: string;
}

export interface ProposalReviewDTO {
  id: string;
  reviewerId: string;
  reviewerName: string;
  reviewerDesignation: string;
  assignedByName: string;
  status: "assigned" | "submitted" | "cancelled";
  verdict: "approved" | "changes_requested" | null;
  summary: string;
  instructions: string;
  dueAt: string;
  submittedAt: string | null;
  overdue: boolean;
  tierFeedback: { tierId: string; effortOk: boolean | null; timelineOk: boolean | null; note: string }[];
}

export interface ProposalEventDTO {
  id: string;
  kind: string;
  summary: string;
  actorName: string | null;
  createdAt: string;
}

export interface SpecPin {
  documentId: string;
  title: string;
  baselineId: string;
  baselineLabel: string;
  versionId: string;
  contentHash: string;
  /** The document's current baseline, when it is newer than the pinned one. */
  newerBaselineLabel: string | null;
  stale: boolean;
}

export interface ProposalCaps {
  /** Tiers, scope, estimates, narrative, reviewers, status. */
  canManage: boolean;
  /** Issue (or re-issue) the client document: manage + the proposal is ready, sent or accepted. */
  canPrepareDocument: boolean;
  /** Content can still change (draft / in review) and the actor may manage. */
  canEdit: boolean;
  canDraft: boolean;
  /** Shows the Pricing tab link only; prices are never in this DTO. */
  canViewPricing: boolean;
  /** The actor has an open review assignment on this proposal. */
  openReviewId: string | null;
}

export interface ReadinessItem {
  id: string;
  label: string;
  ok: boolean;
  detail?: string;
  blocking: boolean;
}

/** The setup of a client document (type, versions, pricing, naming) and whether it can still change. */
export interface DocumentSetupDTO extends DocumentSetup {
  /** Fixed once the client document is issued (or while the content is agreed); the reason, else null. */
  lockedReason: string | null;
  /** The professional preset the engine suggests for this scope. */
  recommendedPreset: Exclude<NamingPreset, "outcome" | "custom" | "basic_pro_max">;
}

/** The issued client document (a spec document of kind "proposal": a Brief or a Proposal), money-free. */
export interface ClientDocumentDTO {
  documentId: string;
  /** "DOC-PRP-SHTABLP1" (proposal) or "DOC-BRF-SHTABLB1" (brief). */
  documentNumber: string;
  versionId: string;
  versionLabel: string;
  baselineNo: number;
  issuedAt: string;
  /** False when the proposal was reopened after this issue (re-issued when marked ready again). */
  current: boolean;
}

export interface ProposalDTO {
  id: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  clientName: string;
  reference: string;
  title: string;
  status: ProposalStatusValue;
  validUntil: string | null;
  /** Brief or Proposal, single or multiple versions, pricing in client copies, naming preset. */
  setup: DocumentSetupDTO;
  recommendedTierId: string | null;
  acceptedTierId: string | null;
  decisionNote: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
  spec: SpecPin;
  tiers: TierDTO[];
  groups: ScopeGroup[];
  estimates: Record<string, EstimateDTO>;
  narrative: NarrativeDTO | null;
  reviews: ProposalReviewDTO[];
  events: ProposalEventDTO[];
  comparison: ComparisonRow[];
  readiness: ReadinessItem[];
  clientDocument: ClientDocumentDTO | null;
  caps: ProposalCaps;
}

export interface ProposalListItem {
  id: string;
  reference: string;
  title: string;
  status: ProposalStatusValue;
  specTitle: string;
  baselineLabel: string;
  stale: boolean;
  setup: Pick<DocumentSetup, "docKind" | "versionsMode" | "versionCount" | "includePricing">;
  tiers: { id: string; name: string; weeks: number; effortTenths: number }[];
  openReviews: number;
  createdByName: string;
  updatedAt: string;
}

export interface MyProposalReview {
  reviewId: string;
  proposalId: string;
  projectId: string;
  projectCode: string;
  title: string;
  dueAt: string;
  overdue: boolean;
}

/** Everything a dev reviewer receives: proposal + spec, pricing structurally absent, effort visible. */
export interface ReviewerCopy {
  proposalId: string;
  /** Brief or Proposal and its versions; reviewer copies never carry pricing, whatever `includePricing` says. */
  setup: Pick<DocumentSetup, "docKind" | "versionsMode" | "versionCount" | "includePricing">;
  projectId: string;
  reference: string;
  title: string;
  clientName: string;
  projectName: string;
  status: ProposalStatusValue;
  spec: SpecPin;
  tiers: TierDTO[];
  groups: ScopeGroup[];
  estimates: Record<string, EstimateDTO>;
  comparison: ComparisonRow[];
  narrative: Narrative | null;
  narrativeVersionNo: number | null;
  /** The pinned baseline with pricing placeholders removed (internal audience). */
  specBlocks: Block[];
  review: ProposalReviewDTO | null;
}

export type ReviewerCopyView = AudienceView<"reviewer", ReviewerCopy>;

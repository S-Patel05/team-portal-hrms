/**
 * Client-safe DTOs returned by the specs service. Explicit view models only (PITFALLS B4):
 * never raw rows, never pricing amounts. `priceImpactRef` is present ONLY when the actor
 * holds `pricing.view`.
 */
import type { Block } from "./blocks";
import type { GateReport } from "./gates";
import type { DiffStats, RequirementChange } from "./diff";

export type SpecDocKind = "srs" | "proposal" | "blueprint";
export type VersionState = "saved" | "baselined" | "superseded";
export type CrStatus = "proposed" | "in_progress" | "submitted" | "approved" | "rejected" | "withdrawn";
export type ReviewStatus = "assigned" | "in_progress" | "submitted" | "cancelled";

export interface SpecCapabilities {
  canEdit: boolean;
  canBaseline: boolean;
  canAssignReview: boolean;
  canRequestChange: boolean;
  canApproveChange: boolean;
  canComment: boolean;
  canViewPricing: boolean;
  canManageMembers: boolean;
}

export interface BaselineRef {
  id: string;
  number: number;
  label: string;
  versionId: string;
  versionNo: number;
  approvedAt: string;
  approvedByName: string;
  contentHash: string;
}

export interface ActiveCrRef {
  id: string;
  key: string;
  title: string;
  status: CrStatus;
}

export interface SpecDocumentSummary {
  id: string;
  projectId: string;
  projectName: string;
  clientName: string | null;
  docCode: string;
  kind: SpecDocKind;
  title: string;
  summary: string;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
  ownerId: string;
  createdByName: string;
  latestVersionNo: number;
  currentBaseline: BaselineRef | null;
  activeCr: ActiveCrRef | null;
  draftUpdatedAt: string | null;
  openReviews: number;
}

export interface DraftState {
  rev: number;
  contentHash: string;
  updatedAt: string;
  updatedByName: string | null;
  baseVersionId: string | null;
  baseVersionLabel: string | null;
  editable: boolean;
  /** Why the draft cannot be edited (baselined without an active change request, etc.). */
  lockReason: string | null;
  changeRequest: ActiveCrRef | null;
  /** Draft differs from the latest saved version. */
  hasUnsavedChanges: boolean;
}

export interface VersionSummary {
  id: string;
  versionNo: number;
  label: string;
  note: string;
  state: VersionState;
  contentHash: string;
  createdAt: string;
  createdByName: string;
  baselineNo: number | null;
  baselinedAt: string | null;
  baselinedByName: string | null;
  changeRequestKey: string | null;
  parentVersionLabel: string | null;
  blockCount: number;
}

export interface LoadedSpec {
  document: SpecDocumentSummary;
  capabilities: SpecCapabilities;
  /** "draft" or a version id. */
  viewing: { kind: "draft"; label: string } | { kind: "version"; version: VersionSummary; label: string };
  /** Audience-filtered blocks (pricing_ref removed without pricing.view). */
  blocks: Block[];
  draft: DraftState;
  gates: GateReport;
}

export interface CommentDTO {
  id: string;
  blockId: string;
  threadId: string | null;
  authorId: string;
  authorName: string;
  body: string;
  quote: string;
  createdAt: string;
  editedAt: string | null;
  createdOnLabel: string;
  mine: boolean;
}

export interface ThreadDTO {
  id: string;
  blockId: string;
  blockLabel: string;
  root: CommentDTO;
  replies: CommentDTO[];
  resolved: boolean;
  resolvedAt: string | null;
  resolvedByName: string | null;
  resolvedOnLabel: string | null;
  /** The anchored block's text changed since the thread was opened. */
  outdated: boolean;
  /** The anchored block no longer exists in the version being viewed. */
  orphaned: boolean;
}

export interface ReviewMarkDTO {
  sectionBlockId: string;
  status: "ok" | "issue";
  requirementFit: boolean | null;
  feasible: boolean | null;
  note: string;
}

export interface ReviewAssignmentDTO {
  id: string;
  documentId: string;
  projectId: string;
  documentTitle: string;
  projectName: string;
  versionId: string;
  versionLabel: string;
  reviewerId: string;
  reviewerName: string;
  assignedByName: string;
  dueAt: string;
  overdue: boolean;
  instructions: string;
  status: ReviewStatus;
  verdict: "approved" | "changes_requested" | null;
  summary: string;
  submittedAt: string | null;
  createdAt: string;
  approvalRequestId: string | null;
  marks: ReviewMarkDTO[];
  sectionCount: number;
  issueCount: number;
}

export interface ChangeRequestDTO {
  id: string;
  documentId: string;
  key: string;
  number: number;
  title: string;
  whatChanged: string;
  why: string;
  requestedBySource: "client" | "internal";
  requestedByName: string;
  raisedByName: string;
  scopeImpact: "none" | "minor" | "moderate" | "major";
  scopeImpactNote: string;
  timelineImpactDays: number;
  timelineImpactNote: string;
  /** Present only for actors with pricing.view. */
  priceImpactRef?: string | null;
  status: CrStatus;
  baseBaselineLabel: string | null;
  targetVersionLabel: string | null;
  targetVersionId: string | null;
  resultBaselineLabel: string | null;
  diffStats: DiffStats | null;
  requirementChanges: RequirementChange[];
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  approvalRequestId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DriftEventDTO {
  id: string;
  kind: string;
  summary: string;
  actorName: string | null;
  createdAt: string;
  changeRequestKey: string | null;
  changeRequestId: string | null;
  versionLabel: string | null;
  versionId: string | null;
  baselineLabel: string | null;
  stats: (Partial<DiffStats> & { requirementChanges?: number }) | null;
}

export interface MemberDTO {
  employeeId: string;
  name: string;
  designation: string;
  role: "editor" | "viewer";
}

export interface PersonOption {
  id: string;
  name: string;
  designation: string;
}

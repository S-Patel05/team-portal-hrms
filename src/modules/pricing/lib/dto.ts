/**
 * Priced DTOs (manager audience). Only the pricing module mints these, and only for actors
 * holding `pricing.view` (client audience additionally needs `pricing.share_external`).
 */
import type { AudienceView } from "@/platform/audience";
import type { Currency } from "@/platform/money";
import type { ComparisonRow, ScopeGroup, TierEffort } from "@/modules/proposals/model";
import type { LineUnit } from "./calc";
import type { CommercialTermsInput } from "./terms";

export interface PricedLine {
  id: string;
  kind: "fee" | "discount";
  label: string;
  description: string;
  quantityHundredths: number;
  unit: LineUnit;
  unitMinor: number;
  amountMinor: number;
}

export interface PricedMilestone {
  id: string;
  label: string;
  trigger: string;
  percentBp: number;
  amountMinor: number;
}

export interface TierPricing {
  tierId: string;
  tierKey: string;
  tierName: string;
  tagline: string;
  weeks: number;
  effortTenths: number;
  effort: TierEffort;
  deliverables: string[];
  pricingRef: string;
  priced: boolean;
  currency: Currency;
  note: string;
  lines: PricedLine[];
  milestones: PricedMilestone[];
  totalMinor: number;
  revision: number;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface CrImpact {
  changeRequestId: string;
  key: string;
  title: string;
  status: string;
  pricingRef: string;
  deltaMinor: number | null;
  currency: Currency;
  note: string;
  updatedAt: string | null;
}

export interface PriceHistoryItem {
  id: string;
  at: string;
  actorName: string;
  kind: string;
  label: string;
  totalMinor: number | null;
  currency: Currency;
}

export interface ProposalPricing {
  proposalId: string;
  projectId: string;
  reference: string;
  title: string;
  status: string;
  recommendedTierId: string | null;
  /** ISO date (yyyy-mm-dd) the proposal, and so its prices, are valid until. */
  validUntil: string | null;
  /** Prices can change until the proposal is sent (reopen to change after that). */
  editable: boolean;
  canEdit: boolean;
  tiers: TierPricing[];
  groups: ScopeGroup[];
  comparison: ComparisonRow[];
  crImpacts: CrImpact[];
  specDocumentId: string;
  history: PriceHistoryItem[];
  /** Proposal-level commercial terms (add-ons, support, inclusions, client costs, payment terms, validity). */
  terms: CommercialTermsView;
}

/** The saved commercial terms of a proposal plus their revision (0 = never saved). */
export interface CommercialTermsView extends CommercialTermsInput {
  revision: number;
  updatedAt: string | null;
  updatedByName: string | null;
}

export type ManagerPricingView = AudienceView<"manager", ProposalPricing>;

/** Client-facing priced summary (PROP-06 / EXPORTS): no internal notes, history or rates breakdown notes. */
export interface ClientPricedProposal {
  proposalId: string;
  reference: string;
  title: string;
  recommendedTierId: string | null;
  validUntil: string | null;
  tiers: {
    tierId: string;
    tierName: string;
    currency: Currency;
    totalMinor: number;
    lines: { label: string; description: string; amountMinor: number }[];
    milestones: { label: string; trigger: string; percentBp: number; amountMinor: number }[];
  }[];
  /** Proposal-level commercial terms without the internal note. Null when never saved. */
  terms: Omit<CommercialTermsInput, "note"> | null;
}

export type ClientPricedView = AudienceView<"client", ClientPricedProposal>;

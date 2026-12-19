import "server-only";

/**
 * Public pricing API for EXPORTS / SHARE (PROP-06). ESLint lets only `src/modules/exports/**`
 * and `src/modules/share/**` import this file. Every function that returns prices authorizes
 * from the ACTOR (never a caller flag) and audits every call:
 *  - `pricedProposalForManager`: `pricing.view`, manager audience (internal priced copy).
 *  - `pricedProposalForClient`: `pricing.view` + `pricing.share_external`, client audience
 *    without internal notes or history (audited `pricing.share_external.use`).
 *  - `commercialSectionFor`: the commercial-terms section of a proposal's client document for
 *    the `manager` / `client_priced` audience (one of the two functions above, mapped onto
 *    the exports `CommercialSection`); null for an SRS or an unpriced proposal.
 * Everyone else gets NOT_FOUND / FORBIDDEN: build a redacted copy from the proposals module.
 *
 * `pricingCanaries` is the PROP-04 release-gate input: the strings every pricing amount that
 * could leak into a document would print as. Callers use them only to prove ABSENCE in
 * non-priced output (exports, share snapshots, demos) and never render them.
 */
export { commercialSectionFor, pricedProposalForClient, pricedProposalForManager, pricingCanaries } from "./service";
export type { ClientPricedProposal, ClientPricedView, ManagerPricingView, ProposalPricing, TierPricing } from "./lib/dto";

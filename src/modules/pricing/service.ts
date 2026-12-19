import "server-only";
import { and, asc, desc, eq, inArray, or } from "drizzle-orm";
import { pricingDb } from "@/platform/db/pricing-client";
import { db } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import { assertWritable, can } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { asAudienceView } from "@/platform/audience";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { isCoreCurrency, type Currency } from "@/platform/money";
import { employees } from "@/modules/org/schema";
import { clientDocumentSetups, proposalIdForClientDocument, proposalSkeleton, proposalsTouchingDocument } from "@/modules/proposals/service";
import { pricingNeedleStrings, type CommercialSection } from "@/modules/exports/model";
import { listChangeRequests } from "@/modules/specs/service";
import {
  addonPrices,
  clientCostEstimates,
  commercialTerms,
  crPriceImpacts,
  inclusions,
  paymentMilestones,
  priceEvents,
  priceLineItems,
  priceValidity,
  supportInclusions,
  supportRates,
  tierPrices,
} from "./schema";
import { EMPTY_TERMS, validateTerms, type AddonUnit, type ClientCostCadence, type CommercialTermsInput, type SupportUnit } from "./lib/terms";
import { lineAmount, milestoneAmounts, tierTotal, validateSheet, type LineInput, type LineUnit, type MilestoneInput } from "./lib/calc";
import type { ClientPricedView, CommercialTermsView, CrImpact, ManagerPricingView, PriceHistoryItem, ProposalPricing, TierPricing } from "./lib/dto";

/**
 * Pricing store (PROP-03). The ONLY code that reads or writes the `pricing` schema, through
 * the separate pricing pool. Every function requires `pricing.view` (writes also need
 * `proposals.manage`), audits sensitive reads BEFORE returning data (fail-closed), and never
 * writes an amount to the main audit log, notifications, realtime events or logs.
 *
 * Writes are two-step across pools: the pricing transaction stays open while the audit row
 * is written to the main database, so a failed audit rolls the price change back.
 */

const PRICE_EDITABLE = new Set(["draft", "in_review", "ready"]);

async function requirePricing(actor: Actor, action: string, entity: { type: string; id?: string | null }) {
  if (!can(actor, "pricing.view")) {
    await audit(actor, action, entity, {}, { outcome: "denied", sensitive: true }).catch(() => undefined);
    // not-found semantics: actors without pricing.view cannot learn whether prices exist
    throw new NotFoundError("Not found.");
  }
}

async function namesOf(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = [...new Set(ids.filter((x): x is string => Boolean(x)))];
  if (!list.length) return new Map();
  const rows = await db.select({ id: employees.id, name: employees.displayName }).from(employees).where(inArray(employees.id, list));
  return new Map(rows.map((r) => [r.id, r.name]));
}

type Skeleton = Awaited<ReturnType<typeof proposalSkeleton>>;

const termsRef = (proposalId: string) => `pricing:proposal:${proposalId}`;

/** The proposal-level commercial tables (DOC-STYLE C2) as one editable set. Revision 0 = never saved. */
async function loadTerms(proposalIds: readonly string[]): Promise<Map<string, CommercialTermsView>> {
  if (!proposalIds.length) return new Map();
  const ids = [...proposalIds];
  const [heads, validity, support, addons, rates, incl, costs] = await Promise.all([
    pricingDb.select().from(commercialTerms).where(inArray(commercialTerms.proposalId, ids)),
    pricingDb.select().from(priceValidity).where(inArray(priceValidity.proposalId, ids)),
    pricingDb.select().from(supportInclusions).where(inArray(supportInclusions.proposalId, ids)),
    pricingDb.select().from(addonPrices).where(inArray(addonPrices.proposalId, ids)).orderBy(asc(addonPrices.position)),
    pricingDb.select().from(supportRates).where(inArray(supportRates.proposalId, ids)).orderBy(asc(supportRates.position)),
    pricingDb.select().from(inclusions).where(inArray(inclusions.proposalId, ids)).orderBy(asc(inclusions.position)),
    pricingDb.select().from(clientCostEstimates).where(inArray(clientCostEstimates.proposalId, ids)).orderBy(asc(clientCostEstimates.position)),
  ]);
  const names = await namesOf(heads.map((h) => h.updatedBy));
  const out = new Map<string, CommercialTermsView>();
  for (const id of ids) {
    const head = heads.find((h) => h.proposalId === id);
    if (!head) {
      out.set(id, { ...EMPTY_TERMS, revision: 0, updatedAt: null, updatedByName: null });
      continue;
    }
    const v = validity.find((x) => x.proposalId === id);
    const s = support.find((x) => x.proposalId === id);
    out.set(id, {
      currency: head.currency,
      note: head.note,
      paymentDueDays: head.paymentDueDays,
      latePaymentSuspendDays: head.latePaymentSuspendDays,
      depositNonRefundable: head.depositNonRefundable,
      delayPenaltyPerDayMinor: head.delayPenaltyPerDayMinor,
      delayPenaltyCapBp: head.delayPenaltyCapBp,
      pricesValidUntil: v?.validUntil ?? null,
      addonValidityMonths: v?.addonValidityMonths ?? null,
      freeSupportDays: s?.freePeriodDays ?? null,
      freeFixHundredthHours: s?.freeFixHundredthHours ?? null,
      addons: addons.filter((a) => a.proposalId === id).map((a) => ({ label: a.label, description: a.description, amountMinor: a.amountMinor, unit: a.unit as AddonUnit })),
      supportRates: rates.filter((r) => r.proposalId === id).map((r) => ({ service: r.service, response: r.response, rateMinor: r.rateMinor, unit: r.unit as SupportUnit })),
      included: incl.filter((x) => x.proposalId === id && x.kind === "included").map((x) => x.text),
      excluded: incl.filter((x) => x.proposalId === id && x.kind === "excluded").map((x) => x.text),
      clientCosts: costs.filter((c) => c.proposalId === id).map((c) => ({ item: c.item, amountMinor: c.amountMinor, costNote: c.costNote, cadence: c.cadence as ClientCostCadence })),
      revision: head.revision,
      updatedAt: head.updatedAt.toISOString(),
      updatedByName: head.updatedBy ? (names.get(head.updatedBy) ?? null) : null,
    });
  }
  return out;
}

async function loadPricing(actor: Actor, sk: Skeleton): Promise<ProposalPricing> {
  const proposalId = sk.id;
  const refs = sk.tiers.map((t) => `pricing:tier:${t.id}`);
  const [sheets, lines, milestones, history, termsById] = await Promise.all([
    refs.length ? pricingDb.select().from(tierPrices).where(inArray(tierPrices.pricingRef, refs)) : [],
    refs.length ? pricingDb.select().from(priceLineItems).where(inArray(priceLineItems.pricingRef, refs)).orderBy(asc(priceLineItems.position)) : [],
    refs.length ? pricingDb.select().from(paymentMilestones).where(inArray(paymentMilestones.pricingRef, refs)).orderBy(asc(paymentMilestones.position)) : [],
    pricingDb.select().from(priceEvents).where(eq(priceEvents.proposalId, proposalId)).orderBy(desc(priceEvents.createdAt)).limit(30),
    loadTerms([proposalId]),
  ]);
  const names = await namesOf(sheets.map((s) => s.updatedBy));
  const tiers: TierPricing[] = sk.tiers.map((t) => {
    const ref = `pricing:tier:${t.id}`;
    const sheet = sheets.find((s) => s.pricingRef === ref);
    const currency = (sheet && isCoreCurrency(sheet.currency) ? sheet.currency : "USD") as Currency;
    const myLines = lines.filter((l) => l.pricingRef === ref);
    const total = tierTotal(myLines.map((l) => ({ kind: l.kind, quantityHundredths: l.quantityHundredths, unitMinor: l.unitMinor })));
    const myMs = milestones.filter((m) => m.pricingRef === ref);
    const amounts = milestoneAmounts(total, currency, myMs.map((m) => m.percentBp));
    return {
      tierId: t.id,
      tierKey: t.key,
      tierName: t.name,
      tagline: t.tagline,
      weeks: t.weeks,
      effortTenths: t.effort.totalTenths,
      effort: t.effort,
      deliverables: t.deliverables,
      pricingRef: ref,
      priced: Boolean(sheet) && myLines.length > 0,
      currency,
      note: sheet?.note ?? "",
      lines: myLines.map((l) => ({
        id: l.id,
        kind: l.kind,
        label: l.label,
        description: l.description,
        quantityHundredths: l.quantityHundredths,
        unit: l.unit as LineUnit,
        unitMinor: l.unitMinor,
        amountMinor: l.amountMinor,
      })),
      milestones: myMs.map((m, i) => ({ id: m.id, label: m.label, trigger: m.trigger, percentBp: m.percentBp, amountMinor: amounts[i] ?? 0 })),
      totalMinor: total,
      revision: sheet?.revision ?? 0,
      updatedAt: sheet?.updatedAt.toISOString() ?? null,
      updatedByName: sheet?.updatedBy ? (names.get(sheet.updatedBy) ?? null) : null,
    };
  });

  // change-request price impacts on the proposal's spec (refs come from SPECS, amounts from here)
  const crs = (await listChangeRequests(actor, sk.spec.documentId)).filter((c) => c.priceImpactRef);
  const impacts = crs.length
    ? await pricingDb.select().from(crPriceImpacts).where(inArray(crPriceImpacts.pricingRef, crs.map((c) => c.priceImpactRef!)))
    : [];
  const crImpacts: CrImpact[] = crs.map((c) => {
    const row = impacts.find((i) => i.pricingRef === c.priceImpactRef);
    return {
      changeRequestId: c.id,
      key: c.key,
      title: c.title,
      status: c.status,
      pricingRef: c.priceImpactRef!,
      deltaMinor: row?.deltaMinor ?? null,
      currency: (row && isCoreCurrency(row.currency) ? row.currency : "USD") as Currency,
      note: row?.note ?? "",
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
  const tierName = new Map(sk.tiers.map((t) => [`pricing:tier:${t.id}`, t.name]));
  const crLabel = new Map(crs.map((c) => [c.priceImpactRef!, c.key]));
  const historyItems: PriceHistoryItem[] = history.map((h) => ({
    id: h.id,
    at: h.createdAt.toISOString(),
    actorName: h.actorName,
    kind: h.kind,
    label: tierName.get(h.pricingRef) ?? crLabel.get(h.pricingRef) ?? (h.pricingRef === termsRef(proposalId) ? "the commercial terms" : "Removed tier"),
    totalMinor: typeof h.snapshot.totalMinor === "number" ? h.snapshot.totalMinor : typeof h.snapshot.deltaMinor === "number" ? h.snapshot.deltaMinor : null,
    currency: (isCoreCurrency(h.snapshot.currency) ? h.snapshot.currency : "USD") as Currency,
  }));

  return {
    proposalId: sk.id,
    projectId: sk.projectId,
    reference: sk.reference,
    title: sk.title,
    status: sk.status,
    recommendedTierId: sk.recommendedTierId,
    validUntil: sk.validUntil,
    editable: PRICE_EDITABLE.has(sk.status),
    canEdit: PRICE_EDITABLE.has(sk.status) && can(actor, "proposals.manage") && !actor.readOnly,
    tiers,
    groups: sk.groups,
    comparison: sk.comparison,
    crImpacts,
    specDocumentId: sk.spec.documentId,
    history: historyItems,
    terms: termsById.get(proposalId) ?? { ...EMPTY_TERMS, revision: 0, updatedAt: null, updatedByName: null },
  };
}

/** Manager audience: the priced proposal. Audited as a sensitive read before data is returned. */
export async function getProposalPricing(actor: Actor, proposalId: string): Promise<ManagerPricingView> {
  await requirePricing(actor, "pricing.view", { type: "proposal", id: proposalId });
  const sk = await proposalSkeleton(actor, proposalId); // proposal read access (404 otherwise)
  await auditRead(actor, "pricing.view", { type: "proposal", id: proposalId });
  return asAudienceView("manager", await loadPricing(actor, sk));
}

/** Alias for EXPORTS: manager-audience priced proposal (same checks and audit). */
export const pricedProposalForManager = getProposalPricing;

/**
 * Client audience WITH prices (PROP-06): only for `pricing.share_external` holders, audited
 * every time. EXPORTS / SHARE call this when a manager explicitly chooses a priced copy.
 */
export async function pricedProposalForClient(actor: Actor, proposalId: string): Promise<ClientPricedView> {
  await requirePricing(actor, "pricing.share_external.use", { type: "proposal", id: proposalId });
  if (!can(actor, "pricing.share_external")) {
    await audit(actor, "pricing.share_external.use", { type: "proposal", id: proposalId }, {}, { outcome: "denied", sensitive: true }).catch(() => undefined);
    throw new ForbiddenError("Sharing prices outside the company needs the pricing.share_external permission.");
  }
  const sk = await proposalSkeleton(actor, proposalId);
  await audit(actor, "pricing.share_external.use", { type: "proposal", id: proposalId }, {}, { sensitive: true });
  const p = await loadPricing(actor, sk);
  return asAudienceView("client", {
    proposalId: p.proposalId,
    reference: p.reference,
    title: p.title,
    recommendedTierId: p.recommendedTierId,
    validUntil: p.validUntil,
    tiers: p.tiers
      .filter((t) => t.priced)
      .map((t) => ({
        tierId: t.tierId,
        tierName: t.tierName,
        currency: t.currency,
        totalMinor: t.totalMinor,
        lines: t.lines.map((l) => ({ label: l.label, description: l.description, amountMinor: l.amountMinor })),
        milestones: t.milestones.map((m) => ({ label: m.label, trigger: m.trigger, percentBp: m.percentBp, amountMinor: m.amountMinor })),
      })),
    terms: p.terms.revision > 0 ? clientTerms(p.terms) : null,
  });
}

/** The client-visible part of the commercial terms (the internal note never leaves). */
function clientTerms(t: CommercialTermsView): Omit<CommercialTermsInput, "note"> {
  return {
    currency: t.currency,
    paymentDueDays: t.paymentDueDays,
    latePaymentSuspendDays: t.latePaymentSuspendDays,
    depositNonRefundable: t.depositNonRefundable,
    delayPenaltyPerDayMinor: t.delayPenaltyPerDayMinor,
    delayPenaltyCapBp: t.delayPenaltyCapBp,
    pricesValidUntil: t.pricesValidUntil,
    addonValidityMonths: t.addonValidityMonths,
    freeSupportDays: t.freeSupportDays,
    freeFixHundredthHours: t.freeFixHundredthHours,
    addons: t.addons,
    supportRates: t.supportRates,
    included: t.included,
    excluded: t.excluded,
    clientCosts: t.clientCosts,
  };
}

// ------------------------------------------------------------------ EXPORTS / SHARE (PROP-06) and the canary (PROP-04)

/**
 * The commercial-terms section of a proposal's client document, for an ALREADY-AUTHORIZED
 * priced audience (EXPORTS / SHARE call this through `exports/commercial.ts`):
 *  - `manager`       → `pricing.view` (internal priced copy; audited as a pricing read);
 *  - `client_priced` → `pricing.view` + `pricing.share_external` (audited share_external.use).
 * Returns null for documents that are not a proposal's client document (an SRS never carries
 * commercial terms, DOC-STYLE A2/C) and when no option is priced yet. Internal notes, history
 * and unpriced options never leave. One currency per document (mixed currencies are refused).
 */
export async function commercialSectionFor(actor: Actor, input: { documentId: string; versionId: string | null; audience?: string }): Promise<CommercialSection | null> {
  if (input.audience && input.audience !== "manager" && input.audience !== "client_priced") return null;
  const proposalId = await proposalIdForClientDocument(input.documentId);
  if (!proposalId) return null;
  // Document setup (user decision 2026-11-24): a document set to leave pricing out never gets a priced CLIENT copy.
  // `clientDocumentSetups` also reads what was ISSUED, so a document issued without pricing stays unpriced. The
  // manager copy (internal, pricing.view) still shows the prices set for it.
  const setup = (await clientDocumentSetups([input.documentId])).get(input.documentId);
  if (input.audience === "client_priced") {
    if (setup && !setup.includePricing) {
      await audit(actor, "pricing.share_external.use", { type: "proposal", id: proposalId }, { reason: "pricing_excluded" }, { outcome: "denied", sensitive: true }).catch(() => undefined);
      const noun = setup.docKind === "brief" ? "brief" : "proposal";
      throw new DomainError(
        `This ${noun} was issued without pricing, so its client copies carry no commercial terms. Make a client copy without commercial terms, or create a new client document with pricing included.`,
      );
    }
  }
  const view =
    input.audience === "client_priced"
      ? await pricedProposalForClient(actor, proposalId)
      : await getProposalPricing(actor, proposalId).then((m) => ({
          ...m,
          tiers: m.tiers.filter((t) => t.priced).map((t) => ({ tierId: t.tierId, tierName: t.tierName, currency: t.currency, totalMinor: t.totalMinor, lines: t.lines, milestones: t.milestones })),
          terms: m.terms.revision > 0 ? clientTerms(m.terms) : null,
        }));
  const tiers = view.tiers;
  if (!tiers.length) return null;
  const currencies = [...new Set([...tiers.map((t) => t.currency), ...(view.terms && hasTermAmounts(view.terms) ? [view.terms.currency] : [])])];
  if (currencies.length > 1) throw new DomainError(`The options and commercial terms are priced in different currencies (${currencies.join(", ")}). Use one currency before issuing commercial terms.`);
  const many = tiers.length > 1;
  // A recommendation exists only in a Proposal with several versions (DOC-STYLE A3/A3b: one version has nothing to
  // choose between, and a Brief makes no recommendation).
  const recommends = many && (setup?.docKind ?? "proposal") === "proposal" && (setup?.versionsMode ?? "multiple") === "multiple";
  const t = view.terms;
  return {
    currency: currencies[0],
    options: tiers.map((t) => ({
      name: t.tierName,
      recommended: recommends && t.tierId === view.recommendedTierId,
      lines: t.lines.map((l) => ({ label: l.label, amountMinor: l.amountMinor })),
      totalMinor: t.totalMinor,
    })),
    milestones: tiers.flatMap((tier) => tier.milestones.map((m) => ({ label: many ? `${tier.tierName}: ${m.label}` : m.label, trigger: m.trigger, percent: m.percentBp / 100 }))),
    addons: t ? t.addons.map((a) => ({ label: a.label, description: a.description, amountMinor: a.amountMinor, unit: a.unit })) : [],
    support: t && (t.freeSupportDays || t.freeFixHundredthHours || t.supportRates.length) ? { freePeriodDays: t.freeSupportDays, freeFixHundredthHours: t.freeFixHundredthHours, rates: t.supportRates.map((r) => ({ service: r.service, response: r.response, amountMinor: r.rateMinor, unit: r.unit })) } : null,
    inclusions: t ? { included: t.included, excluded: t.excluded } : { included: [], excluded: [] },
    clientCosts: t ? t.clientCosts.map((c) => ({ item: c.item, amountMinor: c.amountMinor, costNote: c.costNote, cadence: c.cadence })) : [],
    paymentTerms: t
      ? { paymentDueDays: t.paymentDueDays, latePaymentSuspendDays: t.latePaymentSuspendDays, depositNonRefundable: t.depositNonRefundable, delayPenaltyPerDayMinor: t.delayPenaltyPerDayMinor, delayPenaltyCapBp: t.delayPenaltyCapBp }
      : null,
    // Price validity is commercial and lives in the store; the proposal's own "valid until" is stated once, in Next steps.
    priceValidity: t ? { validUntil: t.pricesValidUntil, addonValidityMonths: t.addonValidityMonths } : null,
    notes: [],
    validUntil: null,
  };
}

function hasTermAmounts(t: Omit<CommercialTermsInput, "note">): boolean {
  return t.addons.length > 0 || t.supportRates.some((r) => r.rateMinor !== null) || t.clientCosts.some((c) => c.amountMinor !== null) || t.delayPenaltyPerDayMinor !== null;
}

/**
 * PROP-04 canary needles for a document: every pricing-store amount that could leak into it,
 * formatted the ways a renderer or a person could print it (DOC-STYLE C3). Covers the proposals
 * built on the document (an SRS) or issued as it (a proposal document): tier totals, line unit
 * prices and amounts, payment-milestone amounts and non-integer milestone percentages, and
 * change-request price impacts on their specifications. System check with no actor: callers
 * use the strings ONLY to prove their absence (exports, share snapshots, demos, AI context) and
 * never render them. Returns [] when no proposal touches the document.
 */
export async function pricingCanaries(input: { documentId: string }): Promise<string[]> {
  const touching = await proposalsTouchingDocument(input.documentId);
  if (!touching.length) return [];
  // Every price ever set on these proposals, including versions removed since (a switch to a single version deletes
  // the others, but the amounts they carried could still sit in an older copy or be typed back in): needles cover
  // the proposal's whole pricing history, not only its current versions.
  const refs = touching.flatMap((p) => p.tierIds.map((id) => `pricing:tier:${id}`));
  const proposalIds = touching.map((p) => p.id);
  const byRefOrProposal = <T extends typeof tierPrices | typeof priceLineItems | typeof paymentMilestones>(t: T) =>
    refs.length ? or(inArray(t.pricingRef, refs), inArray(t.proposalId, proposalIds)) : inArray(t.proposalId, proposalIds);
  const specDocIds = [...new Set([input.documentId, ...touching.map((p) => p.specDocumentId)])];
  const [sheets, lines, milestones, impacts] = await Promise.all([
    pricingDb.select().from(tierPrices).where(byRefOrProposal(tierPrices)),
    pricingDb.select().from(priceLineItems).where(byRefOrProposal(priceLineItems)),
    pricingDb.select().from(paymentMilestones).where(byRefOrProposal(paymentMilestones)).orderBy(asc(paymentMilestones.position)),
    pricingDb.select().from(crPriceImpacts).where(inArray(crPriceImpacts.specDocumentId, specDocIds)),
  ]);
  const amounts: { minor: number; currency: string }[] = [];
  const bps: number[] = [];
  for (const sheet of sheets) {
    const currency = sheet.currency;
    const myLines = lines.filter((l) => l.pricingRef === sheet.pricingRef);
    const total = tierTotal(myLines.map((l) => ({ kind: l.kind, quantityHundredths: l.quantityHundredths, unitMinor: l.unitMinor })));
    amounts.push({ minor: sheet.totalMinor, currency }, { minor: total, currency });
    for (const l of myLines) amounts.push({ minor: l.unitMinor, currency }, { minor: l.amountMinor, currency });
    const ms = milestones.filter((m) => m.pricingRef === sheet.pricingRef);
    const msAmounts = isCoreCurrency(currency) ? milestoneAmounts(total, currency, ms.map((m) => m.percentBp)) : [];
    for (const a of msAmounts) amounts.push({ minor: a, currency });
    bps.push(...ms.map((m) => m.percentBp));
  }
  for (const i of impacts) amounts.push({ minor: i.deltaMinor, currency: i.currency });
  // Proposal-level commercial tables: add-ons, support rates, client cost estimates, delay penalty and its cap.
  const terms = await loadTerms(touching.map((p) => p.id));
  for (const t of terms.values()) {
    if (t.revision === 0) continue;
    const currency = t.currency;
    for (const a of t.addons) amounts.push({ minor: a.amountMinor, currency });
    for (const r of t.supportRates) if (r.rateMinor !== null) amounts.push({ minor: r.rateMinor, currency });
    for (const c of t.clientCosts) if (c.amountMinor !== null) amounts.push({ minor: c.amountMinor, currency });
    if (t.delayPenaltyPerDayMinor !== null) amounts.push({ minor: t.delayPenaltyPerDayMinor, currency });
    if (t.delayPenaltyCapBp !== null) bps.push(t.delayPenaltyCapBp);
  }
  return pricingNeedleStrings(amounts, bps);
}

export interface SaveCommercialTermsInput extends CommercialTermsInput {
  proposalId: string;
  /** Optimistic concurrency: the revision the editor loaded (0 = never saved). */
  revision: number;
}

/**
 * Save the proposal-level commercial terms (DOC-STYLE C2 tables) as one revision. Same gate as tier prices:
 * `pricing.view` (404 otherwise) plus `proposals.manage`, a writable session and a proposal not yet sent.
 * Amounts stay in the pricing schema; the main audit log gets ids and counts only.
 */
export async function saveCommercialTerms(actor: Actor, input: SaveCommercialTermsInput): Promise<{ revision: number }> {
  await requirePricing(actor, "pricing.terms.save", { type: "proposal", id: input.proposalId });
  assertWritable(actor);
  if (!can(actor, "proposals.manage")) throw new ForbiddenError("Only a manager can set prices.");
  const sk = await proposalSkeleton(actor, input.proposalId);
  if (!PRICE_EDITABLE.has(sk.status)) throw new ConflictError("This proposal has been sent. Reopen it as a draft to change prices.");
  const clean: CommercialTermsInput = {
    ...input,
    note: input.note.trim().slice(0, 2000),
    addons: input.addons.map((a) => ({ ...a, label: a.label.trim().slice(0, 160), description: a.description.trim().slice(0, 600) })),
    supportRates: input.supportRates.map((r) => ({ ...r, service: r.service.trim().slice(0, 160), response: r.response.trim().slice(0, 120) })),
    included: input.included.map((s) => s.trim().slice(0, 300)),
    excluded: input.excluded.map((s) => s.trim().slice(0, 300)),
    clientCosts: input.clientCosts.map((c) => ({ ...c, item: c.item.trim().slice(0, 160), costNote: c.costNote.trim().slice(0, 120) })),
  };
  const issues = validateTerms(clean);
  if (issues.length) throw new DomainError(issues[0].message, Object.fromEntries(issues.map((i) => [i.field, [i.message]])));
  const ref = termsRef(sk.id);

  return pricingDb.transaction(async (ptx) => {
    const [existing] = await ptx.select().from(commercialTerms).where(eq(commercialTerms.proposalId, sk.id)).for("update");
    const current = existing?.revision ?? 0;
    if (current !== input.revision) throw new ConflictError("Someone changed these terms while you were editing. Reload to see the latest before saving.");
    const revision = current + 1;
    const head = {
      currency: clean.currency,
      paymentDueDays: clean.paymentDueDays,
      latePaymentSuspendDays: clean.latePaymentSuspendDays,
      depositNonRefundable: clean.depositNonRefundable,
      delayPenaltyPerDayMinor: clean.delayPenaltyPerDayMinor,
      delayPenaltyCapBp: clean.delayPenaltyCapBp,
      note: clean.note,
      revision,
      updatedBy: actor.employeeId,
      updatedAt: new Date(),
    };
    if (existing) await ptx.update(commercialTerms).set(head).where(eq(commercialTerms.proposalId, sk.id));
    else await ptx.insert(commercialTerms).values({ ...head, proposalId: sk.id, pricingRef: ref });
    for (const table of [priceValidity, supportInclusions, addonPrices, supportRates, inclusions, clientCostEstimates] as const) {
      await ptx.delete(table).where(eq(table.proposalId, sk.id));
    }
    if (clean.pricesValidUntil !== null || clean.addonValidityMonths !== null) {
      await ptx.insert(priceValidity).values({ proposalId: sk.id, validUntil: clean.pricesValidUntil, addonValidityMonths: clean.addonValidityMonths });
    }
    if (clean.freeSupportDays !== null || clean.freeFixHundredthHours !== null) {
      await ptx.insert(supportInclusions).values({ proposalId: sk.id, freePeriodDays: clean.freeSupportDays, freeFixHundredthHours: clean.freeFixHundredthHours });
    }
    if (clean.addons.length) await ptx.insert(addonPrices).values(clean.addons.map((a, position) => ({ proposalId: sk.id, position, ...a })));
    if (clean.supportRates.length) await ptx.insert(supportRates).values(clean.supportRates.map((r, position) => ({ proposalId: sk.id, position, ...r })));
    const incl = [...clean.included.map((text) => ({ kind: "included" as const, text })), ...clean.excluded.map((text) => ({ kind: "excluded" as const, text }))];
    if (incl.length) await ptx.insert(inclusions).values(incl.map((x, position) => ({ proposalId: sk.id, position, ...x })));
    if (clean.clientCosts.length) await ptx.insert(clientCostEstimates).values(clean.clientCosts.map((c, position) => ({ proposalId: sk.id, position, ...c })));
    await ptx.insert(priceEvents).values({
      pricingRef: ref,
      proposalId: sk.id,
      kind: "terms.saved",
      actorId: actor.employeeId,
      actorName: actor.name,
      snapshot: { currency: clean.currency, revision, addons: clean.addons.length, supportRates: clean.supportRates.length, clientCosts: clean.clientCosts.length, inclusions: incl.length },
    });
    // main-database audit with ids and counts only; failure rolls the pricing write back
    await audit(
      actor,
      "pricing.terms.save",
      { type: "proposal", id: sk.id },
      { revision, addons: clean.addons.length, supportRates: clean.supportRates.length, inclusions: incl.length, clientCosts: clean.clientCosts.length },
      { sensitive: true },
    );
    return { revision };
  });
}

export interface SaveTierPricingInput {
  proposalId: string;
  tierId: string;
  currency: string;
  note: string;
  lines: LineInput[];
  milestones: MilestoneInput[];
  /** Optimistic concurrency: the revision the editor loaded (0 = never priced). */
  revision: number;
}

export async function saveTierPricing(actor: Actor, input: SaveTierPricingInput): Promise<{ revision: number; totalMinor: number }> {
  await requirePricing(actor, "pricing.tier.save", { type: "proposal_tier", id: input.tierId });
  assertWritable(actor);
  if (!can(actor, "proposals.manage")) throw new ForbiddenError("Only a manager can set prices.");
  const sk = await proposalSkeleton(actor, input.proposalId);
  if (!PRICE_EDITABLE.has(sk.status)) throw new ConflictError("This proposal has been sent. Reopen it as a draft to change prices.");
  const tier = sk.tiers.find((t) => t.id === input.tierId);
  if (!tier) throw new NotFoundError("Tier not found.");
  const issues = validateSheet(input);
  if (issues.length) {
    throw new DomainError(issues[0].message, Object.fromEntries(issues.map((i) => [i.field, [i.message]])));
  }
  const currency = input.currency as Currency;
  const ref = `pricing:tier:${tier.id}`;
  const lines = input.lines.map((l, i) => ({
    pricingRef: ref,
    proposalId: sk.id,
    position: i,
    kind: l.kind,
    label: l.label.trim().slice(0, 160),
    description: l.description.trim().slice(0, 600),
    quantityHundredths: l.quantityHundredths,
    unit: l.unit,
    unitMinor: l.unitMinor,
    amountMinor: lineAmount(l),
  }));
  const total = lines.reduce((s, l) => s + l.amountMinor, 0);
  const ms = input.milestones.map((m, i) => ({ pricingRef: ref, proposalId: sk.id, position: i, label: m.label.trim().slice(0, 120), trigger: m.trigger.trim().slice(0, 200), percentBp: m.percentBp }));

  return pricingDb.transaction(async (ptx) => {
    const [existing] = await ptx.select().from(tierPrices).where(eq(tierPrices.pricingRef, ref)).for("update");
    const current = existing?.revision ?? 0;
    if (current !== input.revision) throw new ConflictError("Someone changed these prices while you were editing. Reload to see the latest before saving.");
    const revision = current + 1;
    if (existing) {
      await ptx
        .update(tierPrices)
        .set({ currency, note: input.note.trim().slice(0, 2000), totalMinor: total, revision, updatedBy: actor.employeeId, updatedAt: new Date() })
        .where(eq(tierPrices.pricingRef, ref));
    } else {
      await ptx.insert(tierPrices).values({ pricingRef: ref, proposalId: sk.id, tierId: tier.id, currency, note: input.note.trim().slice(0, 2000), totalMinor: total, revision, updatedBy: actor.employeeId });
    }
    await ptx.delete(priceLineItems).where(eq(priceLineItems.pricingRef, ref));
    await ptx.delete(paymentMilestones).where(eq(paymentMilestones.pricingRef, ref));
    await ptx.insert(priceLineItems).values(lines);
    await ptx.insert(paymentMilestones).values(ms);
    await ptx.insert(priceEvents).values({
      pricingRef: ref,
      proposalId: sk.id,
      kind: "tier.saved",
      actorId: actor.employeeId,
      actorName: actor.name,
      snapshot: { currency, totalMinor: total, revision, lines: lines.map((l) => ({ label: l.label, amountMinor: l.amountMinor })), milestones: ms.map((m) => ({ label: m.label, percentBp: m.percentBp })) },
    });
    // main-database audit with ids and counts only; failure rolls the pricing write back
    await audit(actor, "pricing.tier.save", { type: "proposal_tier", id: tier.id }, { proposalId: sk.id, revision, lines: lines.length, milestones: ms.length }, { sensitive: true });
    return { revision, totalMinor: total };
  });
}

async function crFor(actor: Actor, proposalId: string, changeRequestId: string) {
  const sk = await proposalSkeleton(actor, proposalId);
  const crs = await listChangeRequests(actor, sk.spec.documentId);
  const cr = crs.find((c) => c.id === changeRequestId);
  if (!cr) throw new NotFoundError("Change request not found on this proposal's specification.");
  if (!cr.priceImpactRef) throw new DomainError("This change request is not marked as affecting price. Mark it on the change request first.");
  return { sk, cr };
}

/** Record or update the price impact of a spec change request (keyed by its pricing ref). */
export async function saveCrPriceImpact(actor: Actor, input: { proposalId: string; changeRequestId: string; currency: string; deltaMinor: number; note: string }) {
  await requirePricing(actor, "pricing.cr_impact.save", { type: "spec_change_request", id: input.changeRequestId });
  assertWritable(actor);
  if (!can(actor, "proposals.manage")) throw new ForbiddenError("Only a manager can set prices.");
  if (!isCoreCurrency(input.currency)) throw new DomainError("Choose a supported currency.", { currency: ["Invalid"] });
  if (!Number.isSafeInteger(input.deltaMinor) || Math.abs(input.deltaMinor) > 100_000_000_000) throw new DomainError("Enter a valid amount.", { deltaMinor: ["Invalid"] });
  const { sk, cr } = await crFor(actor, input.proposalId, input.changeRequestId);
  const ref = cr.priceImpactRef!;
  await pricingDb.transaction(async (ptx) => {
    await ptx
      .insert(crPriceImpacts)
      .values({ pricingRef: ref, changeRequestId: cr.id, specDocumentId: sk.spec.documentId, currency: input.currency, deltaMinor: input.deltaMinor, note: input.note.trim().slice(0, 1000), updatedBy: actor.employeeId })
      .onConflictDoUpdate({
        target: crPriceImpacts.pricingRef,
        set: { currency: input.currency, deltaMinor: input.deltaMinor, note: input.note.trim().slice(0, 1000), updatedBy: actor.employeeId, updatedAt: new Date() },
      });
    await ptx.insert(priceEvents).values({
      pricingRef: ref,
      proposalId: sk.id,
      kind: "cr_impact.saved",
      actorId: actor.employeeId,
      actorName: actor.name,
      snapshot: { currency: input.currency, deltaMinor: input.deltaMinor, changeRequest: cr.key },
    });
    await audit(actor, "pricing.cr_impact.save", { type: "spec_change_request", id: cr.id }, { proposalId: sk.id }, { sensitive: true });
  });
}

export async function clearCrPriceImpact(actor: Actor, input: { proposalId: string; changeRequestId: string }) {
  await requirePricing(actor, "pricing.cr_impact.clear", { type: "spec_change_request", id: input.changeRequestId });
  assertWritable(actor);
  if (!can(actor, "proposals.manage")) throw new ForbiddenError("Only a manager can set prices.");
  const { sk, cr } = await crFor(actor, input.proposalId, input.changeRequestId);
  await pricingDb.transaction(async (ptx) => {
    await ptx.delete(crPriceImpacts).where(eq(crPriceImpacts.pricingRef, cr.priceImpactRef!));
    await ptx.insert(priceEvents).values({ pricingRef: cr.priceImpactRef!, proposalId: sk.id, kind: "cr_impact.cleared", actorId: actor.employeeId, actorName: actor.name, snapshot: { changeRequest: cr.key } });
    await audit(actor, "pricing.cr_impact.clear", { type: "spec_change_request", id: cr.id }, { proposalId: sk.id }, { sensitive: true });
  });
}

/** Dashboard: how many tiers on open proposals still have no price (managers only; counts, no amounts). */
export async function unpricedTierCount(actor: Actor, proposals: { id: string; tierIds: string[] }[]): Promise<Map<string, number>> {
  if (!can(actor, "pricing.view")) return new Map();
  const refs = proposals.flatMap((p) => p.tierIds.map((id) => `pricing:tier:${id}`));
  if (!refs.length) return new Map();
  const priced = await pricingDb.select({ ref: tierPrices.pricingRef }).from(tierPrices).where(and(inArray(tierPrices.pricingRef, refs)));
  const done = new Set(priced.map((p) => p.ref));
  return new Map(proposals.map((p) => [p.id, p.tierIds.filter((id) => !done.has(`pricing:tier:${id}`)).length]));
}

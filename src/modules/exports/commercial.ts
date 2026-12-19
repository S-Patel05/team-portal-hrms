import "server-only";

/**
 * Commercial-section seam (PROP-06). Prices live ONLY in the pricing module's schema; the
 * exports module never imports pricing tables. A priced copy (`manager` or `client_priced`
 * audience) asks the registered provider for a pre-built `CommercialSection` for the
 * document version, AFTER the audience has been authorized:
 *
 *   manager        → actor holds pricing.view
 *   client_priced  → actor holds pricing.view + pricing.share_external (audited as
 *                    `export.pricing_included` / `share.pricing_included`)
 *
 * The provider is `commercialSectionFor` from `src/modules/pricing/public.ts` (the lint
 * boundary allows exports/share to import it). It only answers for a proposal's client
 * document: a specification (SRS) never carries commercial terms, so priced copies of one are
 * refused before they are queued (`requireCommercialSection`).
 *
 * Canary (PROP-04): `pricingNeedlesFor` returns every pricing-store amount that could leak into
 * a document (proposals built on it or issued as it), formatted per DOC-STYLE C3. Non-priced
 * exports, share snapshots and demos must contain none of them.
 */
import type { Actor } from "@/platform/authz/actor";
import { DomainError } from "@/platform/errors";
import { commercialSectionFor, pricingCanaries } from "@/modules/pricing/public";
import { audienceIncludesPricing, pricingNeedleStrings, type CommercialSection, type ExportAudience } from "./model";

export interface CommercialSectionInput {
  documentId: string;
  versionId: string | null;
  /** The copy being produced. Non-priced audiences always get null. Omitted = manager rules. */
  audience?: ExportAudience;
}

export type CommercialSectionProvider = (actor: Actor, input: CommercialSectionInput) => Promise<CommercialSection | null>;

const PROVIDERS: CommercialSectionProvider[] = [commercialSectionFor];

let testProvider: CommercialSectionProvider | null = null;
/** Tests: inject a provider (used by the pricing canary). */
export function setCommercialProviderForTests(p: CommercialSectionProvider | null) {
  testProvider = p;
}

/** Resolve the commercial section for an ALREADY-AUTHORIZED priced audience. */
export async function loadCommercialSection(actor: Actor, input: CommercialSectionInput): Promise<CommercialSection | null> {
  if (input.audience && !audienceIncludesPricing(input.audience)) return null;
  const providers = testProvider ? [testProvider] : PROVIDERS;
  for (const p of providers) {
    const section = await p(actor, input);
    if (section) return section;
  }
  return null;
}

/**
 * A priced copy must actually carry commercial terms: refuse it (before anything is queued or
 * frozen) when the document has none, e.g. a specification, or a proposal with no option priced.
 */
export async function requireCommercialSection(actor: Actor, input: CommercialSectionInput): Promise<CommercialSection> {
  const section = await loadCommercialSection(actor, input);
  if (!section) {
    throw new DomainError(
      "This document has no commercial terms. Prices belong to a proposal: price at least one option, prepare the proposal's client document and export or share that. Specifications are shared as client or internal copies.",
    );
  }
  return section;
}

/**
 * Pricing values that could leak into a document, used ONLY to prove their ABSENCE in
 * non-priced output (exports, share snapshots, demos). Values never leave the callers' checks.
 */
export async function pricingNeedlesFor(input: { documentId: string; versionId: string | null }): Promise<string[]> {
  const needles = new Set(await pricingCanaries({ documentId: input.documentId }));
  if (testProvider) {
    const { systemActor } = await import("@/platform/authz/system");
    const section = await testProvider(systemActor(), input).catch(() => null);
    if (section) for (const n of commercialNeedles(section)) needles.add(n);
  }
  return [...needles];
}

/** Every money string a section could print in, for the canary (PROP-04). Covers every pricing-store table. */
export function commercialNeedles(section: CommercialSection): string[] {
  const minors = [
    ...section.options.flatMap((o) => [o.totalMinor, ...o.lines.map((l) => l.amountMinor)]),
    ...(section.addons ?? []).map((a) => a.amountMinor),
    ...(section.support?.rates ?? []).map((r) => r.amountMinor),
    ...(section.clientCosts ?? []).map((c) => c.amountMinor),
    section.paymentTerms?.delayPenaltyPerDayMinor ?? null,
  ].filter((m): m is number => typeof m === "number");
  const bps = [...section.milestones.map((m) => Math.round(m.percent * 100)), ...(section.paymentTerms?.delayPenaltyCapBp ? [section.paymentTerms.delayPenaltyCapBp] : [])];
  return pricingNeedleStrings(
    minors.map((minor) => ({ minor, currency: section.currency })),
    bps,
  );
}

/**
 * Pricing canary needles for everything in a project (every spec document, and so every
 * proposal built on or issued as one). Used by the AI egress guard and by free-text saves,
 * ONLY to prove absence (PROP-04). Never rendered.
 */
export async function pricingNeedlesForProject(projectId: string): Promise<string[]> {
  const { db } = await import("@/platform/db/client");
  const { eq } = await import("drizzle-orm");
  const { specDocuments } = await import("@/modules/specs/schema");
  const docs = await db.select({ id: specDocuments.id }).from(specDocuments).where(eq(specDocuments.projectId, projectId));
  const out = new Set<string>();
  for (const d of docs) for (const n of await pricingNeedlesFor({ documentId: d.id, versionId: null })) out.add(n);
  return [...out];
}

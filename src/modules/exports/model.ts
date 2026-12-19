/**
 * Client-safe document model shared by the PDF template, the DOCX renderer, the public
 * share page and the exports UI. Pure types and small helpers; no DB, no pricing import.
 *
 * Every renderer consumes an AUDIENCE VIEW of the blocks (minted by the specs functions)
 * plus this metadata. Pricing can only enter through `CommercialSection`, which is
 * produced by the pricing module's provider and passed in ONLY for the `manager` and
 * `client_priced` audiences (PROP-06).
 */
import { DOCUMENT_NUMBER_PREFIX } from "@/config/brand";
import type { ExportAudience, ExportFormat } from "./schema";
import type { ProposalFacts } from "@/modules/proposals/document";
import { symbolForms } from "@/platform/money/price-text";

export type { ExportAudience, ExportFormat };

/** `blueprint` = the company's one-page Build Blueprint (ENG-10): letterhead, no cover, no sign-off pages. */
export type DocumentKind = "spec" | "proposal" | "blueprint";

export interface RevisionRow {
  version: string;
  /** Display date ("1 Dec 2026"): the version's instant as a calendar date in the document's time zone. */
  date: string;
  state: string;
  change: string;
  changeRequest: string;
  /** Work name of whoever baselined (else saved) the version (BUILD-CONTRACT §9). */
  author: string;
}

export interface ReviewerRow {
  name: string;
  role: string;
  decision: string;
}

/** Everything about the document that is not a block (frame data for cover/control/sign-off). */
export interface ExportDocMeta {
  kind: DocumentKind;
  documentId: string;
  /** "DOC-SRS-TABL" / "DOC-PRP-ORDR". */
  documentNumber: string;
  title: string;
  projectId: string;
  projectName: string;
  projectCode: string;
  clientName: string;
  /** Client contact with sign-off authority (prefills the client signature column). */
  clientSignatory: { name: string; title: string } | null;
  versionId: string | null;
  versionLabel: string;
  /** "draft" | "saved" | "baselined" | "superseded" */
  versionState: string;
  baselineNo: number | null;
  baselinedAt: string | null;
  /** `baselinedAt` as a calendar date ("2026-12-01") in the document's declared time zone. */
  baselinedOn: string | null;
  /**
   * The document's declared time zone (IANA, from the pinned brand kit). Every instant printed as a date
   * (issued, baselined, revisions) is converted in this zone. Older share snapshots lack it: use
   * `documentTimeZone()`, which falls back to the default.
   */
  timeZone: string;
  approvedByName: string | null;
  contentHash: string;
  preparedBy: { name: string; role: string };
  revisions: RevisionRow[];
  reviewers: ReviewerRow[];
  /**
   * Proposals only: options, the specification they are based on and the validity date, read back from the
   * issued version's own blocks (`proposalFactsOf`), so a re-export of an old version prints that version's
   * facts. Absent on other kinds and in share snapshots frozen before it existed.
   */
  proposal?: ProposalFacts | null;
}

/** Pinned brand-and-legal kit values used in a render (no bytes; images are passed separately). */
export interface KitSummary {
  kitId: string;
  version: number;
  companyName: string;
  legalEntityName: string;
  website: string;
  email: string;
  phone: string;
  location: string;
  signatoryName: string;
  signatoryTitle: string;
  footerNote: string;
  pageSize: "letter" | "a4";
  /** Declared document time zone (IANA). Missing in kits pinned before it existed: see `documentTimeZone()`. */
  timeZone: string;
  legalTitle: string;
  legal: { heading: string; paragraphs: string[] }[];
}

/**
 * Commercial terms (PROP-06). Amounts are integer minor units. Built ONLY by the pricing module, from the
 * pricing-store tables of DOC-STYLE C2. Rendered as one section placed before "Next steps" (DOC-STYLE A3),
 * in `manager` and `client_priced` copies only; `commercialParts()` (commercial-layout.ts) is the one
 * content order every renderer (PDF, DOCX, share page) follows.
 *
 * Fields after `milestones` are optional so share snapshots frozen before they existed still render.
 */
export interface CommercialSection {
  currency: string;
  /** tier_prices + price_line_items. */
  options: {
    name: string;
    recommended: boolean;
    lines: { label: string; amountMinor: number }[];
    totalMinor: number;
  }[];
  /** payment_milestones. */
  milestones: { label: string; trigger: string; percent: number }[];
  /** addon_prices: optional modules priced separately. `unit` is a COMMERCIAL_UNITS code. */
  addons?: { label: string; description: string; amountMinor: number; unit: string }[];
  /** support_inclusions + support_rates. `amountMinor` null = quoted per statement of work. */
  support?: {
    freePeriodDays: number | null;
    /** Hundredths of an hour (2 h = 200). */
    freeFixHundredthHours: number | null;
    rates: { service: string; response: string; amountMinor: number | null; unit: string }[];
  } | null;
  /** inclusions. */
  inclusions?: { included: string[]; excluded: string[] };
  /** client_cost_estimates: third-party costs the client pays directly. `cadence` is a CLIENT_COST_CADENCES code. */
  clientCosts?: { item: string; amountMinor: number | null; costNote: string; cadence: string }[];
  /** commercial_terms: the money terms the legal kit's clauses refer to. */
  paymentTerms?: {
    paymentDueDays: number | null;
    latePaymentSuspendDays: number | null;
    depositNonRefundable: boolean;
    delayPenaltyPerDayMinor: number | null;
    delayPenaltyCapBp: number | null;
  } | null;
  /** price_validity. `validUntil` is a calendar date ("2026-12-31"). */
  priceValidity?: { validUntil: string | null; addonValidityMonths: number | null } | null;
  notes: string[];
  /** Legacy (snapshots before price_validity): a preformatted date. New sections use `priceValidity`. */
  validUntil: string | null;
}

export interface AcknowledgementRecord {
  signerName: string;
  signerEmail: string;
  acknowledgedAt: string;
  emailVerified: boolean;
}

export const AUDIENCE_LABEL: Record<ExportAudience, string> = {
  internal: "Internal copy",
  manager: "Manager copy (internal)",
  client: "Client copy",
  client_priced: "Client copy with commercial terms",
};

export const AUDIENCE_DESCRIPTION: Record<ExportAudience, string> = {
  internal: "For the team. Internal notes are included; pricing is removed.",
  manager: "Internal notes and pricing. Never send this copy to a client.",
  client: "What the client sees. Internal notes, review aids and pricing are removed.",
  client_priced: "The client copy plus the commercial terms. Requires the share-pricing grant; every use is audited.",
};

export const COPY_TYPE_LINE: Record<ExportAudience, string> = {
  internal: "Internal copy. Internal notes included; commercial terms are not included.",
  manager: "Manager copy (internal). Includes commercial terms. Do not distribute.",
  client: "Client copy. Internal notes and commercial terms are not included.",
  client_priced: "Client copy with commercial terms.",
};

export function isClientAudience(a: ExportAudience): boolean {
  return a === "client" || a === "client_priced";
}

export function audienceIncludesPricing(a: ExportAudience): boolean {
  return a === "manager" || a === "client_priced";
}

export function documentNumberFor(kind: DocumentKind, docCode: string): string {
  return `${DOCUMENT_NUMBER_PREFIX}-${kind === "proposal" ? "PRP" : kind === "blueprint" ? "BP" : "SRS"}-${docCode}`;
}

/** Export document kind of a spec document kind. */
export function exportKindOf(specKind: string): DocumentKind {
  return specKind === "proposal" ? "proposal" : specKind === "blueprint" ? "blueprint" : "spec";
}

export function shortHash(hash: string | null | undefined, n = 12): string {
  return (hash ?? "").slice(0, n);
}

/** "9f2c1a7e44d0b8c3…e51b" (first 16 + last 4), the form printed on documents. */
export function displayHash(hash: string | null | undefined): string {
  if (!hash) return "pending";
  return hash.length > 24 ? `${hash.slice(0, 16)}…${hash.slice(-4)}` : hash;
}

export function formatMinor(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amountMinor / 100);
}

// ------------------------------------------------------------------ pricing canary needles (PROP-04)

/** Significant digits of an integer, trailing zeros dropped ("280000" → "28"). */
function significantDigits(n: number): string {
  return String(Math.abs(Math.trunc(n))).replace(/0+$/, "");
}

/**
 * Strings a pricing amount could print as (DOC-STYLE C3), used ONLY to prove ABSENCE in
 * non-priced output (exports, share snapshots, demos, AI context). Renderers always print money
 * with a currency or two decimals, so those forms are always included ("$2,800", "USD 2,800",
 * "2,800.00", "2800.00"). The bare grouped form ("44,320") is added only when the number is
 * distinctive (3+ significant digits), so round domain figures such as "3,000 orders" in a
 * specification do not trip the canary. Ungrouped integers ("44320") and raw minor units are
 * deliberately NOT needles: Word XML and PDF internals are full of such numbers (US Letter is
 * w:h="15840" twips; image sizes are EMUs), and a canary that blocks clean documents is
 * ignored. Non-integer milestone percentages ("33.33%") are included; whole percentages are
 * too common to be evidence.
 */
export function pricingNeedleStrings(amounts: readonly { minor: number; currency: string }[], percentBps: readonly number[] = []): string[] {
  const out = new Set<string>();
  for (const { minor, currency } of amounts) {
    if (!Number.isFinite(minor) || minor === 0) continue;
    const abs = Math.abs(Math.round(minor));
    const major = abs / 100;
    const grouped2 = major.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    out.add(grouped2);
    out.add(major.toFixed(2));
    const whole = Number.isInteger(major);
    const groupedWhole = whole ? major.toLocaleString("en-US") : null;
    const code = currency.toUpperCase();
    for (const amount of groupedWhole ? [grouped2, groupedWhole] : [grouped2]) {
      out.add(`${code} ${amount}`);
      for (const form of symbolForms(code, amount)) out.add(form);
    }
    if (groupedWhole && significantDigits(abs).length >= 3) out.add(groupedWhole);
  }
  for (const bp of percentBps) {
    if (bp % 100 !== 0) out.add(`${(bp / 100).toFixed(2).replace(/0$/, "")}%`);
  }
  return [...out].filter((s) => s.replace(/[^\d]/g, "").length >= 3);
}

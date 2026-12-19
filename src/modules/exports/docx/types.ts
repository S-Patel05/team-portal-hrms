/**
 * Input contract for the DOCX renderer (DOC-03). The renderer is pure over these inputs:
 * no DB handle, no pricing import, no network. The exports service resolves everything
 * (audience view, brand kit version, images, diagram rasters) BEFORE calling it.
 */
import type { ClientSpecView, InternalSpecView, ManagerSpecView } from "@/modules/specs/model/export";
import type { FontMode, PageSizeName } from "./theme";
import type { CommercialSection, ExportAudience } from "../model";
import type { ProposalFacts } from "@/modules/proposals/document";
import type { Block } from "@/modules/specs/model/blocks";

/** Any minted audience view of a spec/proposal body. Never a raw SpecDoc. */
export type DocxSourceView = ClientSpecView | InternalSpecView | ManagerSpecView;

export type DocumentKind = "spec" | "proposal" | "blueprint";

export interface RasterImage {
  /** PNG or JPEG bytes. SVG is not accepted: rasterise first (Chrome screenshot in the render service). */
  data: Uint8Array;
  type: "png" | "jpg";
}

export interface Party {
  name: string;
  role: string;
  /** Organisation shown as the column heading of the signature block. */
  organisation: string;
}

export interface RevisionEntry {
  version: string;
  date: string; // already formatted for display, e.g. "24 Nov 2026"
  author: string;
  summary: string;
}

export interface LegalSection {
  heading: string;
  paragraphs: string[];
}

/** One pinned brand-and-legal kit version (DOC-01). Bytes are loaded by the exports service. */
export interface BrandKitSnapshot {
  version: number;
  companyName: string; // "The company"
  website: string;
  email: string;
  phone: string;
  location: string;
  logo?: RasterImage; // horizontal logo for light paper
  signature?: RasterImage; // authorised signatory
  stamp?: RasterImage; // e-stamp / seal
  signatory?: { name: string; role: string };
  legalTitle: string; // "Terms and conditions"
  legal: LegalSection[];
  /** True while the T&Cs are the website seed text awaiting counsel review. */
  legalReviewPending: boolean;
}

export interface DocxRenderInput {
  view: DocxSourceView;
  kind: DocumentKind;
  /** Human document number, e.g. "DOC-SPEC-0007". */
  documentNumber: string;
  clientName: string;
  preparedBy: { name: string; role: string };
  /** Display string with timezone, e.g. "24 Nov 2026, 14:05 EST". */
  generatedAt: string;
  generatedBy: string;
  revisions: RevisionEntry[];
  reviewers?: { name: string; role: string; decision: string }[];
  /** Signature block columns: the portal first, then the client. */
  signatories: Party[];
  kit: BrandKitSnapshot;
  options?: DocxRenderOptions;
  /** Resolve an image block's private fileId to bytes (storage port). Return null if missing. */
  resolveImage?: (fileId: string) => Promise<RasterImage | null>;
  /** Rasterise a Mermaid diagram (shared with the PDF pipeline). Return null to use the source fallback. */
  renderDiagram?: (source: string) => Promise<RasterImage | null>;
  /**
   * Commercial terms (PROP-06), produced by the pricing module. The exports service passes it
   * ONLY for the `manager` and `client_priced` audiences; null/undefined renders no section.
   */
  commercial?: CommercialSection | null;
  /**
   * Front matter taken out of the body BEFORE numbering (`splitFrontMatter` in exports/frame.ts), printed
   * unnumbered after document control, exactly as the PDF frame does, so both formats number alike.
   */
  frontMatter?: { howToRead: readonly Block[] | null };
  /**
   * The export copy type (`client_priced` is a client view plus commercial terms, so the view alone cannot tell
   * it apart). Printed with the same labels as the PDF (`copyLabel`). Omitted = derived from the view.
   */
  copyType?: ExportAudience;
  /** Proposals: options, "Based on" and "Valid until" (cover, document control, option selection). */
  proposal?: ProposalFacts | null;
  /** Issue date as printed (calendar date in the document's zone), for the proposal facts. */
  issuedOn?: string;
  /** The running-footer control line (DOC-STYLE D7), shared with the PDF (`controlLineFor`). */
  footerLine?: string;
  /** Build Blueprint: the date printed in the letterhead (session / baselined date, DOC-STYLE A1). */
  documentDate?: string;
}

export interface DocxRenderOptions {
  pageSize?: PageSizeName; // default "letter" (US clients); pass the same value the PDF used
  fontMode?: FontMode; // default "safe"
  /** Font files, required when fontMode === "brand". */
  brandFonts?: { heading: Uint8Array; body: Uint8Array };
  /**
   * Force Word to refresh fields (TOC, page refs) on open. Word then shows its "update fields"
   * prompt. Default: only when the page estimator could not lay out the whole document.
   */
  updateFieldsOnOpen?: boolean;
  /** Restrict editing in Word (no password; a nudge, not security). Default true for baselined versions. */
  readOnly?: boolean;
}

export interface DocxRenderResult {
  bytes: Buffer;
  sha256: string;
  /** Pages the estimator laid out, or null if it stopped (fields then update on open). */
  estimatedPages: number | null;
  tocExact: boolean;
  /** Block ids that were deliberately not rendered (pricing_ref) — for the audit meta. */
  omittedBlockIds: string[];
}

/** The audience stamped on the view by `asAudienceView` (runtime field, not on the branded type). */
export function audienceOf(view: DocxSourceView): "client" | "internal" | "reviewer" | "manager" {
  const a = (view as unknown as { audience?: string }).audience;
  if (a === "client" || a === "internal" || a === "reviewer" || a === "manager") return a;
  throw new Error("DOCX renderer needs a minted audience view (asAudienceView)");
}

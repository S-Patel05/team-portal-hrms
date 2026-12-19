/**
 * Page size per document type (BUILD-CONTRACT §11, DOC-STYLE D2, PDF-PIPELINE §5.9). Pure and client-safe
 * so the PDF template, the DOCX renderer and the share page's print CSS all read ONE table.
 *
 * - Client-facing documents (spec/SRS, proposal, Build Blueprint, share-page print) use the pinned brand
 *   kit's page size, which defaults to US Letter (change it in the brand kit).
 * - Payslips and HR documents are always A4 (the international paper size).
 * Never rely on a renderer default: callers pass the resolved size explicitly to every renderer.
 */

export type PageSizeName = "letter" | "a4";

export type DocumentPageKind = "spec" | "proposal" | "blueprint" | "share" | "payslip" | "hr";

export interface PageSizeSpec {
  /** CSS `@page { size }` keyword. */
  css: "Letter" | "A4";
  /** puppeteer `page.pdf({ format })`. */
  format: "Letter" | "A4";
  widthMm: number;
  heightMm: number;
  /** PDF user-space points (1/72 in), as Chrome writes them in /MediaBox. */
  widthPt: number;
  heightPt: number;
}

export const PAGE_SIZES: Record<PageSizeName, PageSizeSpec> = {
  letter: { css: "Letter", format: "Letter", widthMm: 215.9, heightMm: 279.4, widthPt: 612, heightPt: 792 },
  a4: { css: "A4", format: "A4", widthMm: 210, heightMm: 297, widthPt: 595.28, heightPt: 841.89 },
};

/** The page size a document of `kind` must use. `kit` is the pinned brand kit (client-facing documents only). */
export function pageSizeFor(kind: DocumentPageKind, kit?: { pageSize?: PageSizeName | null } | null): PageSizeName {
  if (kind === "payslip" || kind === "hr") return "a4";
  return kit?.pageSize === "a4" ? "a4" : "letter";
}

/**
 * `@page { size }` plus the full-bleed cover height for that size (the cover is exactly one page tall;
 * `height: 100%` is not reliable in paged media). Emit it BEFORE print.css.
 */
export function pageSetupCss(size: PageSizeName, coverSelector = ".cover"): string {
  const p = PAGE_SIZES[size];
  return `@page{size:${p.css}}${coverSelector}{height:${p.heightMm}mm}`;
}

/** True when a PDF page box (points) is this size, within 1pt (Chrome writes A4 as 594.96 x 841.92). */
export function matchesPageSize(size: PageSizeName, box: { width: number; height: number }): boolean {
  const p = PAGE_SIZES[size];
  return Math.abs(box.width - p.widthPt) <= 1 && Math.abs(box.height - p.heightPt) <= 1;
}

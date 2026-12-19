import "server-only";

/**
 * Module "render" — platform-grade document rendering (HTML template → PDF). Owner: PAYROLL.
 *
 * This module holds no business data and performs no authorization of its own: callers
 * (payroll slips, spec/proposal exports) authorize the actor, build an AudienceView-safe HTML
 * document with `html`/`documentHtml`, render it here (worker or script), and store the bytes
 * with the storage port. Downloads never re-render.
 *
 * - Single-flow documents (payslips): `renderPdf()`.
 * - Long documents with a TOC and running heads (spec/proposal exports): `renderDocumentPdf()`
 *   (Paged.js via `page.evaluate`, kit handlers, TOC self-check, Chrome-native fallback).
 * - Fonts: `printFontFaceCss()` (shared STATIC set; variable fonts would embed as Type 3).
 * - Page size per document type: `pageSizeFor()` (client documents follow the kit, payslips/HR are A4).
 * - Mermaid diagrams: `ensureDiagrams()` / `diagramsForBlocks()` draw SVG + PNG in Chrome (worker), cached by
 *   content hash in `render_diagram_cache`; web routes read the cache with `cachedDiagrams()` (diagram-cache.ts,
 *   no Chrome). Every SVG passes `sanitizeSvg()`.
 */
export { renderPdf, withRenderPage, closeRenderer, RenderError, type RenderPdfOptions, type RenderedPdf } from "./pdf";
export { renderDocumentPdf, DocumentRenderError, type DocumentEngine, type DocumentRenderOptions, type RenderedDocument } from "./document-pdf";
export { inspectPdf, PdfInspectError, type PdfFacts } from "./pdf-inspect";
export { printFontFaceCss, printFontFiles, brandFontFaceCss, brandLogoDataUrl, type BrandLogo } from "./assets";
export { PRINT_FONTS, PRINT_FONT_LICENSES, type PrintFont } from "./print-fonts";
export { PAGE_SIZES, pageSizeFor, pageSetupCss, matchesPageSize, type PageSizeName, type DocumentPageKind, type PageSizeSpec } from "./page-size";
export { html, raw, escapeHtml, documentHtml, safeImageDataUrl, toDataUrl, DOCUMENT_CSP, type RawHtml } from "./html";
export { ensureDiagrams, diagramsForBlocks } from "./mermaid";
export { cachedDiagrams, diagramHash, normalizeDiagramSource, DIAGRAM_RENDERER_VERSION, type DiagramRender } from "./diagram-cache";
export { sanitizeSvg, svgDataUrl, SvgRejected } from "./svg-sanitize";

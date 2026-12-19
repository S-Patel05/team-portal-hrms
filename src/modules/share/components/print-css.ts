/**
 * Print stylesheet for the public web reader (DOC-STYLE D2/D9, BUILD-CONTRACT §11). Client-facing documents
 * print on US Letter unless the pinned brand kit says A4, so the browser's locale default (A4 in most countries)
 * never decides. Chrome marked `data-print=hide` (top strip, contents, demo, acknowledgement, side notes)
 * is hidden, the paper sheet loses its shadow and padding so it prints as the page itself, and text is
 * forced dark on white so a night-theme reader still prints legibly.
 * The stored PDF remains the reference copy ("Download PDF" serves it; never window.print()).
 *
 * The CSS deliberately contains no quotes, ampersands or angle brackets: it is rendered as the text of a
 * <style> element, and nothing in it may depend on how that text is escaped.
 */
export type SharePageSize = "letter" | "a4";

export function sharePrintCss(pageSize: SharePageSize): string {
  const size = pageSize === "a4" ? "A4" : "Letter";
  return [
    "@media print {",
    `  @page { size: ${size}; margin: 20mm 18mm 22mm; }`,
    "  html, body { background: #fff !important; }",
    "  body::before { display: none !important; }",
    "  .kw-share { background: #fff !important; }",
    "  .kw-share, .kw-share * { color: #241E1A !important; border-color: #D4CEC8 !important; box-shadow: none !important; animation: none !important; }",
    "  .kw-share .text-muted-foreground, .kw-share .text-muted-foreground *, .kw-share .text-ink-muted, .kw-share .text-sheet-muted { color: #564E48 !important; }",
    "  .kw-share [data-print=hide] { display: none !important; }",
    "  .kw-share [data-print=flow] { display: block !important; padding: 0 !important; margin: 0 !important; }",
    "  .kw-share .sheet { background: #fff !important; padding: 0 !important; aspect-ratio: auto !important; min-height: 0 !important; }",
    "  .kw-share article { max-width: none !important; }",
    "  .kw-share h2, .kw-share h3, .kw-share h4 { break-after: avoid; }",
    "  .kw-share figure, .kw-share tr, .kw-share article article { break-inside: avoid; }",
    "}",
  ].join("\n");
}

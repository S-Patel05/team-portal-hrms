/**
 * Build Blueprint PDF (ENG-10, DOC-STYLE A1 + D4): ONE US Letter page (the pinned kit's page size),
 * a letterhead instead of a cover and running header, no section numbers, no contents, no sign-off
 * or legal pages. The four recommendations (keep / connect / automate / build) sit in a 2x2 grid,
 * each heading carrying the Keep-Connect-Automate-Build scale glyph; the fixed disclaimer closes
 * the page in the disclaimer style.
 *
 * Pure over its input (no DB, no pricing, no network). Body markup comes from the shared block
 * renderer (`renderSpecBlocks`, docKind "blueprint"), so a Blueprint prints exactly the blocks the
 * share page shows. `scale` (1, then smaller) lets the render step fit an over-long Blueprint on
 * one page before giving up; the renderer never truncates content.
 */
import { html, escapeHtml, type RawHtml } from "@/modules/render/html";
import { pageSetupCss, pageSizeFor } from "@/modules/render/page-size";
import type { Block } from "@/modules/specs/model/blocks";
import { COPY_TYPE_LINE, displayHash, type ExportAudience, type ExportDocMeta, type KitSummary } from "../model";
import { baselinedDateLabel, blueprintLayout, controlLineFor, copyLabel, withoutFrameSections } from "../frame";
import { documentTimeZone, formatDocumentDate } from "../dates";

export { blueprintLayout };
import { renderSpecBlocks } from "./spec-blocks-html";
import type { PdfDocument } from "./template";

export interface BlueprintPdfInput {
  meta: ExportDocMeta;
  blocks: readonly Block[];
  audience: ExportAudience;
  kit: KitSummary;
  /** Light-ground logo (data URL). */
  logo: string;
  fontCss: string;
  printCss: string;
  generatedAt: Date;
  generatedBy: string;
  /** GENERATION's fixed Blueprint disclaimer (printed in the disclaimer style). */
  disclaimerText: string;
  /** 1 = house size; the render step tries smaller values when the page overflows. */
  scale?: number;
}

/** Blueprint-only print rules (after print.css). All sizes scale with --bp-scale. */
export const BLUEPRINT_CSS = `
@page blueprint {
  margin: 14mm 16mm 15mm 16mm;
  @top-left { content: none; } @top-right { content: none; }
}
.bp { page: blueprint; --s: var(--bp-scale, 1); font-size: calc(9.5pt * var(--s)); line-height: 1.42; }
.bp p, .bp ul, .bp ol { max-width: none; }
.bp p { margin: 0 0 calc(5pt * var(--s)); }
.bp ul, .bp ol { margin: 0 0 calc(5pt * var(--s)); }
.bp li { margin-bottom: calc(1.5pt * var(--s)); }
.bp-head { display: grid; grid-template-columns: auto 1fr; align-items: end; gap: 0 8mm; border-bottom: 1pt solid #241E1A; padding-bottom: calc(6pt * var(--s)); margin-bottom: calc(10pt * var(--s)); }
.bp-head img { height: 7mm; width: auto; display: block; }
.bp-head dl { margin: 0; display: grid; grid-template-columns: repeat(3, auto); justify-content: end; gap: 1pt 6mm; font-size: calc(7.5pt * var(--s)); }
.bp-head dt { color: var(--doc-muted); }
.bp-head dd { margin: 0; color: var(--doc-text); font-variant-numeric: tabular-nums; }
.bp-head .doc-type { grid-column: 1 / -1; font-size: calc(8pt * var(--s)); color: var(--doc-muted); margin: calc(4pt * var(--s)) 0 0; }
.bp h1 { font-size: calc(19pt * var(--s)); margin: 0 0 calc(6pt * var(--s)); break-before: auto; string-set: none; }
.bp .situation p { font-size: calc(10.5pt * var(--s)); line-height: 1.45; }
.bp h2, .bp h3 { font-family: var(--font-display); font-weight: 600; font-size: calc(11.5pt * var(--s)); margin: calc(8pt * var(--s)) 0 calc(3pt * var(--s)); display: flex; align-items: center; gap: 6pt; flex-wrap: wrap; }
.bp-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 8mm; margin-top: calc(4pt * var(--s)); }
.bp-item { break-inside: avoid; border-top: 1pt solid #241E1A; padding-top: calc(4pt * var(--s)); margin-bottom: calc(6pt * var(--s)); }
.bp-item h3 { margin-top: 0; }
.bp .callout.disclaimer { margin: calc(8pt * var(--s)) 0 0; padding: calc(6pt * var(--s)) calc(9pt * var(--s)); font-size: calc(8pt * var(--s)); }
.bp-foot { margin-top: calc(6pt * var(--s)); font-size: calc(7pt * var(--s)); color: var(--doc-muted); font-variant-numeric: tabular-nums; }
`;

/** H2 → H3 inside grid cells (one heading level per cell, styled as the cell title). */
const asCellHeading = (b: Block): Block => (b.type === "heading" ? { ...b, level: 3 } : b);

export function buildBlueprintPdfDocument(input: BlueprintPdfInput): PdfDocument {
  const { meta, kit } = input;
  const { blocks } = withoutFrameSections({ blocks: [...input.blocks] });
  const parts = blueprintLayout(blocks);
  const opts = { docKind: "blueprint" as const, numbered: false, disclaimerText: input.disclaimerText };
  const omitted: string[] = [];
  const render = (bs: Block[], idPrefix: string) => {
    const r = renderSpecBlocks(bs, { ...opts, idPrefix });
    omitted.push(...r.omittedBlockIds);
    return r;
  };
  const lead = render(parts.lead, "l-");
  const cells = parts.grid.map((cell, i) => render(cell.map(asCellHeading), `g${i}-`));
  const rest = render(parts.rest, "r-");

  // Calendar dates in the document's declared time zone (the pinned kit's), never the server's.
  const zone = documentTimeZone(meta.timeZone ?? kit.timeZone);
  const date = meta.baselinedAt ? baselinedDateLabel(meta, kit.timeZone) : formatDocumentDate(input.generatedAt, zone);
  const copy = copyLabel(input.audience);
  const facts: [string, string][] = [
    ["Document", meta.documentNumber],
    ["Client", meta.clientName],
    ["Version", meta.versionLabel],
    ["Date", date],
    ["Prepared by", meta.preparedBy.name],
    ["Copy", copy],
  ];
  const control = controlLineFor(meta, input.audience, kit.companyName, date);
  const body: RawHtml = html`<section class="bp">
<span class="doc-control-source">${control}</span>
<header class="bp-head">
<img src="${input.logo}" alt="${kit.companyName}">
<dl>${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
<p class="doc-type">Build Blueprint for ${meta.clientName} · ${meta.projectName}</p>
</header>
<div class="situation">${lead.body}</div>
${cells.length ? html`<div class="bp-grid">${cells.map((c) => html`<div class="bp-item">${c.body}</div>`)}</div>` : ""}
${rest.body}
<p class="bp-foot">${COPY_TYPE_LINE[input.audience]} Content hash ${displayHash(meta.contentHash)} · Brand kit v${kit.version} · Exported ${formatDocumentDate(input.generatedAt, zone)} by ${input.generatedBy}</p>
</section>`;

  const pageSize = pageSizeFor("blueprint", kit);
  const scale = Math.max(0.6, Math.min(1, input.scale ?? 1));
  const css = `${lead.css}\n${BLUEPRINT_CSS}\n.bp{--bp-scale:${scale}}`;
  const htmlDoc = `<!doctype html><html lang="en-US"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"><title>${escapeHtml(`${meta.documentNumber} ${meta.title}`)}</title><style>${input.fontCss}</style><style>${pageSetupCss(pageSize)}</style><style>${input.printCss}</style><style>${css}</style></head><body>${body.value}</body></html>`;
  return { html: htmlDoc, omittedBlockIds: omitted, tocEntries: 0, pageSize };
}

/** Scales tried, in order, to keep a Blueprint on one page (house size first). */
export const BLUEPRINT_FIT_SCALES = [1, 0.92, 0.85, 0.78] as const;

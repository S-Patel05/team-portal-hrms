/**
 * Build Blueprint DOCX (ENG-10, DOC-03): the same content as the one-page PDF in Word. One section,
 * one page: a letterhead table (logo, document number, client, version, date, prepared by, copy)
 * instead of a cover and running header, unnumbered body blocks (headings keep the Keep / Connect /
 * Automate / Build word, DOC-STYLE D5 DOCX fallback), the fixed disclaimer, and a small footer
 * with the controlled-copy line. No contents, sign-off or legal pages.
 */
import { Footer, Header, Paragraph, Table, TableRow, TextRun, WidthType, type FileChild } from "docx";
import type { Block } from "@/modules/specs/model/blocks";
import { blueprintLayout } from "../frame";
import { renderBlocks, type BlockAssets } from "./blocks";
import { NO_BORDERS, cell, para, textRuns, type RenderCtx } from "./primitives";
import { fitWidth, imageDimensions, sniffType } from "./images";
import { imageRun } from "./primitives";
import { COLOR, SIZE } from "./theme";
import { controlLine, copyTypeOf } from "./frame";
import type { DocxRenderInput } from "./types";

export function blueprintLetterhead(input: DocxRenderInput, ctx: RenderCtx): FileChild[] {
  const { view, kit } = input;
  const logoType = kit.logo ? sniffType(kit.logo.data) : null;
  const logo = kit.logo && logoType ? imageRun(kit.logo, fitWidth(imageDimensions({ ...kit.logo, type: logoType }), 150), { name: `${kit.companyName} logo`, description: `${kit.companyName} logo` }) : null;
  const facts: [string, string][] = [
    ["Document", input.documentNumber],
    ["Client", input.clientName],
    ["Version", view.versionLabel],
    ...(input.documentDate ? ([["Date", input.documentDate]] as [string, string][]) : []),
    ["Prepared by", input.preparedBy.name],
    ["Copy", copyTypeOf(input)],
  ];
  const left = Math.round(ctx.width * 0.38);
  const right = ctx.width - left;
  const out: FileChild[] = [
    new Table({
      width: { size: ctx.width, type: WidthType.DXA },
      columnWidths: [left, right],
      borders: NO_BORDERS,
      rows: [
        new TableRow({
          children: [
            cell({ width: left, bare: true, children: [new Paragraph({ children: logo ? [logo] : [new TextRun({ text: kit.companyName, bold: true, size: SIZE.h3 })] })] }),
            cell({
              width: right,
              bare: true,
              children: facts.map(([k, v]) => new Paragraph({ style: "TableText", children: [new TextRun({ text: `${k}: `, size: SIZE.small, color: COLOR.muted }), ...textRuns(v, { size: SIZE.small })] })),
            }),
          ],
        }),
      ],
    }),
    para(`Build Blueprint for ${input.clientName}${view.projectName ? ` · ${view.projectName}` : ""}`, { size: SIZE.small, color: COLOR.muted, before: 60, after: 120 }),
  ];
  return out;
}

export function blueprintFooter(input: DocxRenderInput): Footer {
  // DOC-STYLE D7: the same Blueprint control line as the PDF when the exports job provides it.
  return new Footer({ children: [para(input.footerLine ?? `${controlLine(input)} · ${input.kit.companyName}`, { size: SIZE.small, color: COLOR.muted })] });
}

export function blankBlueprintHeader(): Header {
  return new Header({ children: [new Paragraph({ children: [] })] });
}

/** Body: lead (headline, situation), the four recommendations as a 2x2 grid (as in the PDF), then discovery, next step and the disclaimer. */
export function blueprintBody(blocks: readonly Block[], ctx: RenderCtx, assets: BlockAssets): FileChild[] {
  const layout = blueprintLayout(blocks);
  const half = Math.floor(ctx.width / 2);
  const cellCtx: RenderCtx = { ...ctx, width: half - 240 };
  const cells = layout.grid.map((cellBlocks) => {
    const children = renderBlocks(cellBlocks.map((b) => (b.type === "heading" ? { ...b, level: 3 as const } : b)), cellCtx, assets, { numbered: false }).filter((c): c is Paragraph => c instanceof Paragraph);
    return cell({ width: half, bare: true, children: children.length ? children : [new Paragraph({ children: [] })] });
  });
  const rows: TableRow[] = [];
  for (let i = 0; i < cells.length; i += 2) {
    const pair = cells.slice(i, i + 2);
    if (pair.length === 1) pair.push(cell({ width: half, bare: true, children: [new Paragraph({ children: [] })] }));
    rows.push(new TableRow({ cantSplit: true, children: pair }));
  }
  return [
    ...renderBlocks(layout.lead, ctx, assets, { numbered: false }),
    ...(rows.length ? [new Table({ width: { size: half * 2, type: WidthType.DXA }, columnWidths: [half, half], borders: NO_BORDERS, rows })] : []),
    ...renderBlocks(layout.rest, ctx, assets, { numbered: false }),
  ];
}

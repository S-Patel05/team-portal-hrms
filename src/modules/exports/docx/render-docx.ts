import "server-only";
/**
 * DOCX renderer (DOC-03): spec/proposal audience view → branded, controlled-copy .docx.
 *
 * Pure over its input: no DB, no pricing, no network. The exports job builds a
 * `DocxRenderInput` (audience view minted by the specs/proposals module, pinned brand-kit
 * snapshot, resolved images and diagram rasters), calls `renderDocx`, stores the bytes with
 * the storage port and records the sha256 (DOC-06: re-serve, never re-render).
 *
 * Structure (mirrors the PDF): cover (own section, no header/footer) → document control →
 * contents (TOC field) → body blocks → sign-off → legal appendix. Main section page numbers
 * start at 1; footer shows "Page X of Y" counted within the main section.
 */
import { createHash } from "node:crypto";
import { CharacterSet, Document, DocumentProtectionType, Packer, Paragraph, TextRun, type FileChild, type IStylesOptions } from "docx";
import { estimatePageNumbers, estimatePageNumbersWith, layoutDocument } from "docx/layout";
import { NUMBERING_CONFIG, renderBlocks, type BlockAssets } from "./blocks";
import { blankFooter, blankHeader, commercialTerms, contents, coverPage, documentControl, legalAppendix, mappingAppendix, runningFooter, runningHeader, signOff, KIND_TITLE } from "./frame";
import { splitBackMatter } from "../frame";
import type { RenderCtx } from "./primitives";
import { blankBlueprintHeader, blueprintBody, blueprintFooter, blueprintLetterhead } from "./blueprint";
import { COMMERCIAL_BLOCK_ID, withCommercialSlot } from "../commercial-layout";
import { COLOR, FONTS, LINE, MARGIN, PAGE, SIZE, contentWidth, type FontPair } from "./theme";
import { audienceOf, type DocxRenderInput, type DocxRenderResult } from "./types";
import { APP_NAME } from "@/config/brand";

/**
 * `compact` is the one-page Build Blueprint (ENG-10): same faces and body size (11 pt is never
 * shrunk), tighter heading and paragraph spacing so the recommendation fits one page in Word too.
 */
export function docxStyles(f: FontPair, opts: { compact?: boolean; bodySize?: number } = {}): IStylesOptions {
  const heading = (size: number, before: number, after: number) => ({
    run: { font: f.heading, size, bold: true, color: COLOR.ink },
    paragraph: { spacing: { before, after, line: 240 }, keepNext: true, keepLines: true },
  });
  const c = opts.compact;
  return {
    default: {
      document: { run: { font: f.body, size: opts.bodySize ?? SIZE.body, color: COLOR.ink }, paragraph: { spacing: { after: c ? 80 : 120, line: c ? 252 : LINE } } },
      title: { run: { font: f.heading, size: SIZE.title, bold: true, color: COLOR.ink }, paragraph: { spacing: { before: 0, after: 240, line: 240 }, keepNext: true } },
      heading1: c ? heading(SIZE.h2 + 4, 0, 80) : heading(SIZE.h1, 480, 160),
      heading2: c ? heading(SIZE.h3, 120, 40) : heading(SIZE.h2, 320, 120),
      heading3: heading(SIZE.h3, 240, 80),
      hyperlink: { run: { color: COLOR.ink, underline: { type: "single", color: COLOR.muted } } },
    },
    paragraphStyles: [
      // Front-matter headings look like H1/H2 but carry no outline level, so they stay out of the TOC.
      { id: "FrontHeading", name: "Front Heading", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: f.heading, size: SIZE.h1, bold: true }, paragraph: { spacing: { before: 0, after: 200 }, keepNext: true } },
      { id: "FrontHeading2", name: "Front Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: f.heading, size: SIZE.h3, bold: true }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true } },
      { id: "Caption", name: "Caption", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: f.body, size: SIZE.small, color: COLOR.muted, bold: true }, paragraph: { spacing: { before: 120, after: 80 } } },
      { id: "TableText", name: "Table Text", basedOn: "Normal", next: "TableText", quickFormat: true, run: { size: SIZE.table }, paragraph: { spacing: { before: 0, after: 40, line: 252 } } },
      { id: "TOC1", name: "toc 1", basedOn: "Normal", next: "Normal", run: { bold: true, size: SIZE.body }, paragraph: { spacing: { before: 120, after: 40 } } },
      { id: "TOC2", name: "toc 2", basedOn: "Normal", next: "Normal", run: { size: SIZE.table }, paragraph: { indent: { left: 360 }, spacing: { after: 20 } } },
      { id: "TOC3", name: "toc 3", basedOn: "Normal", next: "Normal", run: { size: SIZE.table, color: COLOR.muted }, paragraph: { indent: { left: 720 }, spacing: { after: 20 } } },
    ],
  };
}

/** Body sizes (half-points) tried after 11 pt when a Blueprint overflows its page (10 pt, then 9.5 pt; the PDF uses 9.5 pt). */
const BLUEPRINT_BODY_SIZES = [20, 19] as const;

/** Tighter margins for the one-page Blueprint (twips: 0.55in top/bottom, 0.65in sides). */
const BLUEPRINT_MARGIN = { top: 792, bottom: 792, left: 936, right: 936, header: 360, footer: 360 };

export async function renderDocx(input: DocxRenderInput): Promise<DocxRenderResult> {
  const opts = input.options ?? {};
  const pageSize = opts.pageSize ?? "letter";
  const fontMode = opts.fontMode ?? "safe";
  if (fontMode === "brand" && !opts.brandFonts) throw new Error("fontMode 'brand' needs options.brandFonts");
  const fonts = FONTS[fontMode];

  // Defence in depth: the audience view should already lack pricing_ref for non-pricing actors,
  // but DOCX never renders it for anyone.
  const omittedBlockIds = input.view.blocks.filter((b) => b.type === "pricing_ref").map((b) => b.id);
  // Priced copies only: the numbered "Commercial terms" H1 before "Next steps" (DOC-STYLE A3), as in the PDF.
  // Proposal Appendix B (requirements by option) leaves the body BEFORE numbering and prints after the terms, as in the PDF.
  const split = splitBackMatter(
    input.view.blocks.filter((b) => b.type !== "pricing_ref"),
    input.kind,
  );
  const blocks = withCommercialSlot(split.blocks, input.commercial);
  const mapping = split.back.mapping ?? [];

  // Resolve media up front (async), so block rendering stays synchronous and deterministic.
  const assets: BlockAssets = { images: new Map(), diagrams: new Map() };
  for (const b of [...blocks, ...mapping]) {
    if (b.type === "image" && b.fileId && input.resolveImage && !assets.images.has(b.fileId)) assets.images.set(b.fileId, await input.resolveImage(b.fileId));
    if (b.type === "diagram" && input.renderDiagram) assets.diagrams.set(b.id, await input.renderDiagram(b.source));
  }

  const build = (updateFields: boolean, bodySize?: number) => {
    const ctx: RenderCtx = { width: input.kind === "blueprint" ? PAGE[pageSize].width - BLUEPRINT_MARGIN.left - BLUEPRINT_MARGIN.right : contentWidth(pageSize), fonts, tableNo: 0, figureNo: 0, listNo: 0, counters: {} };
    const page = { size: PAGE[pageSize], margin: MARGIN };
    const howToRead = input.frontMatter?.howToRead ?? null;
    const front: FileChild[] = howToRead?.length
      ? [new Paragraph({ style: "FrontHeading", children: [new TextRun("How to read this document")] }), ...renderBlocks(howToRead, ctx, assets, { numbered: false })]
      : [];
    const blueprint = input.kind === "blueprint";
    // A Build Blueprint is one page: letterhead + unnumbered body, no cover, contents, sign-off or legal pages (ENG-10).
    const body: FileChild[] = blueprint
      ? [...blueprintLetterhead(input, ctx), ...blueprintBody(blocks, ctx, assets)]
      : [...documentControl(input, ctx), ...front, ...contents(), ...renderBlocks(blocks, ctx, assets, { after: (id, c) => (id === COMMERCIAL_BLOCK_ID ? commercialTerms(input, c) : []) }), ...signOff(input, ctx), ...legalAppendix(input), ...mappingAppendix(renderBlocks(mapping, ctx, assets, { numbered: false }))];
    const baselined = input.view.state === "baselined";
    return new Document({
      title: input.view.title,
      subject: `${input.kind === "proposal" && input.proposal?.docKind === "brief" ? "Requirements brief" : KIND_TITLE[input.kind]} — ${input.clientName}`,
      creator: `${input.kit.companyName} (${APP_NAME})`,
      lastModifiedBy: APP_NAME,
      description: `Controlled copy. Version ${input.view.versionLabel}. SHA-256 ${input.view.contentHash ?? "pending"}.`,
      keywords: [input.documentNumber, input.view.versionLabel, input.view.contentHash ?? ""].filter(Boolean).join(" "),
      customProperties: [
        { name: "Document Number", value: input.documentNumber },
        { name: "Version", value: input.view.versionLabel },
        { name: "Content Hash", value: input.view.contentHash ?? "pending" },
        { name: "Brand Kit Version", value: String(input.kit.version) },
        { name: "Audience", value: audienceOf(input.view) },
      ],
      styles: docxStyles(fonts, { compact: blueprint, bodySize }),
      numbering: { config: NUMBERING_CONFIG },
      fonts:
        fontMode === "brand" && opts.brandFonts
          ? [
              { name: fonts.heading, data: Buffer.from(opts.brandFonts.heading), characterSet: CharacterSet.ANSI },
              { name: fonts.body, data: Buffer.from(opts.brandFonts.body), characterSet: CharacterSet.ANSI },
            ]
          : undefined,
      features: { updateFields },
      // Safe fonts: exact layout. Brand fonts (variable TTFs, synthesised bold) stop the exact
      // estimator, so fall back to its best guess for the cached TOC and let Word refresh on open.
      pageNumbers: fontMode === "brand" ? estimatePageNumbersWith({ guess: true }) : estimatePageNumbers,
      // Word cannot refresh fields in a read-only document, so never combine the two.
      protection: (opts.readOnly ?? (baselined && !updateFields)) ? { type: DocumentProtectionType.READ_ONLY } : undefined,
      sections: blueprint
        ? [
            {
              properties: { page: { ...page, margin: BLUEPRINT_MARGIN, pageNumbers: { start: 1 } } },
              headers: { default: blankBlueprintHeader() },
              footers: { default: blueprintFooter(input) },
              children: body,
            },
          ]
        : [
            {
              properties: { page: { ...page, pageNumbers: { start: 1 } } },
              headers: { default: blankHeader() },
              footers: { default: blankFooter() },
              children: coverPage(input, ctx),
            },
            {
              properties: { page: { ...page, pageNumbers: { start: 1 } } },
              headers: { default: runningHeader(input) },
              footers: { default: runningFooter(input) },
              children: body,
            },
          ],
    });
  };

  const pagesOf = (d: Document): number | null => {
    if (fontMode !== "safe") return null;
    try {
      const layout = layoutDocument(d);
      return layout.stoppedAt ? null : layout.pages.length;
    } catch {
      return null;
    }
  };
  let doc = build(opts.updateFieldsOnOpen ?? false);
  let estimatedPages = pagesOf(doc);
  let bodySize: number | undefined;
  // The Build Blueprint is one page (ENG-10): at 11 pt first, then one and a half points smaller at most.
  if (input.kind === "blueprint") {
    for (const size of BLUEPRINT_BODY_SIZES) {
      if (estimatedPages !== null && estimatedPages <= 1) break;
      bodySize = size;
      doc = build(opts.updateFieldsOnOpen ?? false, size);
      estimatedPages = pagesOf(doc);
    }
  }
  const tocExact = estimatedPages !== null;
  // If the estimator could not lay out everything, the cached TOC still lists every heading but
  // some page numbers are blank: ask Word to refresh fields on open.
  if (!tocExact && opts.updateFieldsOnOpen === undefined) doc = build(true, bodySize);

  const bytes = await Packer.toBuffer(doc);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex"), estimatedPages, tocExact, omittedBlockIds };
}


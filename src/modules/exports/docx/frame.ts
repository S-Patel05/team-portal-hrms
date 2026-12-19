/**
 * Document frame around the spec body: cover, document control, contents (TOC field),
 * running header/footer, sign-off block and the legal appendix (DOC-02 structure, DOC-03).
 */
import {
  AlignmentType,
  Footer,
  Header,
  PageBreak,
  PageNumber,
  Paragraph,
  PositionalTab,
  PositionalTabAlignment,
  PositionalTabLeader,
  PositionalTabRelativeTo,
  Table,
  TableOfContents,
  TableRow,
  TextRun,
  WidthType,
  HeadingLevel,
  type FileChild,
} from "docx";
import { NO_BORDERS, cell, gridTable, imageRun, kvRow, para, table, textRuns, type RenderCtx } from "./primitives";
import { fitWidth, imageDimensions, sniffType } from "./images";
import { COLOR, SIZE } from "./theme";
import { audienceOf, type DocumentKind, type DocxRenderInput, type RasterImage } from "./types";
import { commercialParts } from "../commercial-layout";
import { SIGNOFF_FIELDS, DRAFT_SIGNOFF_NOTICE, MAPPING_APPENDIX_TITLE, copyLabel, signOffCopy } from "../frame";
import { displayHash } from "../model";

export const KIND_TITLE: Record<DocumentKind, string> = {
  spec: "Requirements specification",
  proposal: "Proposal",
  blueprint: "Build Blueprint",
};

export const AUDIENCE_LABEL = { client: "Client copy", internal: "Internal copy", reviewer: "Reviewer copy", manager: "Manager copy" } as const;

export function shortHash(hash: string | null): string {
  return hash ? hash.slice(0, 12) : "pending";
}

/** The controlled-copy line used in the running header and on the sign-off block (short enough for one line). */
export function controlLine(input: DocxRenderInput): string {
  const { view } = input;
  return `Controlled copy · ${view.versionLabel} · ${shortHash(view.contentHash)}`;
}

/** The copy type as the PDF prints it (one mapping, `copyLabel`); the view's audience when no export audience is given. */
export function copyTypeOf(input: DocxRenderInput): string {
  return input.copyType ? copyLabel(input.copyType) : AUDIENCE_LABEL[audienceOf(input.view)];
}

const basedOnText = (input: DocxRenderInput): string | null => {
  const b = input.proposal?.basedOn;
  return b ? [b.documentNumber, b.versionLabel].filter(Boolean).join(" ") || b.title : null;
};

// A superseded version was baselined once and is still an immutable, signable record.
const isBaselined = (state: string) => state === "baselined" || state === "superseded";

function sizedImage(img: RasterImage, widthPx: number, name: string) {
  const type = sniffType(img.data);
  if (!type) return null;
  return imageRun(img, fitWidth(imageDimensions({ ...img, type }), widthPx), { name, description: name });
}

// ---------------------------------------------------------------- cover

export function coverPage(input: DocxRenderInput, ctx: RenderCtx): FileChild[] {
  const { view, kit } = input;
  const brief = input.kind === "proposal" && input.proposal?.docKind === "brief";
  const out: FileChild[] = [];
  const logo = kit.logo ? sizedImage(kit.logo, 200, `${kit.companyName} logo`) : null;
  out.push(new Paragraph({ spacing: { after: 1800 }, children: logo ? [logo] : [new TextRun({ text: kit.companyName, bold: true, size: SIZE.h2 })] }));
  // The document type in plain muted text (DOC-STYLE D4: no eyebrow, no letter-spaced kicker, no orange rule).
  out.push(para(brief ? "Requirements brief" : KIND_TITLE[input.kind], { size: SIZE.body, color: COLOR.muted, after: 160 }));
  out.push(new Paragraph({ style: "Title", children: textRuns(view.title) }));
  out.push(para(`Prepared for ${input.clientName}`, { size: SIZE.h3, color: COLOR.graphite, after: 120 }));
  if (view.projectName && view.projectName !== view.title) out.push(para(view.projectName, { size: SIZE.body, color: COLOR.muted, after: 720 }));
  else out.push(para("", { after: 720 }));

  const status = isBaselined(view.state) ? "Baselined" : `${view.state[0].toUpperCase()}${view.state.slice(1)} (not baselined)`;
  const copy = `${copyTypeOf(input)}, controlled copy (DOCX). The PDF with the matching hash is the reference.`;
  // DOC-STYLE D4: a proposal's facts are Proposal / Based on / Issued / Valid until (never money).
  const meta: [string, string][] =
    input.kind === "proposal"
      ? [
          [brief ? "Brief" : "Proposal", `${input.documentNumber} ${view.versionLabel}`],
          ["Based on", basedOnText(input) ?? "The baselined specification"],
          ["Issued", input.issuedOn ?? input.generatedAt],
          // A Brief is not an offer: it states no validity.
          ...(brief ? [] : ([["Valid until", input.proposal?.validUntil ?? "Not stated"]] as [string, string][])),
          ["Status", status],
          ["Copy", copy],
          ["Prepared by", `${input.preparedBy.name}, ${input.preparedBy.role}`],
        ]
      : [
          ["Document", input.documentNumber],
          ["Version", view.versionLabel],
          ["Status", status],
          ["Content hash", shortHash(view.contentHash)],
          ["Copy", copy],
          ["Prepared by", `${input.preparedBy.name}, ${input.preparedBy.role}`],
          ["Generated", input.generatedAt],
        ];
  const w: [number, number] = [2000, ctx.width - 2000];
  out.push(
    new Table({
      width: { size: ctx.width, type: WidthType.DXA },
      columnWidths: w,
      borders: NO_BORDERS,
      rows: meta.map(
        ([k, v]) =>
          new TableRow({
            children: [
              cell({ width: w[0], bare: true, children: [para(k, { style: "TableText", size: SIZE.small, color: COLOR.muted, bold: true })] }),
              cell({ width: w[1], bare: true, children: [para(v, { style: "TableText", size: SIZE.body })] }),
            ],
          }),
      ),
    }),
  );
  out.push(para("", { after: 1200 }));
  out.push(
    para(
      `Confidential. Prepared by ${kit.companyName} for ${input.clientName}. ${copyTypeOf(input)}.`,
      { size: SIZE.small, color: COLOR.muted },
    ),
  );
  out.push(para(`${kit.companyName} · ${kit.location} · ${kit.website.replace(/^https?:\/\//, "")} · ${kit.email}`, { size: SIZE.small, color: COLOR.muted }));
  return out;
}

// ---------------------------------------------------------------- document control

export function documentControl(input: DocxRenderInput, ctx: RenderCtx): FileChild[] {
  const { view, kit } = input;
  const w: [number, number] = [2600, ctx.width - 2600];
  // Values, including the content hash, stay in the body face (DOC-STYLE D3: no monospace costume).
  const v = (t: string) => [new Paragraph({ style: "TableText", children: textRuns(t, { size: SIZE.table }) })];
  const out: FileChild[] = [new Paragraph({ style: "FrontHeading", children: [new TextRun("Document control")] })];
  const status = isBaselined(view.state) ? "Baselined (immutable)" : `${view.state} — not baselined; content may change`;
  const noun = input.kind === "proposal" && input.proposal?.docKind === "brief" ? "Brief" : "Proposal";
  const rows =
    input.kind === "proposal"
      ? [
          // DOC-STYLE D4 proposal control rows
          kvRow(`${noun} ID`, v(input.documentNumber), w),
          kvRow(noun, v(view.title), w),
          kvRow("Client", v(`${input.clientName} · ${view.projectName}`), w),
          kvRow("Version", v(`${view.versionLabel} · ${status}`), w),
          kvRow("Based on spec (ID, version)", v(basedOnText(input) ?? "The baselined specification named in section 3"), w),
          kvRow("Spec content hash", v(input.proposal?.basedOn?.contentHash ?? "Not recorded in this version"), w),
          noun === "Brief"
            ? kvRow("Issued", v(input.issuedOn ?? input.generatedAt), w)
            : kvRow("Issued / Valid until", v(`${input.issuedOn ?? input.generatedAt} / ${input.proposal?.validUntil ?? "not stated"}`), w),
          kvRow("Content hash (SHA-256)", v(view.contentHash ? displayHash(view.contentHash) : "pending (version not yet saved)"), w),
          kvRow("Prepared by", v(`${input.preparedBy.name}, ${input.preparedBy.role}`), w),
          ...(input.signatories[1]?.name ? [kvRow("Client decision-maker", v(`${input.signatories[1].name}${input.signatories[1].role ? `, ${input.signatories[1].role}` : ""}`), w)] : []),
          kvRow("Copy type", v(copyTypeOf(input)), w),
          kvRow("Brand and legal kit", v(`Version ${kit.version}`), w),
          kvRow("Generated", v(`${input.generatedAt} by ${input.generatedBy}`), w),
        ]
      : [
          kvRow("Title", v(view.title), w),
          kvRow("Document number", v(input.documentNumber), w),
          kvRow("Client", v(input.clientName), w),
          kvRow("Project", v(view.projectName), w),
          kvRow("Version", v(view.versionLabel), w),
          kvRow("Status", v(status), w),
          kvRow("Content hash (SHA-256)", v(view.contentHash ?? "pending (version not yet saved)"), w),
          kvRow("Copy", v(copyTypeOf(input)), w),
          // The counsel-review flag is admin-only and never printed (kits README 4.3).
          kvRow("Brand and legal kit", v(`Version ${kit.version}`), w),
          kvRow("Generated", v(`${input.generatedAt} by ${input.generatedBy}`), w),
        ];
  out.push(table(rows, w));
  out.push(
    para(
      "This is a controlled copy. The content hash identifies the exact version; any copy whose content does not match this hash is not the agreed document.",
      { size: SIZE.small, color: COLOR.muted, before: 80 },
    ),
  );
  if (input.revisions.length) {
    out.push(new Paragraph({ style: "FrontHeading2", children: [new TextRun("Revision history")] }));
    out.push(gridTable([["Version", "Date", "Author", "Summary"], ...input.revisions.map((r) => [r.version, r.date, r.author, r.summary])], ctx, { widths: split(ctx.width, [0.12, 0.16, 0.2, 0.52]) }));
  }
  if (input.reviewers?.length) {
    out.push(new Paragraph({ style: "FrontHeading2", children: [new TextRun("Reviewers")] }));
    out.push(gridTable([["Name", "Role", "Decision"], ...input.reviewers.map((r) => [r.name, r.role, r.decision])], ctx, { widths: split(ctx.width, [0.34, 0.33, 0.33]) }));
  }
  return out;
}

export function split(total: number, fractions: number[]): number[] {
  const ws = fractions.map((f) => Math.floor(f * total));
  ws[ws.length - 1] += total - ws.reduce((a, b) => a + b, 0);
  return ws;
}

// ---------------------------------------------------------------- contents

export function contents(): FileChild[] {
  return [
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({ style: "FrontHeading", children: [new TextRun("Contents")] }),
    // Real Word TOC field. docx writes cached entries (bookmarked headings) as the field result,
    // and `pageNumbers: estimatePageNumbers` on the Document fills in their page numbers, so the
    // list is complete in LibreOffice, Google Docs and Word before any field update (the static
    // fallback). Word replaces it when the user (or updateFields) refreshes the field.
    new TableOfContents("Contents", { hyperlink: true, headingStyleRange: "1-2" }),
    para("In Word, right-click the contents and choose Update Field after editing the document.", { size: SIZE.small, color: COLOR.muted, before: 120 }),
    new Paragraph({ children: [new PageBreak()] }),
  ];
}

// ---------------------------------------------------------------- header / footer

export function runningHeader(input: DocxRenderInput): Header {
  const draft = !isBaselined(input.view.state);
  return new Header({
    children: [
      new Paragraph({
        border: { bottom: { style: "single", size: 4, color: COLOR.rule, space: 4 } },
        children: [
          new TextRun({ text: `${input.documentNumber}  ·  ${input.view.title}`, size: SIZE.small, color: COLOR.muted }),
          new TextRun({
            children: [new PositionalTab({ alignment: PositionalTabAlignment.RIGHT, relativeTo: PositionalTabRelativeTo.MARGIN, leader: PositionalTabLeader.NONE })],
          }),
          // Accent as TEXT is the brand text (#B53700); signal orange itself is never text on white (DOC-STYLE D1).
          ...(draft ? [new TextRun({ text: "DRAFT  ·  ", size: SIZE.small, bold: true, color: COLOR.accentText })] : []),
          new TextRun({ text: controlLine(input), size: SIZE.small, color: COLOR.graphite }),
        ],
      }),
    ],
  });
}

export function runningFooter(input: DocxRenderInput): Footer {
  // "Confidential" is printed on the cover only (DOC-STYLE D7); drafts carry "Not for signature" (D6).
  const state = isBaselined(input.view.state) ? "" : "  ·  Not for signature";
  // DOC-STYLE D7: the same control line as the PDF footer when the exports job provides it.
  const left = input.footerLine ? `${input.footerLine}${state}` : `${input.kit.companyName}  ·  ${input.clientName}${state}`;
  return new Footer({
    children: [
      new Paragraph({
        children: [
          new TextRun({ text: left, size: SIZE.small, color: COLOR.muted }),
          new TextRun({
            children: [new PositionalTab({ alignment: PositionalTabAlignment.RIGHT, relativeTo: PositionalTabRelativeTo.MARGIN, leader: PositionalTabLeader.NONE })],
          }),
          new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES_IN_SECTION], size: SIZE.small, color: COLOR.muted }),
        ],
      }),
    ],
  });
}

/** Empty header/footer for the cover section. */
export const blankHeader = () => new Header({ children: [new Paragraph({})] });
export const blankFooter = () => new Footer({ children: [new Paragraph({})] });

// ---------------------------------------------------------------- sign-off

export function signOff(input: DocxRenderInput, ctx: RenderCtx): FileChild[] {
  const { view, kit } = input;
  const parties = input.signatories.length ? input.signatories : [];
  // The same words as the PDF (one table in exports/frame.ts): SRS sign-off vs proposal acceptance of the ticked option.
  const copy = signOffCopy({ kind: input.kind, versionLabel: view.versionLabel, versionState: view.state, contentHash: view.contentHash ?? "", proposal: input.proposal ?? null });
  const out: FileChild[] = [
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(copy.heading)] }),
  ];
  if (!isBaselined(view.state)) {
    // Same rule as the PDF: only a baselined version can be signed (DOC-STYLE D6).
    out.push(para(DRAFT_SIGNOFF_NOTICE, { color: COLOR.muted, after: 240 }));
    return out;
  }
  if (copy.optionRow) {
    // DOC-STYLE D10: "Option selected" with one empty box per option name, above the two-party grid.
    out.push(para(`${copy.optionRow.label} (tick one)`, { bold: true, after: 60, keepNext: true }));
    for (const name of copy.optionRow.options) out.push(para(`\u2610  ${name}`, { after: 40, keepNext: true }));
  }
  out.push(para(copy.statement ?? "", { after: 240, before: copy.optionRow ? 120 : 0 }));
  if (!parties.length) return out;
  const colW = Math.floor(ctx.width / parties.length);
  const widths = parties.map((_, i) => (i === parties.length - 1 ? ctx.width - colW * (parties.length - 1) : colW));
  const isOwnCompany = (i: number) => i === 0;

  const row = (render: (i: number) => Paragraph[], shade?: string, header = false) =>
    new TableRow({ cantSplit: true, tableHeader: header, children: parties.map((_, i) => cell({ width: widths[i], shade, children: render(i) })) });

  const sigImage = (i: number): Paragraph[] => {
    const img = isOwnCompany(i) && kit.signature ? sizedImage(kit.signature, 180, "Authorised signature") : null;
    return [
      para(SIGNOFF_FIELDS.signature, { size: SIZE.small, color: COLOR.muted, bold: true }),
      new Paragraph({
        spacing: { before: img ? 60 : 720, after: 60 },
        border: { bottom: { style: "single", size: 6, color: COLOR.ink, space: 2 } },
        children: img ? [img] : [],
      }),
    ];
  };
  const field = (label: string, value: (i: number) => string) => (i: number) => [
    para(label, { style: "TableText", size: SIZE.small, color: COLOR.muted, bold: true, after: 20 }),
    para(value(i) || " ", { style: "TableText", size: SIZE.table }),
  ];
  const stamp = (i: number): Paragraph[] => {
    const img = isOwnCompany(i) && kit.stamp ? sizedImage(kit.stamp, 110, "Company seal") : null;
    return [
      para(isOwnCompany(i) ? "Company seal" : "Company stamp (if applicable)", { size: SIZE.small, color: COLOR.muted, bold: true }),
      new Paragraph({ spacing: { before: img ? 60 : 960 }, children: img ? [img] : [] }),
    ];
  };

  out.push(
    table(
      [
        row((i) => [para(parties[i].organisation, { style: "TableText", bold: true, size: SIZE.table })], COLOR.paper, true),
        row(sigImage),
        row(field(SIGNOFF_FIELDS.name, (i) => parties[i].name)),
        row(field(SIGNOFF_FIELDS.title, (i) => parties[i].role)),
        row(field(SIGNOFF_FIELDS.date, () => "")),
        row(stamp),
      ],
      widths,
    ),
  );
  out.push(para(controlLine(input), { size: SIZE.small, color: COLOR.muted, before: 120 }));
  return out;
}

// ---------------------------------------------------------------- commercial terms (PROP-06)

/**
 * Priced copies only (manager / client_priced): the BODY of the commercial section. Its numbered H1 is the body's
 * own `COMMERCIAL_BLOCK_ID` heading, placed before "Next steps" (`withCommercialSlot`), so the section numbers and
 * sits exactly where the PDF and the share page put it. Same parts and order as theirs (`commercialParts`).
 */
export function commercialTerms(input: DocxRenderInput, ctx: RenderCtx): FileChild[] {
  const section = input.commercial;
  if (!section) return [];
  const out: FileChild[] = [];
  for (const part of commercialParts(section)) {
    out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, children: [new TextRun(part.title)] }));
    for (const b of part.blocks) {
      if (b.type === "paragraph") out.push(para(b.text));
      else if (b.type === "list") {
        const instance = ++ctx.listNo;
        for (const item of b.items) out.push(new Paragraph({ numbering: { reference: "kw-bullet", level: 0, instance }, spacing: { after: 60 }, children: textRuns(item) }));
      } else {
        // percent widths -> twips; the last column takes the rounding remainder so the table fills the measure
        const sum = b.widths.reduce((a, w) => a + w, 0);
        const widths = b.widths.map((w) => Math.round((w / sum) * ctx.width));
        widths[widths.length - 1] += ctx.width - widths.reduce((a, w) => a + w, 0);
        out.push(gridTable([b.header, ...b.rows], ctx, { headerRow: true, widths }));
        out.push(para("", { after: 80 }));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- legal appendix

export function legalAppendix(input: DocxRenderInput): FileChild[] {
  const { kit } = input;
  const out: FileChild[] = [
    new Paragraph({ children: [new PageBreak()] }),
    new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(`Appendix A. ${kit.legalTitle}`)] }),
    para(`Inserted verbatim from brand and legal kit version ${kit.version}.`, { size: SIZE.small, color: COLOR.muted }),
  ];
  for (const section of kit.legal) {
    out.push(new Paragraph({ style: "FrontHeading2", children: [new TextRun(section.heading)] })); // not in the TOC
    for (const p of section.paragraphs) out.push(new Paragraph({ alignment: AlignmentType.LEFT, children: textRuns(p) }));
  }
  return out;
}

// ---------------------------------------------------------------- proposal appendix B

/** Proposal Appendix B (DOC-STYLE A3): the requirements-by-option mapping after the terms, unnumbered. */
export function mappingAppendix(body: FileChild[]): FileChild[] {
  if (!body.length) return [];
  return [new Paragraph({ children: [new PageBreak()] }), new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(MAPPING_APPENDIX_TITLE)] }), ...body];
}

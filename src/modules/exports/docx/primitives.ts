/**
 * Small builders shared by block and frame renderers. They encode the docx-js gotchas once:
 * DXA-only widths (table columnWidths AND every cell width), ShadingType.CLEAR, no "\n" in
 * text, page breaks inside paragraphs, keepNext on labels and captions.
 */
import {
  AlignmentType,
  BorderStyle,
  ExternalHyperlink,
  ImageRun,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
  type IBorderOptions,
  type ParagraphChild,
} from "docx";
import type { Inline } from "@/modules/specs/model/blocks";
import { imageDimensions, fitImage, sniffType, type Dimensions } from "./images";
import { BORDER, COLOR, SIZE, type FontPair } from "./theme";
import type { RasterImage } from "./types";

export interface RenderCtx {
  width: number; // content width in DXA
  fonts: FontPair;
  tableNo: number;
  figureNo: number;
  listNo: number;
  counters: Record<string, number>;
}

// ---------------------------------------------------------------- text

/** Split on newlines into separate runs with breaks (never put "\n" into a TextRun). */
export function textRuns(text: string, opts: ConstructorParameters<typeof TextRun>[0] & object = {}): TextRun[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  return lines.map((line, i) => new TextRun({ ...(opts as object), text: line, break: i > 0 ? 1 : undefined }));
}

export function inlineRuns(content: readonly Inline[], ctx: RenderCtx, base: { size?: number; bold?: boolean } = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const c of content) {
    const marks = new Set(c.marks ?? []);
    const opts = {
      bold: base.bold || marks.has("bold") || undefined,
      italics: marks.has("italic") || undefined,
      underline: marks.has("underline") ? {} : undefined,
      strike: marks.has("strike") || undefined,
      font: marks.has("code") ? ctx.fonts.mono : undefined,
      size: marks.has("code") ? (base.size ?? SIZE.body) - 2 : base.size,
    };
    if (c.href && /^(https?:\/\/|mailto:)/i.test(c.href)) {
      out.push(new ExternalHyperlink({ link: c.href, children: textRuns(c.text, { ...opts, style: "Hyperlink" }) }));
    } else {
      out.push(...textRuns(c.text, opts));
    }
  }
  return out;
}

export function para(text: string, opts: { style?: string; bold?: boolean; italics?: boolean; size?: number; color?: string; keepNext?: boolean; after?: number; before?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType]; font?: string } = {}): Paragraph {
  return new Paragraph({
    style: opts.style,
    keepNext: opts.keepNext,
    alignment: opts.align,
    spacing: opts.after !== undefined || opts.before !== undefined ? { after: opts.after, before: opts.before } : undefined,
    children: textRuns(text, { bold: opts.bold, italics: opts.italics, size: opts.size, color: opts.color, font: opts.font }),
  });
}

/** "Label: value" paragraph with a bold lead-in (Given / When / Then, Metric, ...). */
export function leadIn(label: string, value: string, size = SIZE.table, after = 40): Paragraph {
  return new Paragraph({
    style: "TableText",
    spacing: { after },
    children: [new TextRun({ text: `${label} `, bold: true, size }), ...textRuns(value, { size })],
  });
}

export function caption(label: "Table" | "Figure", n: number, text: string, keepNext: boolean): Paragraph {
  return new Paragraph({
    style: "Caption",
    keepNext,
    children: [new TextRun({ text: `${label} ${n}${text ? `. ${text}` : ""}` })],
  });
}

// ---------------------------------------------------------------- tables

const cellBorders = (b: IBorderOptions) => ({ top: b, bottom: b, left: b, right: b });

/** Distribute `total` DXA over columns proportional to content length (sqrt-damped), min 900 each. */
/** A stable requirement key ("REQ-TABL-001", "US-ORDR-004.AC-2"): never broken across lines (DOC-STYLE B1). */
export const REQ_KEY = /^(?:REQ|US|NFR)-[A-Z0-9]+-\d+(?:\.AC-\d+)?$/;

/** Minimum width of a column that holds requirement keys: the key (and its "Requirement" header) on one line. */
const KEY_COLUMN_MIN = 1700;

export function columnWidths(rows: readonly (readonly string[])[], total: number): number[] {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const weights = Array.from({ length: cols }, (_, c) => Math.sqrt(Math.max(4, ...rows.map((r) => Math.min(400, (r[c] ?? "").length)))));
  const min = Math.min(900, Math.floor(total / cols));
  const body = rows.slice(1);
  const keyCol = (c: number) => body.length > 0 && body.every((r) => REQ_KEY.test((r[c] ?? "").trim()));
  const floor = (c: number) => (keyCol(c) ? Math.max(min, Math.min(KEY_COLUMN_MIN, Math.floor(total / 2))) : min);
  const sum = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w, c) => Math.max(floor(c), Math.floor((w / sum) * total)));
  // normalise so the widths sum exactly to total (docx: columnWidths must sum to table width)
  let diff = total - widths.reduce((a, b) => a + b, 0);
  for (let i = widths.length - 1; diff !== 0 && i >= 0; i--) {
    const room = diff > 0 ? diff : Math.max(diff, floor(i) - widths[i]);
    widths[i] += room;
    diff -= room;
  }
  return widths;
}

export interface CellSpec {
  children: Paragraph[];
  /** Borderless cell (cover meta). */
  bare?: boolean;
  width: number;
  shade?: string;
  span?: number;
  /** Per-side overrides on top of the hairline default (DOC-STYLE B5: no coloured side bars). */
  borders?: { top?: IBorderOptions; bottom?: IBorderOptions; left?: IBorderOptions; right?: IBorderOptions };
}

export function cell(spec: CellSpec): TableCell {
  return new TableCell({
    width: { size: spec.width, type: WidthType.DXA },
    columnSpan: spec.span,
    verticalAlign: VerticalAlign.TOP,
    shading: spec.shade ? { type: ShadingType.CLEAR, color: "auto", fill: spec.shade } : undefined,
    margins: { top: 80, bottom: 80, left: 120, right: 120 },
    borders: spec.bare ? cellBorders(BORDER.none as IBorderOptions) : { ...cellBorders(BORDER.hair as IBorderOptions), ...(spec.borders ?? {}) },
    children: spec.children.length ? spec.children : [new Paragraph({})],
  });
}

export function table(rows: TableRow[], widths: number[]): Table {
  return new Table({
    width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    rows,
  });
}

/** A plain data grid: header row repeats on every page, rows do not split across pages. */
export function gridTable(rows: readonly (readonly string[])[], ctx: RenderCtx, opts: { headerRow?: boolean; widths?: number[] } = {}): Table {
  const widths = opts.widths ?? columnWidths(rows, ctx.width);
  const header = opts.headerRow ?? true;
  return table(
    rows.map(
      (r, ri) =>
        new TableRow({
          tableHeader: header && ri === 0,
          cantSplit: true,
          children: widths.map((w, ci) =>
            cell({
              width: w,
              shade: header && ri === 0 ? COLOR.paper : undefined,
              children: [new Paragraph({ style: "TableText", keepNext: header && ri === 0, children: textRuns(r[ci] ?? "", { size: SIZE.table, bold: header && ri === 0 }) })],
            }),
          ),
        }),
    ),
    widths,
  );
}

/** Two-column label/value table rows for record blocks. */
export function kvRow(label: string, value: Paragraph[], widths: [number, number], opts: { header?: boolean; keepNext?: boolean } = {}): TableRow {
  return new TableRow({
    cantSplit: true,
    tableHeader: opts.header,
    children: [
      cell({ width: widths[0], shade: COLOR.paperTint, children: [new Paragraph({ style: "TableText", keepNext: opts.keepNext, children: textRuns(label, { bold: true, size: SIZE.small, color: COLOR.muted }) })] }),
      cell({ width: widths[1], children: value }),
    ],
  });
}

// ---------------------------------------------------------------- images

export function imageRun(img: RasterImage, box: { maxWidthPx: number; maxHeightPx: number } | Dimensions, alt: { name: string; description: string }): ImageRun {
  const type = sniffType(img.data);
  if (!type) throw new Error("Image is not a PNG or JPEG");
  const dim = imageDimensions({ ...img, type });
  const size = "maxWidthPx" in box ? fitImage(dim, box.maxWidthPx, box.maxHeightPx) : box;
  return new ImageRun({
    type,
    data: img.data,
    transformation: { width: size.width, height: size.height },
    altText: { name: alt.name.slice(0, 120) || "image", description: alt.description.slice(0, 1000), title: alt.name.slice(0, 120) },
  });
}

export const NO_BORDERS = {
  top: { style: BorderStyle.NONE, size: 0, color: "auto" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "auto" },
  left: { style: BorderStyle.NONE, size: 0, color: "auto" },
  right: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "auto" },
} as const;

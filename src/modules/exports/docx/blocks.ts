/**
 * Spec block → docx children (DOC-03). Exhaustive over `Block["type"]`: adding a block type
 * to the spec model is a compile error here until it is handled.
 *
 * Layout rules (keep the PDF template in step with these so the two exports match):
 *  - Headings get display numbers from `outlineOf` ("2.3 Title"); classification shown as a suffix.
 *  - requirement / user_story / nfr render as the SAME two-column bordered record table:
 *    key + title header row (repeats if the record breaks across pages), then label/value rows.
 *  - Consecutive glossary_term, assumption, risk and open_question blocks are grouped into ONE
 *    register table per run (Term/Definition, Assumption register, Risk register, Question register).
 *  - pricing_ref is NEVER rendered, whatever the audience (prices come only from the pricing
 *    module's own commercial section, PROP-04/06).
 */
import { HeadingLevel, LevelFormat, AlignmentType, PageBreak, Paragraph, TableRow, TextRun, type FileChild } from "docx";
import {
  CLASSIFICATION_LABEL,
  PRIORITY_LABEL,
  PROVENANCE_LABEL,
  outlineOf,
  type Block,
  type BlockOf,
  type RequirementLike,
} from "@/modules/specs/model/blocks";
import { caption, cell, gridTable, imageRun, inlineRuns, kvRow, leadIn, para, table, textRuns, type RenderCtx } from "./primitives";
import { CALLOUT_TONE, COLOR, SIZE, dxaToPx } from "./theme";
import type { RasterImage } from "./types";

function assertNever(x: never): never {
  throw new Error(`Unhandled block type: ${JSON.stringify(x)}`);
}

export interface BlockAssets {
  images: Map<string, RasterImage | null>; // fileId → bytes
  diagrams: Map<string, RasterImage | null>; // block id → raster
}

const HEADING = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 } as const;

export const NUMBERING_CONFIG = [
  {
    reference: "kw-bullet",
    levels: [
      { level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } },
    ],
  },
  {
    reference: "kw-ordered",
    levels: [
      { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } },
    ],
  },
];

type GroupType = "glossary_term" | "assumption" | "risk" | "open_question";
const GROUPED: ReadonlySet<string> = new Set<GroupType>(["glossary_term", "assumption", "risk", "open_question"]);

/** Render a whole (already audience-filtered) block list. */
export function renderBlocks(
  blocks: readonly Block[],
  ctx: RenderCtx,
  assets: BlockAssets,
  opts: { numbered?: boolean; after?: (blockId: string, ctx: RenderCtx) => FileChild[] } = {},
): FileChild[] {
  // Front matter (the reading guide on the control page) is unnumbered, like the PDF frame's.
  const outline = new Map(opts.numbered === false ? [] : outlineOf(blocks).map((o) => [o.id, o]));
  const out: FileChild[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (GROUPED.has(b.type)) {
      let j = i;
      while (j + 1 < blocks.length && blocks[j + 1].type === b.type) j++;
      out.push(...renderRegister(blocks.slice(i, j + 1) as BlockOf<GroupType>[], ctx));
      i = j;
      continue;
    }
    out.push(...renderBlock(b, ctx, assets, outline.get(b.id)?.number));
    if (opts.after) out.push(...opts.after(b.id, ctx));
  }
  return out;
}

function renderBlock(b: Block, ctx: RenderCtx, assets: BlockAssets, number?: string): FileChild[] {
  switch (b.type) {
    case "heading": {
      const children: TextRun[] = [new TextRun({ text: number ? `${number}  ${b.text}` : b.text })];
      if (b.classification) children.push(new TextRun({ text: `  ${CLASSIFICATION_LABEL[b.classification]}`, color: COLOR.muted, bold: false, size: SIZE.small + 2 }));
      return [new Paragraph({ heading: HEADING[b.level], children })];
    }
    case "paragraph":
      return [new Paragraph({ children: inlineRuns(b.content, ctx) })];
    case "list": {
      const reference = b.style === "ordered" ? "kw-ordered" : "kw-bullet";
      const instance = ++ctx.listNo; // each list restarts its numbering
      return b.items.map((item) => new Paragraph({ numbering: { reference, level: 0, instance }, spacing: { after: 60 }, children: inlineRuns(item, ctx) }));
    }
    case "table": {
      if (!b.rows.length) return [];
      const n = ++ctx.tableNo;
      return [caption("Table", n, b.caption, true), gridTable(b.rows, ctx, { headerRow: b.headerRow }), spacer()];
    }
    case "callout": {
      const tone = CALLOUT_TONE[b.tone];
      return [
        table(
          [
            new TableRow({
              cantSplit: true,
              children: [
                cell({
                  width: ctx.width,
                  shade: tone.fill,
                  borders: Object.fromEntries((["top", "bottom", "left", "right"] as const).map((k) => [k, { style: "single", size: tone.borderSize, color: tone.border }])),
                  children: [new Paragraph({ style: "TableText", children: calloutRuns(b.content, tone, ctx) })],
                }),
              ],
            }),
          ],
          [ctx.width],
        ),
        spacer(),
      ];
    }
    case "requirement":
    case "user_story":
    case "nfr":
      return [recordTable(b, ctx), spacer()];
    case "glossary_term":
    case "assumption":
    case "risk":
    case "open_question":
      return renderRegister([b], ctx);
    case "image": {
      const img = b.fileId ? assets.images.get(b.fileId) : null;
      return figure(img ?? null, b.alt || b.caption || "Image", b.caption, ctx, `[Image unavailable${b.alt ? `: ${b.alt}` : ""}]`);
    }
    case "diagram": {
      const raster = assets.diagrams.get(b.id) ?? null;
      if (raster) return figure(raster, b.caption || "Diagram", b.caption, ctx, "");
      // Fallback: Mermaid source in a monospace panel. The PDF edition draws the diagram.
      const n = ++ctx.figureNo;
      return [
        table(
          [
            new TableRow({
              cantSplit: true,
              children: [
                cell({
                  width: ctx.width,
                  shade: COLOR.paperTint,
                  children: [
                    new Paragraph({ keepNext: true, children: [new TextRun({ text: "Diagram source (Mermaid). The drawing could not be produced for this copy.", size: SIZE.small, color: COLOR.muted })] }),
                    ...b.source.split(/\r?\n/).map((line) => new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: line || " ", font: ctx.fonts.mono, size: SIZE.small })] })),
                  ],
                }),
              ],
            }),
          ],
          [ctx.width],
        ),
        caption("Figure", n, b.caption, false),
      ];
    }
    case "pricing_ref":
      return []; // never rendered — see module doc
    case "page_break":
      return [new Paragraph({ children: [new PageBreak()] })];
    default:
      return assertNever(b);
  }
}

function spacer(): Paragraph {
  return new Paragraph({ spacing: { after: 0, before: 0, line: 160 }, children: [] });
}

/**
 * Callout text (DOC-STYLE B5): every callout opens with a bold label sentence. If the block's first run is
 * bold it IS the label (coloured per tone); otherwise the tone's fallback label is prepended.
 */
function calloutRuns(content: BlockOf<"callout">["content"], tone: (typeof CALLOUT_TONE)[keyof typeof CALLOUT_TONE], ctx: RenderCtx) {
  const [first, ...rest] = content;
  if (first && first.marks?.includes("bold")) {
    return [...textRuns(first.text, { bold: true, color: tone.labelColor }), ...inlineRuns(rest, ctx)];
  }
  return [new TextRun({ text: `${tone.label}. `, bold: true, color: tone.labelColor }), ...inlineRuns(content, ctx)];
}

function figure(img: RasterImage | null, name: string, text: string, ctx: RenderCtx, missing: string): FileChild[] {
  if (!img) return [para(missing, { italics: true, color: COLOR.muted })];
  const n = ++ctx.figureNo;
  return [
    new Paragraph({
      keepNext: true,
      alignment: AlignmentType.CENTER,
      children: [imageRun(img, { maxWidthPx: dxaToPx(ctx.width), maxHeightPx: 8 * 96 }, { name, description: text || name })],
    }),
    caption("Figure", n, text, false),
  ];
}

// ---------------------------------------------------------------- record table

const KIND_LABEL = { requirement: "Requirement", user_story: "User story", nfr: "Non-functional requirement" } as const;
const AC_LABEL = { happy: "Happy path", negative: "Negative path", boundary: "Boundary" } as const;

function recordTable(b: RequirementLike, ctx: RenderCtx): ReturnType<typeof table> {
  const labelW = 2100; // fits a full criterion id (US-TABL-001.AC-1) at 9 pt
  const widths: [number, number] = [labelW, ctx.width - labelW];
  // Collect label/value rows first so short records can be kept on one page (keepNext chain);
  // long records may break, and the key/title header row repeats on the next page.
  const entries: [string, Paragraph[]][] = [];
  const add = (label: string, value: Paragraph[]) => void entries.push([label, value]);
  const withdrawn = b.status === "withdrawn";
  const s = SIZE.table;
  const v = (text: string) => [new Paragraph({ style: "TableText", children: textRuns(text, { size: s }) })];

  const header = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      cell({
        width: ctx.width,
        span: 2,
        shade: COLOR.paper,
        borders: { top: { style: "single", size: 8, color: COLOR.ink } },
        children: [
          new Paragraph({
            style: "TableText",
            keepNext: true,
            children: [
              new TextRun({ text: b.reqKey ?? "Unassigned", bold: true, size: s }), // not monospace (DOC-STYLE D3)
              new TextRun({ text: "   " }),
              new TextRun({ text: b.title, bold: true, size: s + 2, strike: withdrawn || undefined }),
              ...(withdrawn ? [new TextRun({ text: "  (withdrawn)", size: s, color: COLOR.muted })] : []),
            ],
          }),
        ],
      }),
    ],
  });

  const rows: TableRow[] = [header];
  const typeLabel = b.type === "nfr" ? `${KIND_LABEL.nfr} · ${b.category[0].toUpperCase()}${b.category.slice(1)}` : KIND_LABEL[b.type];

  if (b.type === "requirement") {
    add("Statement", v(b.statement));
    if (b.rationale) add("Rationale", v(b.rationale));
  } else if (b.type === "user_story") {
    add(
        "Story",
        [
          new Paragraph({
            style: "TableText",
            children: [
              new TextRun({ text: "As a ", size: s }),
              new TextRun({ text: b.asA, bold: true, size: s }),
              new TextRun({ text: ", I want ", size: s }),
              ...textRuns(b.iWant, { size: s }),
              new TextRun({ text: ", so that ", size: s }),
              ...textRuns(b.soThat, { size: s }),
              new TextRun({ text: ".", size: s }),
            ],
          }),
        ],
    );
    b.acceptanceCriteria.forEach((ac, i) => {
      add(
          `${b.reqKey ? `${b.reqKey}.AC-` : "AC-"}${i + 1}\n${AC_LABEL[ac.kind]}`, // DOC-STYLE B1: {parentKey}.AC-{n}, path on its own line
          [leadIn("Given", ac.given, s), leadIn("When", ac.when, s), leadIn("Then", ac.then, s, 0)],
      );
    });
    if (!b.acceptanceCriteria.length) add("Acceptance", [para("No acceptance criteria yet.", { style: "TableText", italics: true, size: s, color: COLOR.muted })]);
  } else {
    add("Statement", v(b.statement));
    add("Metric", v(b.metric));
    add("Threshold", v(b.threshold));
    add("Condition", v(b.condition));
    add("Method", v(b.method));
  }

  const attrs = [typeLabel, `Priority: ${PRIORITY_LABEL[b.priority]}`, b.classification ? `Classification: ${CLASSIFICATION_LABEL[b.classification]}` : null, `Status: ${withdrawn ? "Withdrawn" : "Active"}`]
    .filter(Boolean)
    .join("  ·  ");
  add("Attributes", v(attrs));

  const prov: Paragraph[] = [new Paragraph({ style: "TableText", children: [new TextRun({ text: PROVENANCE_LABEL[b.provenance.kind], size: s, bold: true })] })];
  if (b.provenance.quote) prov.push(new Paragraph({ style: "TableText", children: [new TextRun({ text: `“${b.provenance.quote}”`, italics: true, size: s })] }));
  if (b.provenance.sourceRef) prov.push(new Paragraph({ style: "TableText", children: [new TextRun({ text: `Source: ${b.provenance.sourceRef}`, size: SIZE.small, color: COLOR.muted })] }));
  if (b.provenance.note) prov.push(new Paragraph({ style: "TableText", children: textRuns(b.provenance.note, { size: SIZE.small, color: COLOR.muted }) }));
  add("Provenance", prov);

  if (b.traces.length) add("Traces to", [new Paragraph({ style: "TableText", children: [new TextRun({ text: b.traces.join(", "), size: s })] })]);

  const keep = entries.length <= 9;
  entries.forEach(([label, value], i) => rows.push(kvRow(label, value, widths, { keepNext: keep && i < entries.length - 1 })));
  return table(rows, widths);
}

// ---------------------------------------------------------------- registers

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function renderRegister(items: BlockOf<GroupType>[], ctx: RenderCtx): FileChild[] {
  const type = items[0].type;
  // DOC-STYLE B1 display labels, numbered in document order: ASM-001, RSK-001, OQ-001.
  const next = (prefix: string) => `${prefix}${String((ctx.counters[prefix] = (ctx.counters[prefix] ?? 0) + 1)).padStart(3, "0")}`;
  let rows: string[][];
  switch (type) {
    case "glossary_term":
      rows = [["Term", "Definition"], ...(items as BlockOf<"glossary_term">[]).map((t) => [t.term, t.definition])];
      break;
    case "assumption":
      rows = [
        ["#", "Assumption", "Owner", "Validate by", "Acknowledged"],
        ...(items as BlockOf<"assumption">[]).map((a) => [next("ASM-"), a.text, a.owner || "—", a.validateBy || "—", a.acknowledged ? "Yes" : "No"]),
      ];
      break;
    case "risk":
      rows = [
        ["#", "Risk", "Likelihood", "Impact", "Mitigation", "Owner"],
        ...(items as BlockOf<"risk">[]).map((r) => [next("RSK-"), r.text, cap(r.likelihood), cap(r.impact), r.mitigation || "—", r.owner || "—"]),
      ];
      break;
    case "open_question":
      rows = [
        ["#", "Question", "Blocking", "Status", "Owner", "Answer"],
        ...(items as BlockOf<"open_question">[]).map((q) => [
          next("OQ-"),
          [q.text, q.whyItMatters ? `Why it matters: ${q.whyItMatters}` : "", q.area ? `Area: ${q.area}` : ""].filter(Boolean).join("\n"),
          q.blocking ? "Yes" : "No",
          cap(q.status),
          q.owner || "—",
          q.answer || "—",
        ]),
      ];
      break;
  }
  return [gridTable(rows, ctx, { headerRow: true, widths: registerWidths(type, ctx.width) }), spacer()];
}

/** Fixed, readable column splits per register (fractions of content width). */
function registerWidths(type: GroupType, total: number): number[] {
  const f: Record<GroupType, number[]> = {
    glossary_term: [0.26, 0.74],
    assumption: [0.13, 0.38, 0.16, 0.15, 0.18],
    risk: [0.13, 0.23, 0.15, 0.12, 0.24, 0.13],
    open_question: [0.13, 0.33, 0.13, 0.11, 0.14, 0.16],
  };
  const ws = f[type].map((x) => Math.floor(x * total));
  ws[ws.length - 1] += total - ws.reduce((a, b) => a + b, 0);
  return ws;
}

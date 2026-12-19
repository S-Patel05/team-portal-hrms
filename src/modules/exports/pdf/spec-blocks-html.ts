/**
 * Spec block model -> print HTML body (DOC-02). The missing link between SPECS' real `Block[]`
 * (`src/modules/specs/model/blocks.ts`) and `renderDocumentPdf()`.
 *
 * Originally a standalone PDF kit module, with `./html`
 * changed to `@/modules/render/html`. Repo addition: `markInternal` (internal copies label internal-only blocks).
 *
 * Markup uses the DOC-STYLE-KIT class names (`doc-style/print.css`: `.req`, `table.ac`, `dl.nfr`,
 * `.callout`, `table.data`, `.kcab`, `nav.toc`), so DOC-STYLE owns the look. Mechanical rules from
 * PDF-PIPELINE §5 are applied here: tables get `table-layout: fixed` + `<colgroup>` (§5.7), a heading
 * is wrapped with its first short block in `.keep` (§5.8), every TOC target is a real `<a href>` target
 * with a fixed-width page slot (§5.4), no monospace (§5.11), only `data:` images (§5.10).
 *
 * Same block semantics as the DOCX kit (`docx/src/modules/exports/docx/blocks.ts`) so PDF and DOCX agree:
 * - headings numbered from `outlineOf` (numbers computed after the audience filter: never typed);
 * - requirement / user_story / nfr as one record shape; AC labels `{storyKey}.AC-{n}`;
 * - consecutive glossary_term / assumption / risk / open_question runs grouped into one register table
 *   with display labels ASM-001 / RSK-001 / OQ-001 in document order (DOC-STYLE B1);
 * - `pricing_ref` renders NOTHING for any audience (reported in `omittedBlockIds`). Commercial terms are
 *   rendered only by the pricing module as their own section (DOC-STYLE C3), never from blocks.
 *
 * Input must already be an audience view (internal blocks removed for client copies). This file never
 * decides what to hide.
 */
import {
  CLASSIFICATION_LABEL,
  CLASSIFICATIONS,
  PRIORITY_LABEL,
  PROVENANCE_LABEL,
  outlineOf,
  type Block,
  type BlockOf,
  type Classification,
  type Inline,
  type OutlineEntry,
  type RequirementLike,
} from "@/modules/specs/model/blocks";
import { escapeHtml, html, raw, safeImageDataUrl, type RawHtml } from "@/modules/render/html";

export interface SpecHtmlOptions {
  /** `blueprint` = unnumbered headings (DOC-STYLE A1) and the disclaimer callout style. Default `srs`. */
  docKind?: "srs" | "proposal" | "blueprint";
  /** Number headings from `outlineOf` (default: true except for blueprints). */
  numbered?: boolean;
  /** image block `fileId` -> data: URL (PNG/JPEG), loaded by the caller from private storage. */
  images?: ReadonlyMap<string, string>;
  /** diagram block `id` -> data: URL (PNG, or SVG with text converted to outlines; PDF-PIPELINE §5.10). */
  diagrams?: ReadonlyMap<string, string>;
  /**
   * repo: diagram block `id` -> SANITIZED inline SVG markup from the render service (`renderMermaidDiagrams`,
   * which strips scripts, event handlers, foreign content and external references). Drawn inline so labels use
   * the document's embedded fonts and stay searchable by the canaries. Wins over `diagrams`.
   */
  diagramSvgs?: ReadonlyMap<string, string>;
  /** repo: markup printed directly after the block with this id (the commercial section after its heading). */
  after?: ReadonlyMap<string, RawHtml>;
  /** Friendly label for a provenance `sourceRef` (e.g. "Discovery call, 12 Nov 2026, 14:20"). Raw refs are never printed. */
  sourceLabel?: (sourceRef: string) => string | null;
  /** Exact text of a fixed disclaimer (e.g. GENERATION's Blueprint disclaimer); a callout with this text gets `.callout.disclaimer`. */
  disclaimerText?: string;
  /** Prefix for element ids (keeps ids unique when several documents share one HTML page). Default "s-". */
  idPrefix?: string;
  /**
   * repo: internal and manager copies label blocks whose visibility is `internal` with an "Internal" tag, so a
   * reader can tell what will not reach the client. Never set for client copies (their view has no such blocks).
   */
  markInternal?: boolean;
}

export interface TocEntry {
  /** element id, use as `href="#id"` */
  id: string;
  number: string;
  text: string;
  level: 1 | 2;
}

export interface SpecHtml {
  body: RawHtml;
  toc: TocEntry[];
  /** Blocks that were deliberately not rendered (`pricing_ref`). Record them on the export row. */
  omittedBlockIds: string[];
  /** Extra CSS this markup relies on, beyond DOC-STYLE print.css. Append it after print.css. */
  css: string;
}

/** CSS that DOC-STYLE print.css does not carry yet; all mechanical (PDF-PIPELINE §5). */
export const SPEC_HTML_CSS = `
.keep { break-inside: avoid; }
.h-approach { margin: -8pt 0 12pt; }
table.data, table.ac { table-layout: fixed; }
table.data td, table.ac td { overflow-wrap: anywhere; }
table.reg td.key { white-space: nowrap; }
.rk { white-space: nowrap; }
.req.withdrawn .req-title { text-decoration: line-through; }
.req.withdrawn { color: var(--doc-muted, #564E48); }
.req-meta { font-size: var(--fs-small, 8.5pt); color: var(--doc-muted, #564E48); margin: 2pt 0 4pt; }
.code { font-variant-numeric: tabular-nums slashed-zero; background: var(--doc-panel, #F5F2EE); padding: 0 2pt; border-radius: 1pt; }
figure.fig { margin: 8pt 0 12pt; break-inside: avoid; }
figure.fig img { display: block; max-width: 100%; max-height: 180mm; margin: 0 auto; }
figure.fig .diagram-svg svg { display: block; max-width: 100%; height: auto; max-height: 180mm; margin: 0 auto; }
figure.fig figcaption, .diagram-missing { font-size: var(--fs-small, 8.5pt); color: var(--doc-muted, #564E48); margin-top: 4pt; }
.diagram-source { white-space: pre-wrap; font-size: 8pt; background: var(--doc-panel, #F5F2EE); padding: 6pt 8pt; overflow-wrap: anywhere; }
dl.glossary { display: grid; grid-template-columns: 38mm 1fr; gap: 3pt 8pt; margin: 4pt 0 12pt; }
dl.glossary dt { font-weight: 600; }
dl.glossary dd { margin: 0; }
`;

const KCAB_ORDER: readonly Classification[] = CLASSIFICATIONS;

/** Keep / Connect / Automate / Build glyph (DOC-STYLE D5). The word is always printed. */
export function kcab(c: Classification): RawHtml {
  const i = KCAB_ORDER.indexOf(c);
  const dots = KCAB_ORDER.map((_, j) => `<i class="${j < i ? "on" : j === i ? "at" : ""}"></i>`).join("");
  return raw(`<span class="kcab" aria-label="Approach: ${escapeHtml(CLASSIFICATION_LABEL[c])}">${dots}<span>${escapeHtml(CLASSIFICATION_LABEL[c])}</span></span>`);
}

function inline(content: readonly Inline[]): RawHtml {
  return raw(
    content
      .map((c) => {
        let s = escapeHtml(c.text).replace(/\n/g, "<br>");
        const m = new Set(c.marks ?? []);
        if (m.has("code")) s = `<span class="code">${s}</span>`;
        if (m.has("bold")) s = `<strong>${s}</strong>`;
        if (m.has("italic")) s = `<em>${s}</em>`;
        if (m.has("underline")) s = `<u>${s}</u>`;
        if (m.has("strike")) s = `<s>${s}</s>`;
        if (c.href && /^(https?:\/\/|mailto:)/i.test(c.href)) s = `<a href="${escapeHtml(c.href)}">${s}</a>`;
        return s;
      })
      .join(""),
  );
}

const plain = (content: readonly Inline[]) => content.map((c) => c.text).join("");

/** Column widths (percent) proportional to sqrt of the longest cell, min 8 %; mirrors the DOCX kit. */
function colgroup(rows: readonly (readonly string[])[]): RawHtml {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const w = Array.from({ length: cols }, (_, c) => Math.sqrt(Math.max(4, ...rows.map((r) => Math.min(400, (r[c] ?? "").length)))));
  const sum = w.reduce((a, b) => a + b, 0);
  let pct = w.map((x) => Math.max(8, (x / sum) * 100));
  const scale = 100 / pct.reduce((a, b) => a + b, 0);
  pct = pct.map((p) => Math.round(p * scale * 10) / 10);
  return raw(`<colgroup>${pct.map((p) => `<col style="width:${p}%">`).join("")}</colgroup>`);
}

const NUMERIC = /^[-+]?[$€£]?\s?\d[\d,.\s]*%?$/;

/** Requirement keys inside table text ("REQ-TABL-001", "US-ORDR-004.AC-2"). */
const REQ_KEY_TOKEN = /\b((?:REQ|US|NFR)-[A-Z0-9]+-\d+(?:\.AC-\d+)?)\b/g;

function dataTable(rows: readonly (readonly string[])[], opts: { caption?: string; headerRow: boolean; className?: string; keyCol?: boolean }): RawHtml {
  if (!rows.length) return raw("");
  const [head, ...body] = opts.headerRow ? rows : [null, ...rows];
  const numCols = new Set<number>();
  const cols = Math.max(...rows.map((r) => r.length));
  for (let c = 0; c < cols; c++) if (body.length && body.every((r) => !r || !r[c] || NUMERIC.test(r[c].trim()))) numCols.add(c);
  const cell = (tag: "th" | "td", v: string, c: number) => {
    const cls = [numCols.has(c) ? "num" : "", opts.keyCol && c === 0 && tag === "td" ? "key" : ""].filter(Boolean).join(" ");
    // Requirement keys are stable, copyable identifiers: never broken at their hyphens (DOC-STYLE B1, D3).
    const text = escapeHtml(v).replace(/\n/g, "<br>").replace(REQ_KEY_TOKEN, '<span class="rk">$1</span>');
    return `<${tag}${cls ? ` class="${cls}"` : ""}${tag === "th" ? ' scope="col"' : ""}>${text}</${tag}>`;
  };
  return raw(
    `<table class="${opts.className ?? "data"}">${opts.caption ? `<caption>${escapeHtml(opts.caption)}</caption>` : ""}${colgroup(rows).value}` +
      (head ? `<thead><tr>${head.map((v, c) => cell("th", v, c)).join("")}</tr></thead>` : "") +
      `<tbody>${body.map((r) => `<tr>${(r ?? []).map((v, c) => cell("td", v, c)).join("")}</tr>`).join("")}</tbody></table>`,
  );
}

const AC_PATH = { happy: "Happy", negative: "Negative", boundary: "Boundary" } as const;

function record(b: RequirementLike, o: Required<Pick<SpecHtmlOptions, "sourceLabel" | "idPrefix">>): RawHtml {
  const withdrawn = b.status === "withdrawn";
  const anchor = b.reqKey ? ` id="${escapeHtml(b.reqKey)}"` : "";
  const tags = html`<span class="req-tags"><span class="tag${b.priority === "must" ? " must" : ""}">${PRIORITY_LABEL[b.priority]}</span><span class="tag">${PROVENANCE_LABEL[b.provenance.kind]}</span>${withdrawn ? raw('<span class="tag">Withdrawn</span>') : ""}${b.classification ? kcab(b.classification) : ""}</span>`;
  const head = html`<div class="req-head"><span class="req-key">${b.reqKey ?? "Unassigned"}</span><span class="req-title">${b.title}</span>${tags}</div>`;

  let main: RawHtml;
  if (b.type === "requirement") {
    main = html`<p class="req-statement">${b.statement}</p>${b.rationale ? html`<p class="req-meta">Rationale: ${b.rationale}</p>` : ""}`;
  } else if (b.type === "user_story") {
    const key = b.reqKey ?? "";
    const acRows = b.acceptanceCriteria.map(
      (ac, i) =>
        html`<tr><td class="ac-id">${key ? `${key}.AC-${i + 1}` : `AC-${i + 1}`}</td><td class="ac-kind">${AC_PATH[ac.kind]}</td><td><span class="gwt">Given</span> ${ac.given} <span class="gwt">when</span> ${ac.when} <span class="gwt">then</span> ${ac.then}</td></tr>`,
    );
    main = html`<p class="story"><b>As</b> ${b.asA} <b>I want</b> ${b.iWant} <b>so that</b> ${b.soThat}.</p>${
      acRows.length
        ? html`<table class="ac"><colgroup><col style="width:24%"><col style="width:11%"><col style="width:65%"></colgroup><thead><tr><th scope="col">ID</th><th scope="col">Path</th><th scope="col">Criterion</th></tr></thead><tbody>${acRows}</tbody></table>`
        : raw('<p class="req-meta">No acceptance criteria yet.</p>')
    }`;
  } else {
    main = html`<p class="req-statement">${b.statement}</p><dl class="nfr"><dt>Metric</dt><dd>${b.metric}</dd><dt>Threshold</dt><dd>${b.threshold}</dd><dt>Condition</dt><dd>${b.condition}</dd><dt>Method</dt><dd>${b.method}</dd></dl>`;
  }

  const p = b.provenance;
  const label = p.sourceRef ? o.sourceLabel(p.sourceRef) : null;
  const source =
    p.kind === "client_stated" && p.quote
      ? html`<p class="source">Source: <q>${p.quote}</q>${label ? ` ${label}.` : ""}</p>`
      : p.note
        ? html`<p class="source">Basis: ${p.note}${label ? ` (${label})` : ""}</p>`
        : raw("");
  const traces = b.traces.length ? html`<p class="req-meta">Traces to ${b.traces.join(", ")}</p>` : raw("");
  return raw(`<div class="req${withdrawn ? " withdrawn" : ""}"${anchor}>${head.value}${main.value}${source.value}${traces.value}</div>`);
}

type RegisterType = "glossary_term" | "assumption" | "risk" | "open_question";
const isRegister = (b: Block): b is BlockOf<RegisterType> => b.type === "glossary_term" || b.type === "assumption" || b.type === "risk" || b.type === "open_question";
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function register(items: BlockOf<RegisterType>[], next: (prefix: string) => string): RawHtml {
  const type = items[0].type;
  if (type === "glossary_term") {
    const terms = items as BlockOf<"glossary_term">[];
    return html`<dl class="glossary">${terms.map((t) => html`<dt>${t.term}</dt><dd>${t.definition}</dd>`)}</dl>`;
  }
  let rows: string[][];
  if (type === "assumption") {
    rows = [["ID", "Assumption", "Owner", "Validate by", "Acknowledged"], ...(items as BlockOf<"assumption">[]).map((a) => [next("ASM-"), a.text, a.owner || "—", a.validateBy || "—", a.acknowledged ? "Yes" : "No"])];
  } else if (type === "risk") {
    rows = [["ID", "Risk", "Likelihood", "Impact", "Mitigation", "Owner"], ...(items as BlockOf<"risk">[]).map((r) => [next("RSK-"), r.text, cap(r.likelihood), cap(r.impact), r.mitigation || "—", r.owner || "—"])];
  } else {
    // DOC-STYLE B5 "Open questions" table. GENERATION writes "Default if no answer: …" into whyItMatters.
    rows = [
      ["ID", "Question", "Blocking", "Owner", "Status", "Answer"],
      ...(items as BlockOf<"open_question">[]).map((q) => [next("OQ-"), [q.text, q.whyItMatters].filter(Boolean).join("\n"), q.blocking ? "Yes" : "No", q.owner || "—", cap(q.status), q.answer || "—"]),
    ];
  }
  return dataTable(rows, { headerRow: true, className: "data reg", keyCol: true });
}

/**
 * Render an audience-filtered block list. Wrap the result in your document frame (cover, document control,
 * contents via `tocHtml()`, legal pages, sign-off) and pass the whole page to `renderDocumentPdf()`.
 */
export function renderSpecBlocks(blocks: readonly Block[], options: SpecHtmlOptions = {}): SpecHtml {
  const docKind = options.docKind ?? "srs";
  const numbered = options.numbered ?? docKind !== "blueprint";
  const o = { sourceLabel: options.sourceLabel ?? (() => null), idPrefix: options.idPrefix ?? "s-" };
  const outline = new Map<string, OutlineEntry>(outlineOf(blocks).map((e) => [e.id, e]));
  const toc: TocEntry[] = [];
  const omitted: string[] = [];
  const counters: Record<string, number> = {};
  const next = (prefix: string) => `${prefix}${String((counters[prefix] = (counters[prefix] ?? 0) + 1)).padStart(3, "0")}`;
  let figureNo = 0;
  const out: string[] = [];

  const INTERNAL_MARK = '<span class="internal-mark">Internal</span>';
  const renderOne = (b: Block): string => {
    const extra = options.after?.get(b.id)?.value ?? "";
    return markInternal(b, renderBlock(b)) + extra;
  };
  const markInternal = (b: Block, rendered: string): string => {
    if (!options.markInternal || b.visibility !== "internal" || !rendered) return rendered;
    if (b.type === "heading") {
      // An h1 feeds the running head (string-set) and starts a page, so its mark goes on the line below it.
      if (b.level === 1) return `${rendered}<p class="h-approach">${INTERNAL_MARK}</p>`;
      return rendered.replace(new RegExp(`</h${b.level}>$`), ` ${INTERNAL_MARK}</h${b.level}>`);
    }
    return `<div class="internal-block">${INTERNAL_MARK}${rendered}</div>`;
  };
  const renderBlock = (b: Block): string => {
    switch (b.type) {
      case "heading": {
        const e = outline.get(b.id);
        const id = `${o.idPrefix}${b.id}`;
        const no = numbered && e ? `<span class="sec-no">${escapeHtml(e.number)}</span> ` : ""; // literal space: DOC-STYLE D2 string-set gotcha
        if (b.level <= 2 && e) toc.push({ id, number: numbered ? e.number : "", text: b.text, level: b.level as 1 | 2 });
        // An h1 feeds `string-set: chapter content(text)` (running head), so its glyph goes on its own line below it;
        // inside the h1 the glyph's word ("Build") would leak into every running head of the chapter.
        if (b.level === 1) return `<h1 id="${escapeHtml(id)}">${no}${escapeHtml(b.text)}</h1>${b.classification ? `<p class="h-approach">${kcab(b.classification).value}</p>` : ""}`;
        const glyph = b.classification ? ` ${kcab(b.classification).value}` : "";
        return `<h${b.level} id="${escapeHtml(id)}">${no}${escapeHtml(b.text)}${glyph}</h${b.level}>`;
      }
      case "paragraph":
        return html`<p>${inline(b.content)}</p>`.value;
      case "list": {
        const tag = b.style === "ordered" ? "ol" : "ul";
        return `<${tag}>${b.items.map((i) => `<li>${inline(i).value}</li>`).join("")}</${tag}>`;
      }
      case "table":
        return dataTable(b.rows, { caption: b.caption, headerRow: b.headerRow }).value;
      case "callout": {
        const text = plain(b.content).trim();
        const disclaimer = options.disclaimerText && text === options.disclaimerText.trim();
        const cls = disclaimer ? "callout disclaimer" : b.tone === "warning" ? "callout warning" : b.tone === "decision" ? "callout decision" : "callout";
        const [first, ...rest] = b.content;
        const body = !disclaimer && first?.marks?.includes("bold") ? `<span class="label">${escapeHtml(first.text.trim())}</span> ${inline(rest).value}` : inline(b.content).value;
        return `<div class="${cls}">${body}</div>`;
      }
      case "requirement":
      case "user_story":
      case "nfr":
        return record(b, o).value;
      case "image": {
        const src = safeImageDataUrl(b.fileId ? options.images?.get(b.fileId) : null);
        if (!src) return html`<p class="diagram-missing">[Image unavailable${b.alt ? `: ${b.alt}` : ""}]</p>`.value;
        figureNo += 1;
        return html`<figure class="fig"><img src="${raw(src)}" alt="${b.alt}"><figcaption>Figure ${figureNo}. ${b.caption || b.alt}</figcaption></figure>`.value;
      }
      case "diagram": {
        const svg = options.diagramSvgs?.get(b.id);
        const src = safeImageDataUrl(options.diagrams?.get(b.id));
        figureNo += 1;
        if (svg) return html`<figure class="fig diagram"><div class="diagram-svg" role="img" aria-label="${b.caption || "Diagram"}">${raw(svg)}</div><figcaption>Figure ${figureNo}. ${b.caption}</figcaption></figure>`.value;
        if (src) return html`<figure class="fig"><img src="${raw(src)}" alt="${b.caption || "Diagram"}"><figcaption>Figure ${figureNo}. ${b.caption}</figcaption></figure>`.value;
        return html`<figure class="fig"><div class="diagram-source" role="img" aria-label="${b.caption || "Diagram"} (source)">${b.source}</div><figcaption>Figure ${figureNo}. ${b.caption} (diagram source; not drawn in this copy)</figcaption></figure>`.value;
      }
      case "page_break":
        return '<div class="page-break"></div>';
      case "pricing_ref":
        omitted.push(b.id); // never rendered: commercial content is the pricing module's own section
        return "";
      case "glossary_term":
      case "assumption":
      case "risk":
      case "open_question":
        return register([b], next).value; // grouped in the loop below; kept for exhaustiveness
      default: {
        const never: never = b;
        throw new Error(`Unhandled block type ${(never as Block).type}`);
      }
    }
  };

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (isRegister(b)) {
      const run: BlockOf<RegisterType>[] = [b];
      while (i + 1 < blocks.length && blocks[i + 1].type === b.type) run.push(blocks[++i] as BlockOf<RegisterType>);
      out.push(register(run, next).value);
      continue;
    }
    if (b.type === "heading") {
      // Orphan control (PDF-PIPELINE §5.8): keep a heading with a short first block. Tables and registers are
      // left free to break; the renderer's KeepWithNext handler covers that case.
      const nb = blocks[i + 1];
      const short = nb && (nb.type === "paragraph" || nb.type === "list" || nb.type === "callout" || nb.type === "requirement" || nb.type === "nfr");
      // h1 starts a page via print.css; wrapping it would move that break onto the wrapper, so only wrap h2/h3.
      if (short && b.level > 1) {
        out.push(`<div class="keep">${renderOne(b)}${renderOne(nb)}</div>`);
        i += 1;
        continue;
      }
    }
    out.push(renderOne(b));
  }

  return { body: raw(out.join("\n")), toc, omittedBlockIds: omitted, css: SPEC_HTML_CSS };
}

/** Contents list in DOC-STYLE markup (`nav.toc`, `.pg[data-href]`), compatible with both PDF engines. The anchor deliberately has no `toc-link` class: the default slot selector would then number it twice. */
export function tocHtml(entries: readonly TocEntry[], extra: readonly TocEntry[] = []): RawHtml {
  const li = (e: TocEntry) =>
    html`<li class="l${e.level}"><a href="#${e.id}">${e.number ? `${e.number} ` : ""}${e.text}</a><span class="leader"></span><span class="pg" data-href="#${e.id}"></span></li>`;
  return html`<nav class="toc" aria-label="Contents"><ol>${[...entries, ...extra].map(li)}</ol></nav>`;
}

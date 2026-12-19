/**
 * Long-form document renderer (originally a standalone PDF kit module; repo
 * additions are marked "repo:"): print HTML -> PDF with cover, TOC page numbers, running headers/footers,
 * repeating table headers, outline/bookmarks and tagged PDF.
 *
 * Two engines, same template and print.css (both verified on Chrome 157 with a 48-page SRS):
 *   "chrome" (default via "auto"): Chrome native paged media (margin boxes, counter(page/pages), thead
 *        repetition, break-after:avoid) + two-pass TOC: pass 1 PDF -> named destinations -> inject numbers ->
 *        pass 2 (re-checked, max 3 passes). No third-party JS in the page, cleaner tag tree, fastest.
 *        Limitation: no string-set/string() (running chapter titles), no target-text(), no footnote area.
 *   "pagedjs": Paged.js 0.4.3 polyfill laid out in Chrome, then page.pdf(). TOC numbers via CSS
 *        target-counter(); kit handlers add repeating <thead>/<colgroup> and keep-with-next orphan control.
 *        Use when a template needs string-set / footnotes; also the automatic fallback of "auto".
 *
 * Both engines self-verify: every TOC entry is compared with the page of its named destination in the
 * FINAL PDF bytes (Chrome writes a /Dests entry for each in-document link target). A mismatch throws.
 */
import "server-only";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Page, PDFOptions } from "puppeteer-core";
import { inspectPdf, PdfInspectError, type PdfFacts } from "./pdf-inspect";
import { withRenderPage } from "./pdf";
import { PAGE_SIZES, matchesPageSize, type PageSizeName } from "./page-size";

export type DocumentEngine = "pagedjs" | "chrome";

export interface DocumentRenderOptions {
  /**
   * "auto" (default): "pagedjs" (needed for DOC-STYLE-KIT running heads: string-set / string(chapter));
   * if Paged.js throws or times out, re-render once with "chrome" (identical pages except margin boxes that
   * use string() come out empty) and report `engine: "chrome"` + `fellBack: true` so the caller can log it.
   */
  engine?: DocumentEngine | "auto";
  timeoutMs?: number;
  /** Throw if a TOC number disagrees with the PDF (default true). */
  strictToc?: boolean;
  /** Paged.js only: install the kit handlers (repeat thead, keep-with-next). Default true; false is for debugging. */
  pagedHandlers?: boolean;
  /**
   * Elements that display a TOC page number. Target id is read from `data-href` or `href` ("#id").
   * Default covers this kit's template (`.toc a.toc-link`) and DOC-STYLE-KIT markup (`nav.toc .pg[data-href]`).
   * Every target must also be the target of a real `<a href="#id">` (Chrome only writes named destinations
   * for link targets, and the two-pass engine and the self-check read those).
   */
  tocSlotSelector?: string;
  /**
   * repo: the page size this document type must have (BUILD-CONTRACT §11; resolve it with `pageSizeFor()`).
   * Passed as the `format` fallback next to `preferCSSPageSize`, and the output's /MediaBox is checked
   * against it: a mismatch throws `DocumentRenderError`.
   */
  pageSize?: PageSizeName;
}

export interface RenderedDocument {
  bytes: Buffer;
  sha256: string;
  pages: number;
  engine: DocumentEngine;
  chrome: string;
  toc: { id: string; page: number }[];
  /** null only if the PDF could not be inspected (pagedjs fallback path) */
  facts: Omit<PdfFacts, "dests"> | null;
  timings: { layoutMs: number; pdfMs: number; totalMs: number; passes: number };
  /** set when engine "auto" had to fall back from Paged.js to Chrome native */
  fellBack?: boolean;
  fallbackReason?: string;
  /** repo: 1-based pages with no content beyond the running heads (Paged.js layout only; null on the Chrome engine). */
  blankPages: number[] | null;
}

export class DocumentRenderError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DocumentRenderError";
  }
}

// ---------- Paged.js assets (read once) ----------

let pagedSource: string | null = null;
function pagedPolyfillSource(): string {
  if (!pagedSource) {
    // pagedjs' "exports" map hides dist/, so resolve the package entry and walk to dist/ (PDF-PIPELINE §5.3).
    // repo: resolve from the project root rather than import.meta.url so the same code works under tsx (worker,
    // scripts, tests) and inside the Next server bundle.
    const require = createRequire(path.join(process.cwd(), "package.json"));
    const entry = require.resolve("pagedjs"); // .../pagedjs/lib/index.cjs
    const file = path.join(path.dirname(entry), "..", "dist", "paged.polyfill.min.js");
    if (!existsSync(file)) throw new DocumentRenderError(`Paged.js polyfill not found at ${file}`);
    pagedSource = readFileSync(file, "utf8");
  }
  return pagedSource;
}

/**
 * In-page Paged.js handlers (plain ES2020 string: never pass a transpiled function to page.evaluate,
 * tsx/esbuild may inject helpers like __name that do not exist in the page).
 */
const PAGED_HANDLERS = String.raw`(() => {
  const { Handler, registerHandlers } = window.Paged;

  const isEl = (n) => n && n.nodeType === 1;
  const elOf = (n) => (isEl(n) ? n : n && n.parentElement);

  // 1) Repeat <thead> (and <colgroup>) on every page a table continues onto.
  class RepeatTableHeaders extends Handler {
    renderNode(clone, node) {
      const el = elOf(clone);
      const src = elOf(node);
      if (!el || !src || !el.closest) return;
      const table = el.closest("table");
      if (!table || table.querySelector(":scope > thead")) return;
      const srcTable = src.closest("table");
      const srcHead = srcTable && srcTable.querySelector(":scope > thead");
      if (!srcHead || srcHead.contains(src)) return;
      // only for content that comes after the source thead (i.e. a continuation), never for caption/colgroup
      if (!(srcHead.compareDocumentPosition(src) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
      // table-layout: fixed needs the <colgroup> on every fragment, or columns collapse to equal widths
      const srcCols = srcTable.querySelector(":scope > colgroup");
      if (srcCols && !table.querySelector(":scope > colgroup")) {
        const cols = srcCols.cloneNode(true);
        for (const n of [cols, ...cols.querySelectorAll("*")]) n.removeAttribute("data-ref");
        table.insertBefore(cols, table.querySelector(":scope > thead, :scope > tbody, :scope > tfoot, :scope > tr"));
      }
      const head = srcHead.cloneNode(true);
      head.classList.add("kw-repeated-thead");
      head.setAttribute("aria-hidden", "true");
      for (const n of [head, ...head.querySelectorAll("*")]) { n.removeAttribute("data-ref"); n.removeAttribute("id"); }
      const before = table.querySelector(":scope > tbody, :scope > tfoot, :scope > tr");
      table.insertBefore(head, before);
    }
  }

  // 2) Orphan control: never end a page with a heading, a .keep group's head, or a table that has only
  //    its caption/thead on this page. Moves the overflow start before the offending element.
  class KeepWithNext extends Handler {
    onOverflow(overflow, rendered) {
      if (!overflow) return;
      const top = rendered.getBoundingClientRect().top;
      for (let guard = 0; guard < 4; guard++) {
        const cands = rendered.querySelectorAll("h1, h2, h3, h4, .req-head, .chapter-head, thead");
        let target = null;
        for (let i = cands.length - 1; i >= 0; i--) {
          const c = cands[i];
          if (c.contains(overflow.startContainer)) continue;
          const after = document.createRange();
          after.setStartAfter(c);
          if (after.compareBoundaryPoints(Range.START_TO_START, overflow) > 0) continue; // c is not before start
          after.setEnd(overflow.startContainer, overflow.startOffset);
          if (after.toString().trim() !== "") break; // real content sits between c and the break: fine
          target = c;
          break;
        }
        if (!target) return overflow;
        if (target.tagName === "THEAD") {
          target = target.closest("table");
          // A heading group (heading + its short first block, e.g. "Approach: …") written right before the table
          // goes with it: a page never ends with a heading, its lead-in and a table head without rows.
          const lead = target && target.previousElementSibling;
          if (lead && lead.classList && lead.classList.contains("keep") && lead.querySelector("h2, h3, h4") && rendered.contains(lead)) target = lead;
          else if (lead && /^H[2-4]$/.test(lead.tagName) && rendered.contains(lead)) target = lead;
        }
        const group = target.closest(".keep, .chapter-head");
        if (group && rendered.contains(group)) target = group;
        if (target.getBoundingClientRect().top - top < 24) return overflow; // already first on the page: give up
        overflow.setStartBefore(target);
      }
      return overflow;
    }
  }

  registerHandlers(RepeatTableHeaders, KeepWithNext);
})()`;

const DEFAULT_TOC_SLOTS = ".toc a.toc-link, nav.toc [data-href]";
// Paged.js: this kit's template relies on the renderer for its target-counter rule; DOC-STYLE print.css has its own.
const PAGED_TOC_CSS = `.toc a.toc-link::after { content: target-counter(attr(href url), page); }`;
// Chrome has no target-counter(): the two-pass engine writes data-page and this rule displays it.
const chromeTocCss = (sel: string) => `${sel.split(",").map((x) => `${x.trim()}::after`).join(", ")} { content: attr(data-page) !important; }`;
const slotTargetJs = `(el) => decodeURIComponent((el.getAttribute("data-href") || el.getAttribute("href") || "").replace(/^#/, ""))`;

const PDF_OPTIONS: PDFOptions = {
  printBackground: true,
  preferCSSPageSize: true,
  tagged: true,
  outline: true,
  waitForFonts: true,
  displayHeaderFooter: false,
};

async function injectStyle(page: Page, css: string) {
  await page.evaluate(`(() => { const s = document.createElement("style"); s.textContent = ${JSON.stringify(css)}; document.head.appendChild(s); })()`);
}

async function tocTargets(page: Page, sel: string): Promise<string[]> {
  return page.evaluate(`[...new Set(Array.from(document.querySelectorAll(${JSON.stringify(sel)})).map(${slotTargetJs}).filter(Boolean))]`) as Promise<string[]>;
}

function verifyToc(expected: Map<string, number>, ids: string[], facts: PdfFacts): string[] {
  const problems: string[] = [];
  for (const id of ids) {
    const actual = facts.dests.get(id);
    const shown = expected.get(id);
    if (actual === undefined) problems.push(`${id}: no named destination in PDF`);
    else if (shown !== actual) problems.push(`${id}: TOC says ${shown}, PDF page is ${actual}`);
  }
  return problems;
}

export async function renderDocumentPdf(htmlDocument: string, opts: DocumentRenderOptions = {}): Promise<RenderedDocument> {
  const engine = opts.engine ?? "auto";
  if (engine !== "auto") return renderWith(engine, htmlDocument, opts);
  try {
    return await renderWith("pagedjs", htmlDocument, { ...opts, timeoutMs: opts.timeoutMs ?? 90_000 });
  } catch (err) {
    const r = await renderWith("chrome", htmlDocument, opts);
    return { ...r, fellBack: true, fallbackReason: (err as Error)?.message ?? String(err) };
  }
}

/** PDF facts that degrade gracefully: Paged.js output is still usable if the inspector cannot read the PDF. */
function tryInspect(bytes: Buffer): PdfFacts | null {
  try {
    return inspectPdf(bytes);
  } catch (err) {
    if (err instanceof PdfInspectError) return null;
    throw err;
  }
}

async function renderWith(engine: DocumentEngine, htmlDocument: string, opts: DocumentRenderOptions): Promise<RenderedDocument> {
  const strict = opts.strictToc ?? true;
  const t0 = performance.now();


  return withRenderPage(async (page, ctx) => {
    await page.setContent(htmlDocument, { waitUntil: "load" });
    await page.evaluate("document.fonts.ready.then(() => true)");

    let bytes: Buffer;
    let shown = new Map<string, number>();
    let passes = 1;
    let layoutMs = 0;
    let pdfMs = 0;
    let pagedTotal = 0;
    let blankPages: number[] | null = null;
    const pdfOptions: PDFOptions = opts.pageSize ? { ...PDF_OPTIONS, format: PAGE_SIZES[opts.pageSize].format } : PDF_OPTIONS;
    const sel = opts.tocSlotSelector ?? DEFAULT_TOC_SLOTS;
    const ids = await tocTargets(page, sel);

    if (engine === "pagedjs") {
      await injectStyle(page, PAGED_TOC_CSS);
      const tl = performance.now();
      // Runtime.evaluate is not subject to the document CSP (script-src 'none' stays in force for content).
      await page.evaluate("window.PagedConfig = { auto: false };");
      await page.evaluate(pagedPolyfillSource());
      if (opts.pagedHandlers !== false) await page.evaluate(PAGED_HANDLERS);
      const layout = (await page.evaluate(`(async () => {
        const flow = await window.PagedPolyfill.preview();
        await document.fonts.ready;
        const pages = Array.from(document.querySelectorAll(".pagedjs_page"));
        const map = {};
        for (const a of document.querySelectorAll(${JSON.stringify(sel)})) {
          const id = (${slotTargetJs})(a);
          const target = document.getElementById(id);
          const pg = target ? pages.findIndex(p => p.contains(target)) + 1 : 0;
          map[id] = pg;
        }
        const blank = [];
        pages.forEach((p, i) => {
          const area = p.querySelector(".pagedjs_page_content");
          const text = ((area && area.textContent) || "").replace(/\\s+/g, "");
          const media = Boolean(area && area.querySelector("img, svg, table, hr"));
          if (!text && !media && !p.classList.contains("pagedjs_cover_page")) blank.push(i + 1);
        });
        return { total: flow.total, map, blank };
      })()`)) as { total: number; map: Record<string, number>; blank: number[] };
      layoutMs = performance.now() - tl;
      pagedTotal = layout.total;
      blankPages = layout.blank;
      shown = new Map(Object.entries(layout.map));
      const tp = performance.now();
      bytes = Buffer.from(await page.pdf(pdfOptions));
      pdfMs = performance.now() - tp;
      const facts = tryInspect(bytes);
      if (facts && facts.pages !== layout.total) throw new DocumentRenderError(`Paged.js laid out ${layout.total} pages but PDF has ${facts.pages}`);
    } else {
      await injectStyle(page, chromeTocCss(sel));
      const tp = performance.now();
      passes = 0;
      const print = async () => {
        passes++;
        return Buffer.from(await page.pdf(pdfOptions));
      };
      bytes = await print(); // pass 1: TOC numbers blank (fixed-width slot, so no reflow)
      for (let i = 0; i < 3; i++) {
        const facts = inspectPdf(bytes);
        const next = new Map(ids.map((id) => [id, facts.dests.get(id) ?? 0]));
        if (ids.every((id) => shown.get(id) === next.get(id))) break; // numbers in the PDF match what it shows
        shown = next;
        await page.evaluate(
          `((map) => { for (const a of document.querySelectorAll(${JSON.stringify(sel)})) { a.dataset.page = String(map[(${slotTargetJs})(a)] || "?"); } })(${JSON.stringify(Object.fromEntries(next))})`,
        );
        bytes = await print();
      }
      pdfMs = performance.now() - tp;
    }

    if (bytes.subarray(0, 4).toString("ascii") !== "%PDF") throw new DocumentRenderError("Chrome returned an invalid PDF");
    const facts = engine === "chrome" ? inspectPdf(bytes) : tryInspect(bytes);
    if (facts) {
      const problems = verifyToc(shown, ids, facts);
      if (problems.length && strict) throw new DocumentRenderError(`TOC verification failed:\n${problems.join("\n")}`);
      // repo: the page size is part of the contract per document type (§11), so prove it from the bytes.
      if (opts.pageSize) {
        const wrong = facts.pageBoxes.findIndex((b) => !matchesPageSize(opts.pageSize!, b));
        if (wrong !== -1) {
          const b = facts.pageBoxes[wrong];
          throw new DocumentRenderError(`Page ${wrong + 1} is ${b.width}x${b.height}pt, expected ${PAGE_SIZES[opts.pageSize].css}`);
        }
      }
    }
    return {
      bytes,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      pages: facts?.pages ?? pagedTotal,
      engine,
      chrome: ctx.engine,
      toc: ids.map((id) => ({ id, page: facts?.dests.get(id) ?? shown.get(id) ?? 0 })),
      facts: facts
        ? {
            pages: facts.pages,
            tagged: facts.tagged,
            outlineCount: facts.outlineCount,
            embeddedFonts: facts.embeddedFonts,
            nonEmbeddedFonts: facts.nonEmbeddedFonts,
            type3Fonts: facts.type3Fonts,
            pageBoxes: facts.pageBoxes,
          }
        : null,
      timings: { layoutMs: Math.round(layoutMs), pdfMs: Math.round(pdfMs), totalMs: Math.round(performance.now() - t0), passes },
      blankPages,
    };
  }, opts.timeoutMs ?? 180_000);
}

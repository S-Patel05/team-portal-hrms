import "server-only";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import type { Page } from "puppeteer-core";
import { db } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import { printFontFaceCss } from "./assets";
import { cachedDiagrams, diagramHash, normalizeDiagramSource, rendererLabel, type DiagramRender } from "./diagram-cache";
import { withRenderPage } from "./pdf";
import { renderDiagramCache } from "./schema";
import { SvgRejected, sanitizeSvg } from "./svg-sanitize";

/**
 * Mermaid → SVG (+ PNG for DOCX) in headless Chrome, cached by content hash (DOC-02/03/05, DOC-STYLE B5
 * "rendered to SVG on the server before printing").
 *
 * - Mermaid's own browser bundle is evaluated in a blank render page from `withRenderPage()` (network
 *   blocked, own BrowserContext, bounded concurrency, hard timeout). No CDN, no Node DOM shims.
 * - The page loads the shared STATIC print fonts, so Mermaid measures labels with the same Geist the PDF
 *   embeds: boxes fit their text in print.
 * - `securityLevel: "strict"`, `htmlLabels: false` (plain SVG text, no foreignObject), then `sanitizeSvg()`.
 * - Output per source: sanitized SVG with an intrinsic size, and a 2x PNG screenshot of it on white.
 * - Results are stored in `render_diagram_cache` by `diagramHash(source)`. A source Mermaid rejects is
 *   cached as `invalid` (renderers print the source panel); infrastructure failures are not cached.
 */

const MAX_SOURCES_PER_PAGE = 40;
const MAX_PNG_WIDTH_CSS = 1400;

/** Brand theme (DOC-STYLE D1): paper nodes, ink lines and text, no accent colour inside diagrams. */
const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: "strict",
  theme: "base",
  look: "classic",
  htmlLabels: false,
  flowchart: { htmlLabels: false, useMaxWidth: false, curve: "basis" },
  sequence: { useMaxWidth: false },
  er: { useMaxWidth: false },
  class: { useMaxWidth: false },
  state: { useMaxWidth: false },
  gantt: { useMaxWidth: false },
  maxTextSize: 20_000,
  maxEdges: 500,
  fontFamily: '"Geist", "Helvetica Neue", Arial, sans-serif',
  themeVariables: {
    fontFamily: '"Geist", "Helvetica Neue", Arial, sans-serif',
    fontSize: "14px",
    background: "#FFFFFF",
    primaryColor: "#F2EEE6",
    primaryTextColor: "#111214",
    primaryBorderColor: "#111214",
    secondaryColor: "#FFFFFF",
    secondaryTextColor: "#111214",
    secondaryBorderColor: "#5C5953",
    tertiaryColor: "#FFFFFF",
    tertiaryTextColor: "#111214",
    tertiaryBorderColor: "#5C5953",
    lineColor: "#16181C",
    textColor: "#111214",
    noteBkgColor: "#F2EEE6",
    noteTextColor: "#111214",
    noteBorderColor: "#5C5953",
    edgeLabelBackground: "#FFFFFF",
    clusterBkg: "#FBFAF7",
    clusterBorder: "#5C5953",
  },
} as const;

let mermaidScript: Promise<string> | null = null;

function mermaidBundlePath(): string {
  try {
    return createRequire(path.join(/*turbopackIgnore: true*/ process.cwd(), "package.json")).resolve("mermaid/dist/mermaid.min.js");
  } catch {
    return path.join(/*turbopackIgnore: true*/ process.cwd(), "node_modules", "mermaid", "dist", "mermaid.min.js");
  }
}

function loadMermaidScript(): Promise<string> {
  mermaidScript ??= readFile(/*turbopackIgnore: true*/ mermaidBundlePath(), "utf8").catch((err) => {
    mermaidScript = null;
    throw err;
  });
  return mermaidScript;
}

interface PageResult {
  ok: boolean;
  svg?: string;
  error?: string;
}

/** Draw sources in one page. Parse errors are per-diagram results, never thrown. */
async function drawInPage(page: Page, items: { id: string; source: string }[]): Promise<Map<string, { svg: string | null; png: Buffer | null; width: number | null; height: number | null; error: string | null }>> {
  const [script, fonts] = await Promise.all([loadMermaidScript(), printFontFaceCss()]);
  await page.setViewport({ width: 1600, height: 1200, deviceScaleFactor: 2 });
  await page.emulateMediaType("screen");
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><style>${fonts}</style><style>html,body{margin:0;background:#fff}#shot{display:inline-block;padding:16px;background:#fff}#shot svg{display:block}</style></head><body><div id="host"></div><div id="shot"></div></body></html>`,
    { waitUntil: "load" },
  );
  await page.evaluate("document.fonts.ready.then(() => true)");
  await page.evaluate(script);
  await page.evaluate((config) => {
    (globalThis as unknown as { mermaid: { initialize: (c: unknown) => void } }).mermaid.initialize(config);
  }, MERMAID_CONFIG as unknown as Record<string, unknown>);

  const out = new Map<string, { svg: string | null; png: Buffer | null; width: number | null; height: number | null; error: string | null }>();
  for (const item of items) {
    const res = (await page.evaluate(
      async ({ id, source }) => {
        const m = (globalThis as unknown as { mermaid: { parse: (s: string) => Promise<unknown>; render: (id: string, s: string) => Promise<{ svg: string }> } }).mermaid;
        try {
          await m.parse(source);
          const { svg } = await m.render(id, source);
          // SVG-text edge labels have no background box, so a label sits on top of its line. Give each one a white
          // box measured in the page (a stroked-text halo would make Chrome embed the font as Type 3 in the PDF).
          const host = document.getElementById("host")!;
          host.innerHTML = svg;
          const el = host.querySelector("svg");
          if (!el) return { ok: true, svg };
          for (const label of Array.from(el.querySelectorAll("g.edgeLabel"))) {
            const text = label.querySelector("text");
            if (!text || !text.textContent?.trim()) continue;
            const box = (text as SVGGraphicsElement).getBBox();
            if (!box.width || !box.height) continue;
            const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            rect.setAttribute("x", String(box.x - 3));
            rect.setAttribute("y", String(box.y - 1));
            rect.setAttribute("width", String(box.width + 6));
            rect.setAttribute("height", String(box.height + 2));
            rect.setAttribute("fill", "#FFFFFF");
            text.parentNode!.insertBefore(rect, text);
          }
          const out = new XMLSerializer().serializeToString(el);
          host.innerHTML = "";
          return { ok: true, svg: out };
        } catch (e) {
          return { ok: false, error: String((e as Error)?.message ?? e).slice(0, 600) };
        } finally {
          // Mermaid leaves its scratch (and error) SVG in the body on failure.
          document.getElementById(`d${id}`)?.remove();
          document.getElementById(id)?.remove();
        }
      },
      item,
    )) as PageResult;
    if (!res.ok || !res.svg) {
      out.set(item.id, { svg: null, png: null, width: null, height: null, error: res.error ?? "Mermaid could not draw this diagram." });
      continue;
    }
    let clean: ReturnType<typeof sanitizeSvg>;
    try {
      clean = sanitizeSvg(res.svg);
    } catch (err) {
      out.set(item.id, { svg: null, png: null, width: null, height: null, error: err instanceof SvgRejected ? err.message : "The drawing could not be made safe to embed." });
      continue;
    }
    // PNG for DOCX: the same sanitized SVG on white, screenshot at 2x, wide drawings scaled to fit.
    const scale = clean.width && clean.width > MAX_PNG_WIDTH_CSS ? MAX_PNG_WIDTH_CSS / clean.width : 1;
    await page.evaluate(
      ({ svg, w, h }) => {
        const shot = document.getElementById("shot")!;
        shot.innerHTML = svg;
        const el = shot.querySelector("svg");
        if (el && w && h) {
          el.setAttribute("width", String(w));
          el.setAttribute("height", String(h));
        }
      },
      { svg: clean.svg, w: clean.width ? Math.round(clean.width * scale) : null, h: clean.height ? Math.round(clean.height * scale) : null },
    );
    const handle = await page.$("#shot");
    const png = handle ? Buffer.from(await handle.screenshot({ type: "png", omitBackground: false })) : null;
    out.set(item.id, { svg: clean.svg, png, width: clean.width, height: clean.height, error: null });
  }
  return out;
}

/**
 * Draw diagrams in one sandboxed render page, WITHOUT the cache (tests, previews). `id` must be a valid XML id;
 * it scopes the drawing's own CSS. Throws only when Chrome itself fails; a source Mermaid rejects comes back
 * with `svg: null` and the reason in `error`.
 */
export function drawMermaid(items: { id: string; source: string }[], timeoutMs = 90_000) {
  return withRenderPage((page) => drawInPage(page, items), timeoutMs);
}

/**
 * Draw any of `sources` not yet in the cache, store the results, and return every render by hash. Never
 * throws: when Chrome is unavailable the missing diagrams are simply absent from the map (callers print the
 * source panel) and a warning is logged.
 */
export async function ensureDiagrams(sources: readonly string[], opts: { png?: boolean; timeoutMs?: number } = {}): Promise<Map<string, DiagramRender>> {
  const unique = new Map<string, string>();
  for (const s of sources) {
    const n = normalizeDiagramSource(s);
    if (n) unique.set(diagramHash(n), n);
  }
  if (!unique.size) return new Map();
  const have = await cachedDiagrams([...unique.values()], { png: opts.png ?? true });
  const missing = [...unique].filter(([hash]) => !have.has(hash));
  for (let i = 0; i < missing.length; i += MAX_SOURCES_PER_PAGE) {
    const batch = missing.slice(i, i + MAX_SOURCES_PER_PAGE).map(([hash, source]) => ({ id: `kwd-${hash.slice(0, 16)}`, hash, source }));
    let drawn: Awaited<ReturnType<typeof drawInPage>>;
    try {
      drawn = await drawMermaid(batch, opts.timeoutMs ?? 90_000);
    } catch (err) {
      logger.warn({ err: (err as Error)?.message, diagrams: batch.length }, "diagram render unavailable; printing the Mermaid source instead");
      continue;
    }
    const label = rendererLabel();
    for (const item of batch) {
      const r = drawn.get(item.id);
      if (!r) continue;
      const row = {
        hash: item.hash,
        status: (r.svg ? "ok" : "invalid") as "ok" | "invalid",
        svg: r.svg,
        png: r.png,
        width: r.width,
        height: r.height,
        error: r.error,
        renderer: label,
      };
      await db.insert(renderDiagramCache).values(row).onConflictDoNothing({ target: renderDiagramCache.hash });
      have.set(item.hash, { hash: row.hash, status: row.status, svg: row.svg, png: row.png, width: row.width, height: row.height, error: row.error });
    }
  }
  return have;
}

/**
 * Renders for the diagram blocks of a document, keyed by BLOCK id (what the PDF and DOCX renderers take).
 * Only `ok` renders are returned; anything else falls back to the source panel.
 */
export async function diagramsForBlocks(blocks: readonly { id: string; type: string; source?: string }[], opts: { png?: boolean } = {}): Promise<Map<string, DiagramRender>> {
  const diagrams = blocks.filter((b): b is { id: string; type: "diagram"; source: string } => b.type === "diagram" && typeof b.source === "string" && b.source.trim().length > 0);
  if (!diagrams.length) return new Map();
  const byHash = await ensureDiagrams(
    diagrams.map((d) => d.source),
    opts,
  );
  const out = new Map<string, DiagramRender>();
  for (const d of diagrams) {
    const r = byHash.get(diagramHash(d.source));
    if (r && r.status === "ok") out.set(d.id, r);
  }
  return out;
}

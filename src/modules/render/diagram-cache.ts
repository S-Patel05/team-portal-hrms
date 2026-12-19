import "server-only";
import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { renderDiagramCache, type RenderDiagramCacheRow } from "./schema";

/**
 * Diagram cache (read side). No Chrome here, so web routes (the share page) can look diagrams up without
 * pulling the renderer in; drawing happens in the worker (`mermaid.ts`, job `render.diagrams`).
 */

/** Bump when the theme, font set, sanitizer or output format changes (part of every hash). */
export const DIAGRAM_RENDERER_VERSION = "kw-diagram-v1";

/**
 * The Mermaid version drawings are made with: part of every cache key, so a Mermaid upgrade redraws every
 * diagram once. A constant, never read from `node_modules` at runtime: the web image (Next standalone output)
 * ships no `node_modules/mermaid`, so a runtime read answered "unknown" there while the worker answered the real
 * version, and the two processes computed different hashes for the same diagram (the share page never found
 * the worker's drawings and re-queued a job on every view). `diagram-cache.test.ts` fails when the installed
 * package and this constant disagree, so an upgrade must bump it.
 */
export const MERMAID_VERSION = "12.3.0";

export function rendererLabel(): string {
  return `${DIAGRAM_RENDERER_VERSION} · mermaid ${MERMAID_VERSION}`;
}

/** Normalised source: line endings and trailing whitespace never change the drawing. */
export function normalizeDiagramSource(source: string): string {
  return source
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

/** Content hash of a diagram source under the current renderer. */
export function diagramHash(source: string): string {
  return createHash("sha256").update(`${rendererLabel()}\n${normalizeDiagramSource(source)}`).digest("hex");
}

export interface DiagramRender {
  hash: string;
  status: "ok" | "invalid";
  /** Sanitized SVG (status ok). */
  svg: string | null;
  /** PNG at 2x (status ok). */
  png: Buffer | null;
  width: number | null;
  height: number | null;
  error: string | null;
}

export function toDiagramRender(row: RenderDiagramCacheRow): DiagramRender {
  return { hash: row.hash, status: row.status, svg: row.svg, png: row.png, width: row.width, height: row.height, error: row.error };
}

/**
 * Cached renders for these sources, keyed by hash (missing = not drawn yet). Never starts Chrome. The PNG
 * rendition is loaded only when asked for (DOCX); web pages need the SVG alone.
 */
export async function cachedDiagrams(sources: readonly string[], opts: { png?: boolean } = {}): Promise<Map<string, DiagramRender>> {
  const hashes = [...new Set(sources.filter((s) => s.trim()).map(diagramHash))];
  if (!hashes.length) return new Map();
  const t = renderDiagramCache;
  const rows = opts.png
    ? await db.select().from(t).where(inArray(t.hash, hashes))
    : (
        await db
          .select({ hash: t.hash, status: t.status, svg: t.svg, width: t.width, height: t.height, error: t.error, renderer: t.renderer, createdAt: t.createdAt })
          .from(t)
          .where(inArray(t.hash, hashes))
      ).map((r) => ({ ...r, png: null }));
  return new Map(rows.map((r) => [r.hash, toDiagramRender(r)]));
}

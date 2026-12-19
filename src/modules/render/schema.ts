/**
 * Module "render" — owner: PAYROLL (platform-grade rendering; diagram cache added by EXPORTS).
 * Drizzle tables for this module. Use RELATIVE imports (drizzle-kit loads this file),
 * e.g. `import { pk, timestamps } from "../../platform/db/columns";`.
 * Re-exported from `src/platform/db/schema.ts`.
 */
import { customType, integer, pgTable, text } from "drizzle-orm/pg-core";
import { createdAt } from "../../platform/db/columns";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/**
 * Rendered Mermaid diagrams, keyed by a content hash of (renderer version, Mermaid version, theme, source).
 * Rows are immutable facts about a source text: the same diagram is drawn once and reused by every PDF,
 * DOCX and share page that contains it. `invalid` rows record sources Mermaid cannot draw (syntax errors,
 * unsupported output), so renderers fall back to the source panel without retrying in Chrome each time.
 * Infrastructure failures (Chrome missing, timeouts) are never cached.
 */
export const renderDiagramCache = pgTable("render_diagram_cache", {
  /** sha256 hex (see `diagramHash`). */
  hash: text("hash").primaryKey(),
  status: text("status").$type<"ok" | "invalid">().notNull(),
  /** Sanitized SVG markup (status ok). */
  svg: text("svg"),
  /** PNG rendition at 2x (status ok), for DOCX. */
  png: bytea("png"),
  /** Intrinsic size of the SVG in CSS px. */
  width: integer("width"),
  height: integer("height"),
  /** Why the source could not be drawn (status invalid); shown to staff, never printed. */
  error: text("error"),
  /** "kw-diagram-v1 · mermaid 12.3.0". */
  renderer: text("renderer").notNull(),
  createdAt: createdAt(),
});

export type RenderDiagramCacheRow = typeof renderDiagramCache.$inferSelect;

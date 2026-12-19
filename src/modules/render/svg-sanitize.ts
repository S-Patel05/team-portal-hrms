/**
 * SVG sanitizer for rendered diagrams (defence in depth). Pure and dependency-free.
 *
 * Mermaid already runs with `securityLevel: "strict"` (labels encoded, DOMPurify on its own output) and the
 * results are used only where scripts cannot run (inline in the PDF render page, whose CSP is
 * `default-src 'none'`; `<img src="data:image/svg+xml">` on the share page; a PNG in DOCX). This pass still
 * refuses anything an SVG could use to run code or reach the network, so a Mermaid bug cannot turn a
 * diagram into an attack:
 *  - elements: script, foreignObject (HTML inside SVG), iframe, object, embed, image, audio, video, and the
 *    SMIL animation elements (they can rewrite `href` at runtime) are removed;
 *  - attributes: every `on*` event handler is removed; `href` / `xlink:href` must be a same-document `#id`;
 *  - CSS: `@import`, `expression(`, and any `url(...)` that is not a same-document `#id` are removed;
 *  - anything still mentioning `javascript:` / `vbscript:` / `data:text/html` is rejected outright.
 * The root gets an explicit pixel width/height from its viewBox so the drawing has an intrinsic size in every
 * context (Mermaid emits `width="100%"` with a max-width style).
 */

export class SvgRejected extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "SvgRejected";
  }
}

export const MAX_SVG_BYTES = 1_500_000;

const DROP_WITH_CONTENT = ["script", "foreignObject", "iframe", "object", "embed", "audio", "video", "animate", "animateMotion", "animateTransform", "set", "image", "handler", "listener"];

function dropElements(svg: string): string {
  let out = svg;
  for (const tag of DROP_WITH_CONTENT) {
    // paired form (non-greedy, case-insensitive), then self-closing / stray opening and closing tags
    out = out.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), "");
    out = out.replace(new RegExp(`<\\/?${tag}\\b[^>]*>`, "gi"), "");
  }
  return out;
}

function cleanAttributes(svg: string): string {
  return (
    svg
      // event handlers, quoted or not
      .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      // hrefs that are not same-document fragments
      .replace(/\s+(xlink:)?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, _x, _q, dq, sq, uq) => {
        const v = String(dq ?? sq ?? uq ?? "").trim();
        return v.startsWith("#") ? m : "";
      })
  );
}

function cleanCss(svg: string): string {
  return svg
    .replace(/@import[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "(")
    .replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (m, _q, target: string) => (target.trim().startsWith("#") ? m : "none"));
}

function intrinsicSize(svg: string): { svg: string; width: number | null; height: number | null } {
  const open = /^<svg\b[^>]*>/i.exec(svg);
  if (!open) return { svg, width: null, height: null };
  const tag = open[0];
  const vb = /viewBox\s*=\s*"\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/i.exec(tag);
  if (!vb) return { svg, width: null, height: null };
  const width = Math.max(1, Math.round(Number(vb[3])));
  const height = Math.max(1, Math.round(Number(vb[4])));
  const next = tag
    .replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, "")
    .replace(/\sstyle\s*=\s*"[^"]*"/i, "")
    .replace(/^<svg\b/i, `<svg width="${width}" height="${height}"`);
  return { svg: next + svg.slice(tag.length), width, height };
}

/** Sanitize a rendered diagram. Throws `SvgRejected` when the markup cannot be made safe. */
export function sanitizeSvg(input: string): { svg: string; width: number | null; height: number | null } {
  const trimmed = input.trim().replace(/^<\?xml[^>]*>\s*/i, "");
  if (Buffer.byteLength(trimmed, "utf8") > MAX_SVG_BYTES) throw new SvgRejected("The diagram is too large to embed.");
  if (!/^<svg\b/i.test(trimmed) || !/<\/svg>$/i.test(trimmed)) throw new SvgRejected("Not an SVG document.");
  if (/<!DOCTYPE|<!ENTITY/i.test(trimmed)) throw new SvgRejected("SVG with a DOCTYPE or entity declarations.");
  const cleaned = cleanCss(cleanAttributes(dropElements(trimmed)));
  if (/(javascript|vbscript)\s*:|data\s*:\s*text\/html/i.test(cleaned)) throw new SvgRejected("SVG with a script URL.");
  if (/<(script|foreignObject|iframe|object|embed)\b/i.test(cleaned)) throw new SvgRejected("SVG with active content.");
  return intrinsicSize(cleaned);
}

/** `data:` URL of a sanitized SVG (for `<img>`; scripts never run in image context). */
export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

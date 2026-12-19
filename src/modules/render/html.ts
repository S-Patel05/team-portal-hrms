/**
 * Safe HTML templating for documents rendered to PDF (salary slips now, spec/proposal
 * exports later). Pure and dependency-free so templates are unit-testable and can be
 * previewed in a sandboxed iframe.
 *
 * Rules (ARCHITECTURE §6.1): no raw HTML passthrough. Interpolations are escaped unless
 * wrapped in `raw()` by template code (never user data). No scripts, no remote URLs.
 */

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "`": "&#96;",
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  return String(value).replace(/[&<>"'`]/g, (c) => ESCAPES[c]);
}

const RAW = Symbol("kw.raw-html");

export interface RawHtml {
  readonly [RAW]: true;
  readonly value: string;
}

/** Mark trusted template markup (never user input) as raw HTML. */
export function raw(value: string): RawHtml {
  return { [RAW]: true, value };
}

function isRaw(v: unknown): v is RawHtml {
  return typeof v === "object" && v !== null && (v as Record<symbol, unknown>)[RAW] === true;
}

function render(value: unknown): string {
  if (Array.isArray(value)) return value.map(render).join("");
  if (isRaw(value)) return value.value;
  return escapeHtml(value);
}

/** Tagged template: `html\`<p>${userText}</p>\`` escapes interpolations; nested `html` results compose. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): RawHtml {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return raw(out);
}

/** Only `data:` URLs of image types may be embedded (no network fetches during render). */
export function safeImageDataUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  return /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : null;
}

export function toDataUrl(contentType: string, body: Buffer): string {
  return `data:${contentType};base64,${body.toString("base64")}`;
}

/** Strict CSP for rendered documents: nothing loads except inline styles and data: assets. */
export const DOCUMENT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

export interface DocumentShell {
  title: string;
  lang?: string;
  css: string;
  body: RawHtml;
}

/** Wrap a body in a complete, self-contained HTML document. */
export function documentHtml({ title, lang = "en", css, body }: DocumentShell): string {
  return `<!doctype html><html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${DOCUMENT_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>${css}</style></head><body>${body.value}</body></html>`;
}

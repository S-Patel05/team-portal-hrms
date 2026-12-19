/**
 * Design tokens shared with the portal (DIRECTION-V2 now, v3-ready).
 *
 * The portal is the single source of truth: this reads its stylesheet(s) and keeps only the
 * token layer, so the extension and the portal can never drift apart:
 *   - `@custom-variant` lines (the `dark:` variant, v3's `hc:` and friends),
 *   - top-level `:root { … }`, `.dark { … }`, `[data-…] { … }` and `html[…] { … }` blocks,
 *   - `@media (…) { :root { … } }` blocks (v3's responsive type sizes),
 *   - `@theme inline { … }` (the Tailwind colour, font, radius, shadow and type mapping).
 * Everything else (imports, component classes, keyframes, utilities) stays in the portal.
 *
 * v3 moves the generated colours to `src/app/tokens.css`; when that file exists it is read first.
 * v3 keeps every v2 and shadcn token name, so the extension's classes keep working unchanged.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const TOKEN_SOURCES = ["src/app/tokens.css", "src/app/globals.css"] as const;

/** Split a stylesheet into its top-level statements (comments dropped, strings respected). */
export function topLevelStatements(css: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  let i = 0;
  let quote: string | null = null;
  const src = css;
  let buf = "";
  const flush = (end: number) => {
    buf += src.slice(start, end);
    const s = buf.trim();
    if (s) out.push(s);
    buf = "";
  };
  while (i < src.length) {
    const c = src[i]!;
    if (quote) {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i += 1;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      // Drop the comment but keep what came before it in the current statement.
      buf += src.slice(start, i);
      const end = src.indexOf("*/", i + 2);
      i = end === -1 ? src.length : end + 2;
      start = i;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      i += 1;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        flush(i + 1);
        start = i + 1;
      }
    } else if (c === ";" && depth === 0) {
      flush(i + 1);
      start = i + 1;
    }
    i += 1;
  }
  if (src.slice(start).trim()) flush(src.length);
  return out;
}

function prelude(statement: string): string {
  const brace = statement.indexOf("{");
  return (brace === -1 ? statement : statement.slice(0, brace)).trim();
}

const TOKEN_SELECTOR = /^(:root|\.dark|\[data-[^\]]+\]|html\[[^\]]+\]|:root\[[^\]]+\])(\s*,\s*(:root|\.dark|\[data-[^\]]+\]|html\[[^\]]+\]|:root\[[^\]]+\]|\.dark\s*\[[^\]]+\]))*$/;

/** Is this top-level statement part of the token layer? */
export function isTokenStatement(statement: string): boolean {
  const head = prelude(statement);
  if (head.startsWith("@custom-variant")) return true;
  if (/^@theme\s+inline\b/.test(head)) return true;
  if (head.startsWith("@media")) {
    const body = statement.slice(statement.indexOf("{") + 1, statement.lastIndexOf("}"));
    const inner = topLevelStatements(body);
    return inner.length > 0 && inner.every((s) => TOKEN_SELECTOR.test(prelude(s)));
  }
  return TOKEN_SELECTOR.test(head);
}

/** The token layer of one stylesheet. */
export function extractTokens(css: string): string[] {
  return topLevelStatements(css).filter(isTokenStatement);
}

/** Read the portal's token layer (repo root = the folder holding `src/app`). */
export function readPortalTokens(repoRoot: string): { css: string; sources: string[] } {
  const sources: string[] = [];
  const blocks: string[] = [];
  const seen = new Set<string>();
  for (const rel of TOKEN_SOURCES) {
    const file = path.join(repoRoot, rel);
    if (!existsSync(file)) continue;
    sources.push(rel);
    for (const block of extractTokens(readFileSync(file, "utf8"))) {
      // `@custom-variant dark …` may appear in both files; keep the first.
      const key = block.startsWith("@custom-variant") ? prelude(block).split(/\s+/)[1]! : block;
      if (seen.has(key)) continue;
      seen.add(key);
      blocks.push(block);
    }
  }
  if (!sources.length) throw new Error(`No portal stylesheet found under ${repoRoot} (looked for ${TOKEN_SOURCES.join(", ")})`);
  const header = `/* GENERATED from ${sources.join(" + ")} by extension/build/tokens.ts. Do not edit: change the portal's tokens and rebuild. */`;
  return { css: `${header}\n${blocks.join("\n\n")}\n`, sources };
}

/** Write `assets/tokens.generated.css` when it changed; returns the output path. */
export function syncTokens(extensionRoot: string): string {
  const repoRoot = path.resolve(extensionRoot, "..");
  const out = path.join(extensionRoot, "assets", "tokens.generated.css");
  const { css } = readPortalTokens(repoRoot);
  const current = existsSync(out) ? readFileSync(out, "utf8") : "";
  if (current !== css) {
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, css);
  }
  return out;
}

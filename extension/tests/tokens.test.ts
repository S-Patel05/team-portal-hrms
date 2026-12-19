import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractTokens, readPortalTokens, topLevelStatements } from "../build/tokens";

const SAMPLE = `@import "tailwindcss";
/* a comment with { braces } and a quote ' */
@custom-variant dark (&:is(.dark *));
:root { --ink: #111827; --font: "A {b}"; }
.dark { --ink: #f3f4f6; }
[data-contrast="more"] { --ink: #000; }
@media (max-width: 1023px) { :root { --size-ui: 0.9375rem; } }
@media (max-width: 767px) { .page { padding: 0; } }
@theme inline { --color-ink: var(--ink); }
@theme { --animate-x: x 1s; }
@layer components { .btn { color: red; } }
.card { color: blue; }`;

describe("portal design tokens (DIRECTION-V3)", () => {
  it("splits top-level statements, ignoring braces in comments and strings", () => {
    const s = topLevelStatements(SAMPLE);
    expect(s[0]).toBe('@import "tailwindcss";');
    expect(s).toContain(':root { --ink: #111827; --font: "A {b}"; }');
  });

  it("keeps only the token layer", () => {
    const kept = extractTokens(SAMPLE);
    expect(kept).toEqual([
      "@custom-variant dark (&:is(.dark *));",
      ':root { --ink: #111827; --font: "A {b}"; }',
      ".dark { --ink: #f3f4f6; }",
      '[data-contrast="more"] { --ink: #000; }',
      "@media (max-width: 1023px) { :root { --size-ui: 0.9375rem; } }",
      "@theme inline { --color-ink: var(--ink); }",
    ]);
  });

  it("reads the real portal stylesheet: both themes and the Tailwind mapping", () => {
    const { css, sources } = readPortalTokens(path.resolve(import.meta.dirname, "../.."));
    expect(sources).toContain("src/app/globals.css");
    // Light and dark values the portal's contrast test measures.
    expect(css).toMatch(/:root\s*\{[^}]*--background:\s*#f9f7f5/);
    expect(css).toMatch(/\.dark\s*\{[^}]*--background:\s*#120f0d/);
    expect(css).toMatch(/@theme inline\s*\{[^}]*--color-primary:\s*var\(--primary\)/);
    expect(css).toContain("@custom-variant dark");
    // Nothing from the portal's component layer.
    expect(css).not.toContain("@layer");
    expect(css).not.toContain("@import");
  });
});

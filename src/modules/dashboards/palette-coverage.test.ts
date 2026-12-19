import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NAV_ITEMS } from "@/config/nav";
import { modulePaletteActions } from "@/modules/palette-registry";

/**
 * ⌘K finds every page by its plain name (audit implication "⌘K finds pages", PLAT-05): every static
 * signed-in route is either a nav page (the palette lists all of them under Pages) or a palette
 * action that opens it. Pages with ids in the path open from their list page.
 */
const APP = path.join(process.cwd(), "src/app/(app)");
const NOT_A_DESTINATION = new Set(["/forbidden"]);

function staticRoutes(dir: string, base = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!statSync(full).isDirectory()) {
      if (name === "page.tsx") out.push(base || "/");
      continue;
    }
    if (name.startsWith("[") || name.startsWith("_") || name.startsWith("@")) continue;
    const seg = name.startsWith("(") ? "" : `/${name}`;
    out.push(...staticRoutes(full, `${base}${seg}`));
  }
  return out;
}

const pathOf = (href: string) => href.split(/[?#]/)[0]!;

describe("command palette coverage", () => {
  const routes = staticRoutes(APP).filter((r) => !NOT_A_DESTINATION.has(r));
  const reachable = new Set([...NAV_ITEMS.map((n) => pathOf(n.href)), ...modulePaletteActions.filter((a) => a.href).map((a) => pathOf(a.href!))]);

  it("finds every static page", () => {
    const missing = routes.filter((r) => !reachable.has(r));
    expect(missing).toEqual([]);
  });

  it("uses plain words, never codes or jargon, in palette labels", () => {
    for (const a of modulePaletteActions) {
      expect(a.label, a.id).not.toMatch(/\bEODs?\b|\bPTO\b|\bbaselin|\bunits?\b|\w+\.\w+\.\w+/i);
    }
  });

  it("knows the local words people search with", () => {
    const words = (s: string) => s.toLowerCase();
    const haystack = [
      ...NAV_ITEMS.flatMap((n) => [n.title, n.description, ...(n.keywords ?? [])]),
      ...modulePaletteActions.flatMap((a) => [a.label, ...(a.keywords ?? [])]),
    ].map(words);
    for (const q of ["chutti", "time off", "payslip", "salary", "report", "leave", "inbox"]) {
      expect(haystack.some((h) => h.includes(q)), q).toBe(true);
    }
  });
});

/**
 * PLAT-06 (responsive to 375px): a CSS grid with only a breakpoint column template
 * (`grid lg:grid-cols-[...]`) has one implicit `auto` column below that breakpoint. Its items
 * default to min-width:auto, so a `truncate`/nowrap line widens the whole page instead of
 * truncating (390px phones scrolled sideways and Clock out went off-screen on /attendance).
 * Layout grids on the daily-flow pages must declare a base track (`grid-cols-1`).
 * Live check: tests/http/mobile-and-headers.http.test.ts.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FILES = [
  "src/app/(app)/attendance/page.tsx",
  "src/app/(app)/attendance/corrections/[id]/page.tsx",
  "src/app/(app)/leave/page.tsx",
  "src/modules/attendance/components/working-now-board.tsx",
  "src/modules/approvals-ui/components/approvals-view.tsx",
];

/** class strings with `grid` and a responsive column template but no base template */
function unanchoredGrids(source: string): string[] {
  return [...source.matchAll(/className="([^"]*)"/g)]
    .map((m) => m[1]!)
    .filter((c) => /(^|\s)grid(\s|$)/.test(c) && /(^|\s)(sm|md|lg|xl|2xl):grid-cols-/.test(c) && !/(^|\s)grid-cols-/.test(c));
}

describe("daily-flow layout grids declare a base column", () => {
  it.each(FILES)("%s", (file) => {
    expect(unanchoredGrids(readFileSync(path.join(ROOT, file), "utf8"))).toEqual([]);
  });

  it("the detector flags the pattern that overflowed", () => {
    expect(unanchoredGrids(`<div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">`)).toHaveLength(1);
    expect(unanchoredGrids(`<div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">`)).toHaveLength(0);
  });
});

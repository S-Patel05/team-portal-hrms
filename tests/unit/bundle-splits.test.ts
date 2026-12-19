/**
 * Heavy client code stays out of first-load JS. A server module that statically imports a
 * "use client" component puts that component's chunk on every page of the route, rendered or not:
 * Recharts (~108 KB gzip) shipped on /dashboard to every employee, and the palette (cmdk + every
 * module's actions) on every page.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (f: string) => readFileSync(path.resolve(__dirname, "../..", f), "utf8");
const staticImports = (src: string) => [...src.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]!);

describe("code-split client code", () => {
  it("the dashboard loads the finance chart lazily", () => {
    expect(staticImports(read("src/modules/dashboards/widgets.tsx"))).not.toContain("@/modules/finance/components/finance-charts");
    expect(read("src/modules/dashboards/components/lazy-cost-chart.tsx")).toMatch(/dynamic\(\(\) => import\("@\/modules\/finance\/components\/finance-charts"\)/);
  });

  it("the shell loads the command palette on first open", () => {
    for (const f of ["src/components/shell/app-shell.tsx", "src/components/shell/top-bar.tsx", "src/components/shell/palette-trigger.tsx"]) {
      expect(staticImports(read(f)), f).not.toContain("./command-palette");
    }
    expect(read("src/components/shell/lazy-command-palette.tsx")).toMatch(/dynamic\(\(\) => import\("\.\/command-palette"\)/);
  });
});

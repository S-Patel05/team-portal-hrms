/**
 * The diagram cache key must be the same in every process (web image, worker, scripts) whatever its working
 * directory or file layout: the web standalone image has no `node_modules/mermaid`, and a key read from disk
 * made the share page miss every drawing the worker cached.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DIAGRAM_RENDERER_VERSION, MERMAID_VERSION, diagramHash, rendererLabel } from "./diagram-cache";

const SOURCE = "flowchart LR\n  RBAC[Access control] --> POS[Point of sale]";
const startCwd = process.cwd();

afterEach(() => {
  process.chdir(startCwd);
});

describe("diagram cache key", () => {
  it("names the installed Mermaid version (bump MERMAID_VERSION when upgrading mermaid)", () => {
    const pkg = JSON.parse(readFileSync(path.join(startCwd, "node_modules", "mermaid", "package.json"), "utf8")) as { version: string };
    expect(MERMAID_VERSION).toBe(pkg.version);
    expect(rendererLabel()).toBe(`${DIAGRAM_RENDERER_VERSION} · mermaid ${pkg.version}`);
    expect(rendererLabel()).not.toContain("unknown");
  });

  it("does not depend on the working directory (a process without node_modules computes the same hash)", () => {
    const before = diagramHash(SOURCE);
    process.chdir(mkdtempSync(path.join(os.tmpdir(), "kw-no-node-modules-")));
    expect(diagramHash(SOURCE)).toBe(before);
    expect(rendererLabel()).toContain(MERMAID_VERSION);
  });
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ExtractionRefusedError } from "@/modules/engine/extract";
import { ISOLATION_LIMITS, childExecArgv, extractTextIsolated } from "@/modules/engine/extract-isolated";

/** Isolated extraction: a parser blow-up or a slow file kills only the child process. */

const CHROME_PDF = readFileSync(path.resolve(__dirname, "../fixtures/pdf/chrome-brief.pdf"));

describe("isolated source extraction", () => {
  it("extracts in a child process and returns the same result", async () => {
    const ex = await extractTextIsolated(CHROME_PDF, "application/pdf", "brief.pdf");
    expect(ex.meta.textLayer).toBe("reliable");
    expect(ex.text).toContain("Invoices must sync to QuickBooks Online every night.");
  });

  it("stops a file that takes too long", async () => {
    await expect(extractTextIsolated(CHROME_PDF, "application/pdf", "brief.pdf", { ...ISOLATION_LIMITS, timeoutMs: 5 })).rejects.toThrow(/longer than/);
  });

  it("reports a child that dies (heap cap) as a refused file, never crashing the caller", async () => {
    // 1 MB heap cannot even boot the loader: the child exits without a reply.
    const err = await extractTextIsolated(CHROME_PDF, "application/pdf", "brief.pdf", { ...ISOLATION_LIMITS, maxOldSpaceMb: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(ExtractionRefusedError);
  });

  it("keeps loader flags but drops env files, debuggers and heap overrides", () => {
    const args = childExecArgv(["--require", "/x/preflight.cjs", "--import", "file:///x/tsx/loader.mjs", "--env-file-if-exists=.env.local", "--env-file", ".env", "--inspect=9229", "--max-old-space-size=8000"], 512);
    expect(args).toEqual(["--require", "/x/preflight.cjs", "--import", "file:///x/tsx/loader.mjs", "--max-old-space-size=512"]);
    expect(childExecArgv([], 256)).toEqual(["--import", "tsx", "--max-old-space-size=256"]);
  });
});

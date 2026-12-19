import { describe, expect, it } from "vitest";
import { baselineVersionLabel, cleanBaselineLabel, versionWithBaseline } from "./labels";

describe("baseline labels", () => {
  it("formats one clean label", () => {
    expect(baselineVersionLabel(2, "v3")).toBe("Baseline 2 · v3");
    expect(baselineVersionLabel("Baseline 2", "v3")).toBe("Baseline 2 · v3");
    expect(versionWithBaseline("v3", 2)).toBe("Baseline 2 · v3");
    expect(versionWithBaseline("v4", null)).toBe("v4");
  });

  it("never produces nested parentheses when a sentence wraps the label", () => {
    expect(`scoped on TABL (${baselineVersionLabel(2, "v3")})`).toBe("scoped on TABL (Baseline 2 · v3)");
  });

  it("rewrites the legacy stored forms", () => {
    expect(cleanBaselineLabel("Baseline 2 (v3)")).toBe("Baseline 2 · v3");
    expect(cleanBaselineLabel("v3 (Baseline 2)")).toBe("Baseline 2 · v3");
    expect(cleanBaselineLabel("Baseline 2 · v3")).toBe("Baseline 2 · v3");
    expect(cleanBaselineLabel(" Baseline 1 ")).toBe("Baseline 1");
  });
});

import { describe, expect, it } from "vitest";
import { AUDIT_AREAS, areaOf, describeAction } from "./labels";

describe("audit labels (DIRECTION-V3 §10: plain audit sentences, never event codes)", () => {
  it("phrases known actions as plain sentences", () => {
    expect(describeAction("salary.self.read")).toBe("opened their own salary slip");
    expect(describeAction("leave.request.approve")).toBe("approved leave");
    expect(describeAction("payroll.ack.received")).toBe("confirmed their pay arrived");
    expect(describeAction("payroll.ack.discrepancy")).toBe("reported a problem with their pay");
  });

  it("never shows a raw dotted code, even for actions without a written phrase", () => {
    for (const code of ["generation.question.answer", "connector.probe.start", "specs.assumption.acknowledge", "made.up.thing"]) {
      const phrase = describeAction(code);
      expect(phrase).not.toContain(".");
      expect(phrase).not.toContain("_");
      expect(phrase.length).toBeGreaterThan(5);
    }
  });

  it("files every area prefix once", () => {
    const prefixes = AUDIT_AREAS.flatMap((a) => a.prefixes);
    expect(new Set(prefixes).size).toBe(prefixes.length);
    expect(areaOf("payroll.run.approve")).toBe("pay");
    expect(areaOf("team_type.create")).toBe("people");
    expect(areaOf("engine.run.start")).toBeNull();
  });
});

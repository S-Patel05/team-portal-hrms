import { describe, expect, it } from "vitest";
import { bucketRows, presenceBucket } from "./presence-buckets";

const now = new Date("2026-11-26T05:00:00.000Z");
const started = "2026-11-26T04:00:00.000Z";
const soon = "2026-11-26T06:00:00.000Z";

describe("presence buckets (L5: Home and Working now count the same way)", () => {
  it("puts each person in exactly one bucket", () => {
    expect(presenceBucket({ state: "working", isShiftDay: true, shiftStart: started }, now)).toBe("working");
    expect(presenceBucket({ state: "on_break", isShiftDay: true, shiftStart: started }, now)).toBe("on_break");
    expect(presenceBucket({ state: "not_started", isShiftDay: true, shiftStart: started }, now)).toBe("not_in");
    expect(presenceBucket({ state: "not_started", isShiftDay: true, shiftStart: soon }, now)).toBe("later");
    expect(presenceBucket({ state: "not_started", isShiftDay: false, shiftStart: null }, now)).toBe("day_off");
    expect(presenceBucket({ state: "off", isShiftDay: true, shiftStart: started }, now)).toBe("off");
  });

  it("never counts a break as working", () => {
    const rows = [
      { state: "working" as const, isShiftDay: true, shiftStart: started },
      { state: "on_break" as const, isShiftDay: true, shiftStart: started },
      { state: "on_break" as const, isShiftDay: true, shiftStart: new Date(started) },
    ];
    const b = bucketRows(rows, now);
    expect(b.working).toHaveLength(1);
    expect(b.on_break).toHaveLength(2);
    expect(Object.values(b).reduce((n, l) => n + l.length, 0)).toBe(rows.length);
  });
});

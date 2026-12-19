import { describe, expect, it } from "vitest";
import { humanizeAction } from "./labels";

describe("humanizeAction", () => {
  it("keeps the audit viewer's phrasing for known actions", () => {
    expect(humanizeAction("employee.payout.reveal")).toBe("looked at a full account number");
  });
  it("uses the audit viewer's plain phrases where it has one", () => {
    expect(humanizeAction("payroll.evidence.read")).toBe("opened proof of a transfer");
    expect(humanizeAction("finance.dashboard.read")).toBe("opened the finance overview");
    expect(humanizeAction("payroll.run.submit")).toBe("sent payroll for approval");
  });
  it("turns unknown keys into verb + subject", () => {
    expect(humanizeAction("spec.baseline")).toBe("baselined spec");
  });
  it("falls back gracefully for unknown verbs and single words", () => {
    expect(humanizeAction("vault.key.rotate_now")).toBe("vault key: rotate now");
    expect(humanizeAction("login_failed")).toBe("login failed");
  });
});

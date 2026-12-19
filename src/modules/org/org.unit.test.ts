import { describe, expect, it } from "vitest";
import { accountNumberProblem, isValidIban, normalizeAccountNumber, payoutSchema, workScheduleSchema } from "./fields";
import { buildOrgTree, pathTo, type OrgNodeInput } from "./org-tree";
import { createRevealKeyPair, isRevealPublicKey, openSealed, sealForRecipient, groupAccountNumber } from "./reveal-crypto";
import { toneForPresence } from "./presence-adapter";
import { csvCell } from "@/modules/audit-ui/service";

describe("payout validation (ORG-09)", () => {
  it("accepts real IBANs and rejects checksum typos", () => {
    expect(isValidIban("GB82 WEST 1234 5698 7654 32")).toBe(true);
    expect(isValidIban("PK36SCBL0000001123456702")).toBe(true);
    expect(isValidIban("PK36SCBL0000001123456703")).toBe(false);
    expect(isValidIban("PK36SCBL00000011234567")).toBe(false); // wrong PK length
  });
  it("accepts plain account numbers and explains problems", () => {
    expect(accountNumberProblem("0101 0456 7890")).toBeNull();
    expect(accountNumberProblem("12-ab")).toMatch(/IBAN/);
    expect(accountNumberProblem("PK36SCBL0000001123456703")).toMatch(/checksum/);
    expect(normalizeAccountNumber(" pk36-scbl 0000 ")).toBe("PK36SCBL0000");
  });
  it("requires a bank name for bank transfers", () => {
    const r = payoutSchema.safeParse({ paymentMode: "bank_transfer", bankName: "", accountNumber: "" });
    expect(r.success).toBe(false);
    expect(payoutSchema.safeParse({ paymentMode: "wise" }).success).toBe(true);
  });
  it("validates work schedules", () => {
    expect(workScheduleSchema.safeParse({ startTime: "14:00", endTime: "23:00", workDays: [1, 2, 3, 4, 5] }).success).toBe(true);
    expect(workScheduleSchema.safeParse({ startTime: "9:00", endTime: "23:00", workDays: [1] }).success).toBe(false);
    expect(workScheduleSchema.safeParse({ startTime: "09:00", endTime: "09:00", workDays: [1] }).success).toBe(false);
    expect(workScheduleSchema.safeParse({ startTime: "09:00", endTime: "17:00", workDays: [] }).success).toBe(false);
  });
});

const node = (id: string, managerId: string | null): OrgNodeInput => ({
  id,
  name: id.toUpperCase(),
  designation: "x",
  department: "d",
  timezone: "Asia/Karachi",
  managerId,
  photoUrl: null,
  primaryTeam: null,
});

describe("org tree (ORG-05)", () => {
  it("nests reports under managers and counts descendants", () => {
    const { roots, total, maxDepth } = buildOrgTree([node("a", null), node("b", "a"), node("c", "b"), node("d", "a")]);
    expect(total).toBe(4);
    expect(roots.map((r) => r.id)).toEqual(["a"]);
    expect(roots[0].descendantCount).toBe(3);
    expect(maxDepth).toBe(2);
    expect(pathTo(roots, "c")).toEqual(["a", "b", "c"]);
  });
  it("never loses people to missing managers or reporting loops", () => {
    const { roots, total } = buildOrgTree([node("x", "y"), node("y", "x"), node("z", "gone"), node("s", "s")]);
    const all = (ns: typeof roots): string[] => ns.flatMap((n) => [n.id, ...all(n.children)]);
    expect(total).toBe(4);
    expect(all(roots).sort()).toEqual(["s", "x", "y", "z"]);
  });
});

describe("payout reveal sealing (ORG-09)", () => {
  it("round-trips only with the recipient key and the right AAD", async () => {
    const browser = await createRevealKeyPair();
    expect(isRevealPublicKey(browser.publicKey)).toBe(true);
    expect(isRevealPublicKey("abc")).toBe(false);
    const sealed = await sealForRecipient("PK84RVST0001010100007890", browser.publicKey, "req-1");
    expect(JSON.stringify(sealed)).not.toContain("MEZN");
    expect(await openSealed(sealed, browser.privateKey, "req-1")).toBe("PK84RVST0001010100007890");
    await expect(openSealed(sealed, browser.privateKey, "req-2")).rejects.toThrow();
    const other = await createRevealKeyPair();
    await expect(openSealed(sealed, other.privateKey, "req-1")).rejects.toThrow();
    expect(groupAccountNumber("PK36MEZN0001")).toBe("PK36 MEZN 0001");
  });
});

describe("misc helpers", () => {
  it("maps presence statuses to tones", () => {
    expect(toneForPresence("available")).toBe("available");
    expect(toneForPresence("in_a_meeting")).toBe("busy");
    expect(toneForPresence("prayer_break")).toBe("away");
    expect(toneForPresence("off_for_the_day")).toBe("offline");
    expect(toneForPresence("on_leave")).toBe("offline");
  });
  it("neutralises CSV formula injection", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("plain")).toBe(`"plain"`);
    expect(csvCell({ a: 1 })).toBe(`"{""a"":1}"`);
  });
});

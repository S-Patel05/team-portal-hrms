/**
 * "Seen" receipts (V3-DECISIONS D2) on a throwaway database: an approver who can decide a request
 * leaves one receipt when they open it; the requester sees it; nothing is recorded for someone who
 * opted out, during view-as, or for the requester themselves.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../../../tests/helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../../../tests/helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("./service");
let org: typeof import("@/modules/org/service");
let admin: Actor;
let employee: Actor;

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("./service");
  org = await import("@/modules/org/service");
  const sa = await makeEmployee({ role: "super_admin", name: "Sam Super" });
  const ad = await makeEmployee({ role: "admin", name: "Ada Admin", managerId: sa.id });
  const em = await makeEmployee({ role: "employee", name: "Eli Employee", managerId: ad.id });
  await makeTeam("People", [{ employeeId: ad.id, lead: true }, { employeeId: em.id }]);
  [admin, employee] = await Promise.all([ad, em].map((e) => actorFor(e.id)));
});

afterAll(async () => {
  await t?.drop();
});

describe("Seen receipts", () => {
  it("records the approver's first open, shows it to the requester, and respects the opt-out", async () => {
    const { requestId } = await org.requestProfileChange(employee, { changes: { city: "Karachi" }, reason: "Moved to Karachi" });

    // The requester opening their own request never leaves a receipt.
    const own = await svc.getRequestDetail(employee, requestId);
    expect(own.seen).toEqual([]);

    // View-as is read-only: nothing is written.
    await svc.getRequestDetail({ ...admin, readOnly: true }, requestId);
    expect((await svc.getRequestDetail(employee, requestId)).seen).toEqual([]);

    const asApprover = await svc.getRequestDetail(admin, requestId);
    expect(asApprover.canDecide).toBe(true);
    expect(asApprover.seen).toEqual([]); // approvers don't get the requester's receipts
    const mine = await svc.getRequestDetail(employee, requestId);
    expect(mine.seen.map((s) => s.name)).toEqual(["Ada Admin"]);
    expect((await svc.getMyRequests(employee)).find((r) => r.id === requestId)?.seenBy?.name).toBe("Ada Admin");

    // Opening again keeps the first time only.
    const first = mine.seen[0]!.at;
    await svc.getRequestDetail(admin, requestId);
    expect((await svc.getRequestDetail(employee, requestId)).seen[0]!.at).toEqual(first);

    // Opting out hides existing receipts and stops new ones.
    expect(await svc.getSeenSetting(admin)).toEqual({ shareSeen: true });
    await svc.updateSeenSetting(admin, false);
    expect((await svc.getRequestDetail(employee, requestId)).seen).toEqual([]);
    expect((await svc.getMyRequests(employee)).find((r) => r.id === requestId)?.seenBy).toBeNull();
    await svc.updateSeenSetting(admin, true);
  });

  it("refuses to change the setting in a read-only session", async () => {
    await expect(svc.updateSeenSetting({ ...admin, readOnly: true }, false)).rejects.toThrow();
  });
});

/**
 * Legal-name canary (BUILD-CONTRACT §9): a person with a distinctive LEGAL name working
 * under the WORK name "Casey W". Every client-facing / non-HR egress path that exists on
 * main must render the work name only; payroll/HR is the positive control.
 *
 * Wave-2 egress paths (client PDF/DOCX, share snapshot and public view, demo HTML and
 * prompts, proposal events/reviewer copy/drafting prompts, brand kit, generation prompts) are
 * in `legal-name-canary-wave2.db.test.ts`, which also checks the production needle matcher
 * (`legalNameNeedles()` / `findLegalNames()` in `modules/org/legal-name.ts`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import {
  LEGAL_NAME_CANARY,
  LEGAL_NAME_CANARY_FULL,
  expectLegalName,
  expectNoLegalNameLeak,
  findLegalNameLeak,
  makeCanaryEmployee,
} from "../helpers/legal-name-canary";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let canary: Actor;
let canaryId: string;
let manager: Actor;
let colleague: Actor;
let admin: Actor;
let projectId: string;

beforeAll(async () => {
  t = await createTestDb();
  const row = await makeCanaryEmployee({ role: "employee", workEmail: "casey@example.com" });
  canaryId = row.id;
  canary = await actorFor(row.id);
  manager = await actorFor((await makeEmployee({ role: "manager", name: "Tobias Brandt" })).id);
  colleague = await actorFor((await makeEmployee({ role: "employee", name: "Daniel Kim" })).id);
  admin = await actorFor((await makeEmployee({ role: "admin", name: "Nora Castillo" })).id);
  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(manager, { name: "Harborview Insurance Group", industry: "Insurance", contact: { name: "Dana Whitfield", email: "dana@example.com" } });
  projectId = (await clients.createProject(manager, { clientId: c.id, name: "Lead routing", type: "integration", ownerId: manager.employeeId, memberIds: [canaryId] })).id;
});
afterAll(async () => {
  await t?.drop();
});

describe("legal-name canary scaffolding", () => {
  it("detects the sentinel and passes the work name", () => {
    expect(findLegalNameLeak({ by: LEGAL_NAME_CANARY_FULL })).not.toBeNull();
    expect(findLegalNameLeak(`Owner: ${LEGAL_NAME_CANARY.lastName.toUpperCase()}`)).not.toBeNull();
    expect(() => expectNoLegalNameLeak({ by: LEGAL_NAME_CANARY.workName })).not.toThrow();
    expect(() => expectNoLegalNameLeak(LEGAL_NAME_CANARY_FULL, "pdf")).toThrow(/pdf/);
  });
});

describe("identity, email display name and session", () => {
  it("the actor, its DTO and the Better Auth user carry the work name only", async () => {
    const { toActorDTO } = await import("@/platform/authz/actor");
    expect(canary.name).toBe(LEGAL_NAME_CANARY.workName);
    expectNoLegalNameLeak(toActorDTO(canary), "actor DTO");
    const { db } = await import("@/platform/db/client");
    const { users } = await import("@/modules/identity/schema");
    const [u] = await db.select().from(users).where(eq(users.id, canary.userId!));
    expectNoLegalNameLeak(u, "users row (email display name)");
    const { listDevLoginEmployees } = await import("@/modules/identity/service");
    expectNoLegalNameLeak(await listDevLoginEmployees(), "dev login list");
  });
});

describe("directory, org chart, people pickers and search", () => {
  it("colleagues see the work name only and cannot find the person by legal name", async () => {
    const org = await import("@/modules/org/service");
    expectNoLegalNameLeak(await org.listDirectory(colleague), "directory");
    expectNoLegalNameLeak(await org.getDirectoryProfile(colleague, canaryId), "directory profile");
    expectNoLegalNameLeak(await org.getOrgChart(colleague), "org chart");
    expectNoLegalNameLeak(await org.listEmployeeOptions(colleague), "people picker");
    expect(await org.searchEmployees(colleague, LEGAL_NAME_CANARY.lastName)).toHaveLength(0);
    expect((await org.searchEmployees(colleague, "Casey")).map((r) => r.id)).toContain(canaryId);
    // People team (people.manage) may search and see the legal name.
    expect((await org.searchEmployees(admin, LEGAL_NAME_CANARY.lastName)).map((r) => r.id)).toContain(canaryId);
    expectLegalName(await org.listPeople(admin), "People admin list");
  });
});

describe("client-facing projects, specs and AI context", () => {
  it("project pages list the member by work name", async () => {
    const clients = await import("@/modules/clients/service");
    expectNoLegalNameLeak(await clients.getProject(manager, projectId), "project overview");
    expectNoLegalNameLeak(await clients.listProjects(manager), "project list");
  });

  it("AI chat context (prompt history) names the author by work name", async () => {
    const chat = await import("@/modules/engine/chat");
    const { userMessageId } = await chat.sendChatMessage(canary, projectId, "Where does the carrier webhook retry live?");
    const history = await chat.chatHistoryForPrompt(projectId, userMessageId);
    expect(history.some((h) => h.authorName === LEGAL_NAME_CANARY.workName)).toBe(true);
    expectNoLegalNameLeak(history, "AI chat prompt history");
    expectNoLegalNameLeak(await chat.listChatMessages(manager, projectId), "chat transcript");
  });

  it("spec authorship, members and comment threads use the work name", async () => {
    const specs = await import("@/modules/specs/service");
    const { id: docId } = await specs.createDocument(canary, { projectId, projectName: "Lead routing", title: "Lead routing SRS", kind: "srs", docCode: "LRT", template: "blank" });
    await specs.setMember(canary, docId, { employeeId: manager.employeeId, role: "editor" }).catch(() => undefined);
    const spec = await specs.loadSpec(canary, docId);
    expectNoLegalNameLeak(spec, "spec reader");
    expectNoLegalNameLeak(await specs.listMembers(canary, docId), "spec members");
    expectNoLegalNameLeak(await specs.listPeople(canary), "spec people picker");
    const target = spec.blocks[0];
    if (target) {
      await specs.addComment(canary, docId, { blockId: target.id, body: "Confirm the retry window with Dana.", viewingLabel: "Draft" });
      expectNoLegalNameLeak(await specs.listThreads(canary, docId, spec.blocks), "spec comments");
    }
    expectNoLegalNameLeak(await specs.listDocuments(canary), "spec list");
  });
});

describe("approvals: profile changes carrying legal names", () => {
  it("a delegate without people.manage never sees or decides a legal-name change", async () => {
    const ui = await import("@/modules/approvals-ui/service");
    const org = await import("@/modules/org/service");
    const { todayIn, addDaysToDate } = await import("@/platform/time");
    const today = todayIn("Asia/Karachi");
    // The People-team approver delegates ALL approvals to a colleague (allowed), and cannot
    // delegate profile changes explicitly to someone outside the People team.
    await ui.delegate(admin, { delegateId: colleague.employeeId, startsOn: addDaysToDate(today, -1), endsOn: addDaysToDate(today, 3) });
    await expect(ui.delegate(admin, { delegateId: manager.employeeId, startsOn: today, endsOn: addDaysToDate(today, 2), types: ["org.profile_change"] })).rejects.toThrow(/People team/);
    const { requestId } = await org.requestProfileChange(canary, { changes: { lastName: `${LEGAL_NAME_CANARY.lastName}-Oxby` }, reason: "Name on my new passport" });

    expect((await ui.getInbox(colleague)).some((r) => r.id === requestId)).toBe(false);
    const asDelegate = await ui.getRequestDetail(colleague, requestId);
    expectNoLegalNameLeak(asDelegate, "approval detail (delegate)");
    expect(asDelegate.canDecide).toBe(false);
    await expect(ui.decide(colleague, { requestId, decision: "approved" })).rejects.toThrow(/People team/);

    // Positive control: the People team sees the legal name.
    expectLegalName(await ui.getRequestDetail(admin, requestId), "approval detail (People team)");
    await ui.cancelMyRequest(canary, requestId);
  });
});

describe("payroll/HR is the positive control", () => {
  it("the legal-name helper returns the legal name only to authorized actors", async () => {
    const { legalName, payrollName } = await import("@/modules/org/legal-name");
    const { db } = await import("@/platform/db/client");
    const { employees } = await import("@/modules/org/schema");
    const [row] = await db.select().from(employees).where(eq(employees.id, canaryId));
    expect(legalName(row, admin)).toBe(LEGAL_NAME_CANARY_FULL);
    expect(legalName(row, canary)).toBe(LEGAL_NAME_CANARY_FULL);
    expect(() => legalName(row, colleague)).toThrow();
    expect(payrollName(row, colleague)).toBe(LEGAL_NAME_CANARY.workName);
  });
});

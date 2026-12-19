/**
 * Pricing and legal-name canaries extended to /api/ext/v1 (EXT-10, BUILD-CONTRACT §9, PROP-04).
 *
 * Seeds sentinel prices in every pricing field (the real pricing DAL) and a colleague whose LEGAL
 * name is a sentinel working under the WORK name "Casey W", then makes that colleague show up
 * everywhere the extension reads: leave approvals, notifications, assigned items, chat, the EOD
 * blocker notice. Every audience the extension can serve (the person, their lead, their manager
 * holding pricing.view, an admin granted pricing.view, a reviewer, a Super Admin who sees legal
 * names and prices in the portal) then calls EVERY extension endpoint: no response may carry a
 * price sentinel or the legal name. Positive controls prove the sentinels exist and are visible
 * where they are allowed, and that a legal name typed into free text is redacted on the way out.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { TokenResponse } from "@/contracts/ext";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import { setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import { PRICE_CANARY_MINOR, PRICE_CANARY_TEXT, PRICE_SENTINEL_MINOR, expectNoPricingLeak, findPricingLeak } from "../helpers/pricing-canary";
import { LEGAL_NAME_CANARY, LEGAL_NAME_CANARY_FULL, expectLegalName, expectNoLegalNameLeak, makeCanaryEmployee } from "../helpers/legal-name-canary";
import { allowTestExtensions, call, connect } from "../helpers/ext";

let t: TestDb;
let f: ProposalsFixture;
let proposalId: string;
let canaryId: string;
let superAdminId: string;
let annualId: string;
const tokens: Record<string, TokenResponse> = {};
/** Every write response the canary's own extension received. */
const writeBodies: { where: string; body: unknown }[] = [];

const pad = (n: number) => String(n).padStart(2, "0");
function nextMonday(minDays: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + minDays);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Every read the extension can make, plus a preview (a POST that changes nothing). */
function readCalls(leaveTypeId: string, start: string): { method: string; path: string; body?: unknown }[] {
  return [
    { method: "GET", path: "/me" },
    { method: "GET", path: "/summary" },
    { method: "GET", path: "/status" },
    { method: "GET", path: "/attendance/today" },
    { method: "GET", path: "/tasks" },
    { method: "GET", path: "/tasks?status=done" },
    { method: "GET", path: "/tasks?due=overdue" },
    { method: "GET", path: "/leave/balances" },
    { method: "GET", path: "/leave/requests" },
    { method: "POST", path: "/leave/preview", body: { leaveTypeId, startDate: start, endDate: start } },
    { method: "GET", path: "/approvals" },
    { method: "GET", path: "/notifications" },
    { method: "GET", path: "/notifications?filter=unread" },
    { method: "GET", path: "/notifications/unread-count" },
    { method: "GET", path: "/eod" },
    { method: "GET", path: "/chat/unread" },
  ];
}

beforeAll(async () => {
  allowTestExtensions();
  t = await createTestDb();
  const { db } = await import("@/platform/db/client");
  const { holidayCalendars } = await import("@/modules/holidays/schema");
  await db.insert(holidayCalendars).values({ code: "PK", name: "Pakistan", countryNames: ["Pakistan"], isDefault: true });

  f = await setupProposalsFixture();

  // ---- sentinel prices in every pricing field, through the real pricing DAL
  const proposals = await import("@/modules/proposals/service");
  const pricing = await import("@/modules/pricing/service");
  ({ id: proposalId } = await proposals.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 }));
  const p = await proposals.getProposal(f.manager, proposalId);
  await proposals.setEstimates(f.manager, proposalId, p.groups.flatMap((g) => g.items).map((i) => ({ blockId: i.blockId, effortTenths: 30 })));
  for (const tier of p.tiers) {
    await pricing.saveTierPricing(f.manager, {
      proposalId,
      tierId: tier.id,
      currency: "USD",
      note: `${PRICE_CANARY_TEXT} internal note`,
      revision: 0,
      lines: [
        { kind: "fee", label: `${PRICE_CANARY_TEXT} build`, description: `${PRICE_CANARY_TEXT} description`, quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_SENTINEL_MINOR },
        { kind: "fee", label: "Support", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_CANARY_MINOR },
      ],
      milestones: [
        { label: `${PRICE_CANARY_TEXT} deposit`, trigger: `${PRICE_CANARY_TEXT} trigger`, percentBp: 5000 },
        { label: "Go-live", trigger: "On acceptance", percentBp: 5000 },
      ],
    });
  }
  await pricing.getProposalPricing(f.manager, proposalId);
  // Reviews create approval requests and notifications for the reviewer and the lead.
  await proposals.assignReviewers(f.manager, proposalId, { reviewerIds: [f.reviewer.employeeId, f.teamLead.employeeId], dueAt: new Date(Date.now() + 86_400_000) });

  // ---- the legal-name canary works under "Casey W" in the lead's team, reporting to the manager
  const { employees } = await import("@/modules/org/schema");
  const canary = await makeCanaryEmployee({ role: "employee", workEmail: "casey@example.com" });
  canaryId = canary.id;
  await db.update(employees).set({ reportingManagerId: f.manager.employeeId }).where(eq(employees.id, canaryId));
  const team = await makeTeam("Platform", [{ employeeId: f.teamLead.employeeId, lead: true }, { employeeId: canaryId }]);
  superAdminId = (await makeEmployee({ role: "super_admin", name: "Ravi M" })).id;

  const leave = await import("@/modules/leave/service");
  const policy = {
    accrualMethod: "none" as const,
    annualUnits: 0,
    unlimited: false,
    carryOverCapUnits: 10,
    carryOverExpiryMonths: null,
    halfDayAllowed: true,
    minNoticeDays: 0,
    maxBackdateDays: 0,
    maxConsecutiveUnits: null,
    requiresAttachment: false,
    attachmentAfterUnits: null,
    prorateJoiners: true,
  };
  annualId = (await leave.createLeaveType(f.admin, { code: "annual", name: "Annual leave", paid: true, color: "info", effectiveFrom: "2026-01-01", policy })).type.id;
  await leave.adjustBalance(f.admin, { employeeId: canaryId, leaveTypeId: annualId, units: 20, reason: "Opening balance" });

  for (const [key, id] of [
    ["canary", canaryId],
    ["lead", f.teamLead.employeeId],
    ["manager", f.manager.employeeId],
    ["adminGranted", f.adminGranted.employeeId],
    ["reviewer", f.reviewer.employeeId],
    ["superAdmin", superAdminId],
  ] as const) {
    tokens[key] = await connect(id);
  }

  // ---- the canary acts through the extension; colleagues act in the portal
  const start = nextMonday(21);
  const writes: [string, string, unknown][] = [
    ["PUT", "/status", { status: "focus", message: "Writing the migration plan", expiry: "2h" }],
    ["POST", "/tasks", { title: "Prepare the release checklist", priority: "high" }],
    ["POST", "/tasks/capture", { url: "https://docs.example.com/plan", title: "Release plan", selection: "Freeze on Thursday" }],
    ["POST", "/leave/requests", { leaveTypeId: annualId, startDate: start, endDate: start, reason: "Family event" }],
    ["POST", "/attendance/clock-in", { mode: "remote" }],
  ];
  for (const [method, path, body] of writes) {
    const r = await call(method, path, { token: tokens.canary.access_token, body });
    expect(r.status, `${method} ${path}`).toBe(200);
    writeBodies.push({ where: `${method} ${path}`, body: r.json });
  }

  const tasks = await import("@/modules/tasks/service");
  const lead = await actorFor(f.teamLead.employeeId); // reloaded: now leads the canary's team
  await tasks.createItem(lead, { title: "Fix the flaky import job", assignee: { type: "employee", employeeId: canaryId } });
  // Free text that happens to carry the canary's legal name (the runtime guard must catch it).
  await tasks.createItem(lead, { title: `Call ${LEGAL_NAME_CANARY_FULL} about the handover`, priority: "urgent", assignee: { type: "self" } });

  const chat = await import("@/modules/chat/service");
  const canaryActor = await actorFor(canaryId);
  const dm = await chat.openChannel(canaryActor, { kind: "dm", id: f.teamLead.employeeId });
  await chat.postMessage(canaryActor, { channelId: dm.id, body: "Can you review my PR today?" });
  const teamChannel = await chat.openChannel(canaryActor, { kind: "team", id: team.id });
  await chat.postMessage(canaryActor, { channelId: teamChannel.id, body: "Deploy is green" });

  const day = await call<{ workDate: string }>("GET", "/eod", { token: tokens.canary.access_token });
  const eod = await call("POST", "/eod", {
    token: tokens.canary.access_token,
    body: { workDate: day.json.workDate, lines: [{ kind: "done", text: "Shipped the importer" }, { kind: "blocker", text: "Waiting for staging access" }], minutesWorked: 420 },
  });
  expect(eod.status).toBe(200);
  writeBodies.push({ where: "POST /eod", body: eod.json });
  const { resetEgressCache } = await import("@/modules/ext-api/egress");
  resetEgressCache();
});

afterAll(async () => {
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  setFakeProviderForTests(null);
  await t?.drop();
});

describe("positive controls: the sentinels exist and are visible where they are allowed", () => {
  it("prices are in the pricing store and in the manager's portal view", async () => {
    const pricing = await import("@/modules/pricing/service");
    expect(findPricingLeak(await pricing.getProposalPricing(f.manager, proposalId))).not.toBeNull();
    expect(findPricingLeak(await pricing.getProposalPricing(f.adminGranted, proposalId))).not.toBeNull();
  });

  it("the Super Admin sees the legal name in the portal (People)", async () => {
    const org = await import("@/modules/org/service");
    expectLegalName(await org.listPeople(await actorFor(superAdminId)), "People list (portal)");
  });
});

describe("no extension response carries a price or a legal name", () => {
  const audiences = ["canary", "lead", "manager", "adminGranted", "reviewer", "superAdmin"] as const;

  it.each(audiences)("%s: every endpoint", async (who) => {
    const { resetExtRateLimits } = await import("@/modules/devices/rate-limit");
    resetExtRateLimits();
    for (const c of readCalls(annualId, nextMonday(35))) {
      const r = await call(c.method, c.path, { token: tokens[who].access_token, body: c.body });
      expect(r.status, `${who} ${c.method} ${c.path}: ${JSON.stringify(r.json).slice(0, 200)}`).toBe(200);
      expectNoPricingLeak(r.json, `${who} ${c.method} ${c.path}`);
      expectNoLegalNameLeak(r.json, `${who} ${c.method} ${c.path}`);
    }
  });

  it("the canary's own writes come back with the work name only", () => {
    expect(writeBodies.length).toBeGreaterThan(4);
    for (const w of writeBodies) {
      expectNoLegalNameLeak(w.body, `canary ${w.where}`);
      expectNoPricingLeak(w.body, `canary ${w.where}`);
    }
  });

  it("the person is shown by work name, even to themself and to a Super Admin", async () => {
    const me = await call<{ name: string; firstName: string; email: string }>("GET", "/me", { token: tokens.canary.access_token });
    expect(me.json).toMatchObject({ name: LEGAL_NAME_CANARY.workName, firstName: "Casey", email: "casey@example.com" });
    const inbox = await call<{ items: { requesterName: string; type: string }[] }>("GET", "/approvals", { token: tokens.lead.access_token });
    expect(inbox.json.items.find((i) => i.type === "leave.request")?.requesterName).toBe(LEGAL_NAME_CANARY.workName);
    const chat = await call<{ conversations: { kind: string; title: string }[] }>("GET", "/chat/unread", { token: tokens.lead.access_token });
    expect(chat.json.conversations.find((c) => c.kind === "dm")?.title).toBe(LEGAL_NAME_CANARY.workName);
    const notes = await call<{ items: { title: string }[] }>("GET", "/notifications", { token: tokens.lead.access_token });
    expect(notes.json.items.some((n) => n.title.includes(LEGAL_NAME_CANARY.workName))).toBe(true);
  });

  it("a legal name typed into free text is redacted on the way out", async () => {
    const r = await call<{ items: { title: string }[] }>("GET", "/tasks", { token: tokens.lead.access_token });
    const titles = r.json.items.map((i) => i.title);
    expect(titles).toContain("Call [name hidden] about the handover");
    expectNoLegalNameLeak(r.json, "lead /tasks");
  });

  it("a reviewer learns only that a request waits in the portal, never its prices", async () => {
    const r = await call<{ items: unknown[]; elsewhere: { count: number } }>("GET", "/approvals", { token: tokens.reviewer.access_token });
    expect(r.json.items).toHaveLength(0);
    expect(r.json.elsewhere.count).toBeGreaterThanOrEqual(1);
  });
});

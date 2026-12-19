/**
 * Release-gate re-review regressions (security findings, 2026-11-24), against Postgres:
 *  1. Sign-in identity is Super-Admin-only. An Admin cannot attach a second Google identity to
 *     anyone; payroll grants are Super-Admin-only; a legacy alternate added by a non-Super-Admin
 *     is excluded from maker-checker (its adder cannot approve a run the puppet made) and is
 *     revoked as soon as the person's access widens (promotion, grant, removed deny).
 *  2. people.manage counts only company-wide: a team-scoped grant is refused, and a legacy one
 *     authorizes nothing (records, legal names, payout details, sign-in, deactivation).
 *  3. Spec image blocks may reference only the project's own spec images; exports and public
 *     share links never serve any other stored file (brand-kit seal, payroll assets...).
 *  4. View-as is capped at the impersonator's own access and rank.
 *  5. No AI prompt, and no team-written proposal/project text, carries a stored price or a staff
 *     legal name (PROP-04, BUILD-CONTRACT §9).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee, makeTeam } from "../helpers/fixtures";
import { LEGAL_NAME_CANARY_FULL, makeCanaryEmployee } from "../helpers/legal-name-canary";
import { setupProposalsFixture, type ProposalsFixture } from "../helpers/proposals-fixture";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let org: typeof import("@/modules/org/service");
let identity: typeof import("@/modules/identity/service");
let gate: typeof import("@/platform/auth/gate");
let orgSchema: typeof import("@/modules/org/schema");
let payroll: typeof import("@/modules/payroll/service");

const ids = {} as Record<"morgan" | "ravi" | "nora" | "aisha" | "tobias" | "leah" | "mateo" | "ivy" | "lucas" | "emp1", string>;
let morgan: Actor;
let nora: Actor;

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string };
    return `${err.name} ${err.code ?? ""} ${err.message}`;
  }
}

/** A pre-fix alternate sign-in row added by `addedBy` (what an Admin could create before). */
async function legacyAlternate(employeeId: string, email: string, addedBy: string) {
  const [row] = await db.insert(orgSchema.allowedEmails).values({ employeeId, email: gate.normalizeEmail(email), addedBy, note: "added before the re-review fix" }).returning();
  return row;
}

async function liveAlternates(employeeId: string) {
  return db
    .select()
    .from(orgSchema.allowedEmails)
    .where(and(eq(orgSchema.allowedEmails.employeeId, employeeId), isNull(orgSchema.allowedEmails.revokedAt)));
}

beforeAll(async () => {
  t = await createTestDb();
  db = (await import("@/platform/db/client")).db;
  org = await import("@/modules/org/service");
  identity = await import("@/modules/identity/service");
  gate = await import("@/platform/auth/gate");
  orgSchema = await import("@/modules/org/schema");
  payroll = await import("@/modules/payroll/service");
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  ids.morgan = (await makeEmployee({ role: "super_admin", name: "Morgan Hale" })).id;
  ids.ravi = (await makeEmployee({ role: "super_admin", name: "Ravi M" })).id;
  ids.nora = (await makeEmployee({ role: "admin", name: "Nora Castillo" })).id;
  ids.aisha = (await makeEmployee({ role: "admin", name: "Aisha Qureshi" })).id;
  ids.tobias = (await makeEmployee({ role: "manager", name: "Tobias Brandt" })).id;
  ids.leah = (await makeEmployee({ role: "team_lead", name: "Leah Fischer" })).id;
  ids.mateo = (await makeEmployee({ role: "team_lead", name: "Mateo Alvarez" })).id;
  ids.emp1 = (await makeEmployee({ role: "employee", name: "Sam T" })).id;
  ids.ivy = (await makeEmployee({ role: "employee", name: "Ivy A" })).id;
  ids.lucas = (await makeEmployee({ role: "employee", name: "Lucas Moreau" })).id;
  await makeTeam("Mateo pod", [{ employeeId: ids.mateo, lead: true }, { employeeId: ids.emp1 }]);
  const owner = await import("@/platform/authz/owner");
  await owner.recordOwnerIfUnset(db, ids.morgan);
  [morgan, nora] = await Promise.all([actorFor(ids.morgan), actorFor(ids.nora)]);
}, 180_000);

afterAll(async () => {
  await t?.drop();
});

// ------------------------------------------------------------------ 1. sign-in identity

describe("1. a second sign-in identity is Super-Admin-only", () => {
  it("an Admin cannot grant payroll permissions (she holds none since FINX-01), nor allowlist her own Gmail on a Team Lead or Employee", async () => {
    for (const permission of ["payroll.prepare", "payroll.approve"] as const) {
      expect(nora.permissions.get(permission)).toBeUndefined();
      expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.leah, permission, reason: "probe" }))).toMatch(/FORBIDDEN/);
    }
    for (const permission of ["payroll.disburse", "payroll.publish"] as const) {
      expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.leah, permission, reason: "probe" }))).toMatch(/FORBIDDEN/);
    }
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.leah, email: "nora.second.rr@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
    expect(await failure(org.allowlistEmail(nora, { employeeId: ids.ivy, email: "nora.ivy.rr@gmail.com" }))).toMatch(/FORBIDDEN.*Super Admin/);
    const d = await gate.evaluateGoogleSignIn({ sub: "g-nora-2", email: "nora.second.rr@gmail.com", emailVerified: true, hd: null }, "example.com", identity.gateLookups);
    expect(d).toEqual({ ok: false, reason: "not_allowlisted" });
  });

  it("an Admin cannot restore a denied payroll permission either", async () => {
    const deny = await org.denyEmployeePermission(morgan, { employeeId: ids.tobias, permission: "payroll.disburse", reason: "Disbursement moved to Ravi" });
    // Morgan (a Super Admin) set it, and payroll is Super-Admin-only on its own as well.
    expect(await failure(org.removeOverride(nora, deny.id))).toMatch(/FORBIDDEN/);
    await org.removeOverride(morgan, deny.id);
  });

  it("maker-checker: whoever controls a maker's alternate sign-in cannot approve the run (grant, allowlist, prepare, approve)", async () => {
    const { seedLineCatalogue } = await import("@/modules/payroll/seed");
    await seedLineCatalogue(db);
    const { payLineTypes } = await import("@/modules/payroll/schema");
    const [basic] = await db.select().from(payLineTypes).where(eq(payLineTypes.code, "basic"));
    await payroll.createCompensationRecord(morgan, { employeeId: ids.ivy, effectiveFrom: "2026-01-01", reason: "initial", lines: [{ lineTypeId: basic.id, amount: "1000.00" }] });
    // FINX-01: payroll is Super Admin only, so a grant to the Team Lead is refused outright...
    expect(await failure(org.grantEmployeePermission(morgan, { employeeId: ids.leah, permission: "payroll.prepare", reason: "Covers payroll prep in June" }))).toMatch(/Super Admins only/);
    // ...and the scenario is replayed between Super Admins: the maker (Leah, promoted for this test) and a
    // second Super Admin (Nora, promoted) whose Gmail was attached to the maker before the fix.
    const { employees } = await import("@/modules/org/schema");
    await db.update(employees).set({ role: "super_admin" }).where(eq(employees.id, ids.leah));
    await db.update(employees).set({ role: "super_admin" }).where(eq(employees.id, ids.nora));
    try {
    await legacyAlternate(ids.leah, "nora.second.rr@gmail.com", ids.nora);
    const leah = await actorFor(ids.leah);
    const nora = await actorFor(ids.nora);
    const { id: runId } = await payroll.createRun(leah, { period: "2027-06" });
    await payroll.submitRun(leah, runId);
    const internal = await import("@/modules/payroll/internal");
    const run = await payroll.getRunSummary(morgan, runId);
    expect(run).toBeTruthy();
    const contributors = await internal.runContributors(db, { id: runId, preparedBy: ids.leah });
    expect(contributors.has(ids.nora)).toBe(true);
    expect(await failure(payroll.decideRun(nora, { runId, decision: "approved" }))).toMatch(/FORBIDDEN.*different person/);
    // A genuinely independent checker still can.
    await payroll.decideRun(morgan, { runId, decision: "approved", comment: "Checked" });
    } finally {
      await db.update(employees).set({ role: "team_lead" }).where(eq(employees.id, ids.leah));
      await db.update(employees).set({ role: "admin" }).where(eq(employees.id, ids.nora));
    }
  });

  it("later promotion: a non-Super-Admin's alternate is revoked when the person is promoted, and can no longer sign in", async () => {
    const alt = await legacyAlternate(ids.ivy, "nora.ivy.rr@gmail.com", ids.nora);
    const claims = { sub: "g-nora-ivy", email: "nora.ivy.rr@gmail.com", emailVerified: true, hd: null };
    const before = await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups);
    expect(before).toMatchObject({ ok: true, kind: "alternate", allowedEmailId: alt.id });
    // A Super-Admin-added alternate on the same person survives the promotion.
    const trusted = await org.allowlistEmail(morgan, { employeeId: ids.ivy, email: "ivy.home.rr@gmail.com" });
    await org.changeEmployeeRole(morgan, { employeeId: ids.ivy, role: "manager", reason: "Delivery manager" });
    const live = await liveAlternates(ids.ivy);
    expect(live.map((r) => r.id)).toEqual([trusted.id]);
    const after = await gate.evaluateGoogleSignIn(claims, "example.com", identity.gateLookups);
    // Never bound to a Google account, so it now reads as not allowlisted at all.
    expect(after).toEqual({ ok: false, reason: "not_allowlisted" });
    const { notifications } = await import("@/platform/notifications/schema");
    const notes = await db.select().from(notifications).where(eq(notifications.recipientId, ids.ivy));
    expect(notes.some((n) => /Alternate sign-in removed/.test(n.title))).toBe(true);
    const { auditLog } = await import("@/platform/audit/schema");
    const [entry] = await db.select().from(auditLog).where(and(eq(auditLog.action, "auth.allowlist.auto_revoke"), eq(auditLog.entityId, ids.ivy)));
    expect(entry.meta).toMatchObject({ reason: "role.change" });
  });

  it("a grant that widens access revokes it too; one that narrows access does not", async () => {
    await legacyAlternate(ids.lucas, "lucas.legacy.rr@gmail.com", ids.nora);
    await org.denyEmployeePermission(morgan, { employeeId: ids.lucas, permission: "tasks.self", reason: "narrowing" });
    expect(await liveAlternates(ids.lucas)).toHaveLength(1);
    await org.grantEmployeePermission(morgan, { employeeId: ids.lucas, permission: "pricing.view", reason: "Pricing cover" });
    expect(await liveAlternates(ids.lucas)).toHaveLength(0);
  });

  it("accessWidened is exact about scope", async () => {
    const { accessWidened } = await import("@/platform/authz/escalation");
    const m = (e: [string, "self" | "team" | "org"][]) => new Map(e) as never;
    expect(accessWidened(m([["leave.approve", "team"]]), m([["leave.approve", "team"]]))).toBe(false);
    expect(accessWidened(m([["leave.approve", "team"]]), m([["leave.approve", "org"]]))).toBe(true);
    expect(accessWidened(m([["leave.approve", "org"]]), m([]))).toBe(false);
    expect(accessWidened(m([]), m([["pricing.view", "org"]]))).toBe(true);
  });
});

// ------------------------------------------------------------------ 2. people.manage scope

describe("2. people.manage counts only company-wide", () => {
  it("a team-scoped people.manage grant is refused", async () => {
    expect(await failure(org.grantEmployeePermission(nora, { employeeId: ids.mateo, permission: "people.manage", scope: "team", reason: "probe" }))).toMatch(/DOMAIN.*whole company/);
    expect(await failure(org.grantEmployeePermission(morgan, { employeeId: ids.mateo, permission: "people.manage", scope: "self", reason: "probe" }))).toMatch(/DOMAIN.*whole company/);
  });

  it("a legacy team-scoped grant authorizes nothing outside (or inside) the team", async () => {
    const { permissionOverrides } = await import("@/platform/authz/schema");
    await db.insert(permissionOverrides).values({ employeeId: ids.mateo, permission: "people.manage", effect: "grant", scope: "team", reason: "legacy", grantedBy: ids.nora });
    await db.insert(permissionOverrides).values({ employeeId: ids.mateo, permission: "payroll.disburse", effect: "grant", scope: "team", reason: "legacy", grantedBy: ids.morgan });
    const mateo = await actorFor(ids.mateo);
    expect(mateo.permissions.has("people.manage")).toBe(false);
    expect(mateo.teamScopeEmployeeIds.has(ids.ivy)).toBe(false);
    const { getPayoutSummary, requestPayoutReveal, updatePayout } = await import("@/modules/org/services/payout");
    for (const target of [ids.ivy, ids.morgan, ids.emp1]) {
      expect(await failure(org.getEmployeeRecord(mateo, target))).toMatch(/FORBIDDEN/);
      expect(await failure(getPayoutSummary(mateo, target))).toMatch(/FORBIDDEN/);
      expect(await failure(requestPayoutReveal(mateo, target, { reason: "probe", publicKey: "x" }))).toMatch(/FORBIDDEN/);
      expect(await failure(updatePayout(mateo, target, { paymentMode: "bank_transfer", bankName: "Evil Bank", bankAccountTitle: "Mateo", bankAccountNumber: "PK00EVIL0000000000000000" } as never))).toMatch(/FORBIDDEN/);
      expect(await failure(org.allowlistEmail(mateo, { employeeId: target, email: `attacker.${target.slice(0, 6)}@gmail.com` }))).toMatch(/FORBIDDEN/);
      expect(await failure(org.deactivatePerson(mateo, target, "probe the guard"))).toMatch(/FORBIDDEN/);
    }
    const { canSeeLegalName } = await import("@/modules/org/legal-name");
    expect(canSeeLegalName(mateo, ids.ivy)).toBe(false);
  });
});

// ------------------------------------------------------------------ 3, 5: specs, exports, share, AI

describe("3 + 5. project content (specs images, proposals, AI)", () => {
  let f: ProposalsFixture;
  let proposalId: string;
  let tierId: string;
  const PRICE_MINOR = 864_213_579; // $8,642,135.79
  const PRICE_TEXT = "$8,642,135.79";

  beforeAll(async () => {
    f = await setupProposalsFixture();
    await makeCanaryEmployee();
    const svc = await import("@/modules/proposals/service");
    const pricing = await import("@/modules/pricing/service");
    ({ id: proposalId } = await svc.createProposal(f.manager, { projectId: f.projectId, specDocumentId: f.specDocumentId, tierCount: 3 }));
    const p = await svc.getProposal(f.manager, proposalId);
    tierId = p.tiers[0].id;
    await pricing.saveTierPricing(f.manager, {
      proposalId,
      tierId,
      currency: "USD",
      note: "",
      revision: 0,
      lines: [{ kind: "fee", label: "Build", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: PRICE_MINOR }],
      milestones: [{ label: "Deposit", trigger: "On signature", percentBp: 10000 }],
    });
  }, 180_000);

  it("3. a draft may not reference a stored file that is not one of the project's spec images", async () => {
    const specs = await import("@/modules/specs/service");
    const { specDrafts } = await import("@/modules/specs/schema");
    const { files } = await import("@/platform/storage/schema");
    const { id: docId } = await specs.createDocument(f.author, { projectId: f.projectId, projectName: "TableTop v2 Restaurant System", title: "Image test", kind: "srs", docCode: "IMG", template: "blank" });
    const [seal] = await db
      .insert(files)
      .values({ ownerKind: "brandkit.seal", ownerId: "company", driver: "local", filename: "sample-seal.png", contentType: "image/png", sizeBytes: 34008, storageKey: "2026/sealprobe", sha256: "0".repeat(64) } as never)
      .returning();
    const own = await specs.uploadImage(f.author, docId, { filename: "flow.png", body: PNG_1X1 });
    const draft = async () => (await db.select().from(specDrafts).where(eq(specDrafts.documentId, docId)))[0];
    const img = (id: string, fileId: string) => ({ id, type: "image", fileId, alt: "Flow", caption: "" });
    let d = await draft();
    expect(await failure(specs.saveDraft(f.author, docId, { rev: d.rev, blocks: [...d.body.blocks, img("img_seal_probe", seal.id)] }))).toMatch(/DOMAIN.*specification images/);
    d = await draft();
    const saved = await specs.saveDraft(f.author, docId, { rev: d.rev, blocks: [...d.body.blocks, img("img_own_ok01", own.fileId)] });
    expect(saved.blocks.some((b) => b.type === "image" && b.fileId === own.fileId)).toBe(true);

    // Defence in depth: a frozen snapshot carrying the seal id is never served by the share route.
    const { sharedFile } = await import("@/modules/share/public");
    const link = (fileId: string) => ({ projectId: f.projectId, documentId: docId, snapshot: { blocks: [img("img_x_000001", fileId)] } }) as never;
    expect(await sharedFile(link(seal.id), { kind: "image", fileId: seal.id })).toBeNull();
    expect(await sharedFile(link(own.fileId), { kind: "image", fileId: own.fileId })).not.toBeNull();
    // ...and not under another project's link either.
    const other = { projectId: "01a20c67-0000-7000-8000-000000000000", documentId: docId, snapshot: { blocks: [img("img_x_000001", own.fileId)] } } as never;
    expect(await sharedFile(other, { kind: "image", fileId: own.fileId })).toBeNull();
  });

  it("5. a stored price typed into proposal text is refused at save", async () => {
    const svc = await import("@/modules/proposals/service");
    const p = await svc.getProposal(f.manager, proposalId);
    const tier = p.tiers[0];
    const input = { name: tier.name, tagline: tier.tagline, summary: tier.summary, phases: tier.phases, deliverables: tier.deliverables, overheadTenths: tier.overheadTenths ?? 0, overheadNote: tier.overheadNote ?? "" };
    expect(await failure(svc.updateTier(f.manager, tierId, { ...input, tagline: `Agreed at ${PRICE_TEXT} all-in` }))).toMatch(/DOMAIN.*Prices stay/);
    expect(await failure(svc.updateTier(f.manager, tierId, { ...input, summary: "All in for 8,642,135.79 dollars" }))).toMatch(/DOMAIN.*Prices stay/);
    expect(await failure(svc.updateProposalMeta(f.manager, proposalId, { title: `Core release ${PRICE_TEXT}`, validUntil: null, recommendedTierId: null }))).toMatch(/DOMAIN.*Prices stay/);
    expect(await failure(svc.updateTier(f.manager, tierId, { ...input, tagline: `Led by ${LEGAL_NAME_CANARY_FULL}` }))).toMatch(/DOMAIN.*work name/);
    // Clean text still saves.
    await svc.updateTier(f.manager, tierId, { ...input, tagline: "Core release, all-in" });
  });

  it("5. the proposal draft refuses to send a stored price that reached the tier text by another route", async () => {
    const { proposalTiers } = await import("@/modules/proposals/schema");
    await db.update(proposalTiers).set({ tagline: `Agreed at ${PRICE_TEXT} all-in` }).where(eq(proposalTiers.id, tierId));
    const { proposalDraftKind } = await import("@/modules/proposals/jobs");
    const { callAi } = await import("@/modules/ai/client");
    const before = f.prompts.length;
    const ctx = {
      run: { input: { proposalId }, projectId: f.projectId },
      note: async () => undefined,
      delta: () => undefined,
      ai: (taskKey: never, req: never) => callAi({ taskKey, projectId: f.projectId }, req),
    } as never;
    expect(await failure(proposalDraftKind.execute("draft", ctx))).toMatch(/UserFacingError.*stored proposal price/);
    expect(f.prompts.length).toBe(before);
    await db.update(proposalTiers).set({ tagline: "Core release, all-in" }).where(eq(proposalTiers.id, tierId));
  });

  it("5. callAi refuses any prompt carrying a legal name or a stored price, before the provider sees it", async () => {
    const { callAi } = await import("@/modules/ai/client");
    const before = f.prompts.length;
    const ask = (projectId: string | null, text: string) =>
      callAi({ taskKey: "chat", projectId }, { system: [{ text: "You are the portal engine." }], messages: [{ role: "user", content: [{ type: "text", text }] }], fake: () => "ok" });
    expect(await failure(ask(f.projectId, `What did we agree? ${PRICE_TEXT}`))).toMatch(/stored proposal price/);
    expect(await failure(ask(f.projectId, `Delivery lead: ${LEGAL_NAME_CANARY_FULL} (works as Casey W).`))).toMatch(/legal name/);
    expect(await failure(ask(null, `Ask ${LEGAL_NAME_CANARY_FULL}`))).toMatch(/legal name/);
    expect(f.prompts.length).toBe(before);
    const ok = await ask(f.projectId, "Summarise the open questions. Casey W leads delivery.");
    expect(ok.text).toBe("ok");
    expect(f.prompts.length).toBe(before + 1);
  });

  it("5. project summary, team notes and chat messages refuse legal names and stored prices at save", async () => {
    const clients = await import("@/modules/clients/service");
    const gen = await import("@/modules/generation/service");
    const chat = await import("@/modules/engine/chat");
    expect(await failure(clients.updateProject(f.manager, f.projectId, { summary: `Delivery lead on our side: ${LEGAL_NAME_CANARY_FULL} (works as Casey W).` }))).toMatch(/DOMAIN.*work name/);
    expect(await failure(clients.updateProject(f.manager, f.projectId, { summary: `Budget agreed at ${PRICE_TEXT}` }))).toMatch(/DOMAIN.*Prices stay/);
    expect(await failure(gen.saveTeamNotes(f.manager, f.projectId, `Ask ${LEGAL_NAME_CANARY_FULL} about the POS export`))).toMatch(/DOMAIN.*work name/);
    expect(await failure(chat.sendChatMessage(f.manager, f.projectId, `Is ${LEGAL_NAME_CANARY_FULL} on this?`))).toMatch(/DOMAIN.*work name/);
    expect(await failure(chat.sendChatMessage(f.manager, f.projectId, `Can we do it for ${PRICE_TEXT}?`))).toMatch(/DOMAIN.*Prices stay/);
    await clients.updateProject(f.manager, f.projectId, { summary: "Casey W leads delivery on our side." });
  });
});

// ------------------------------------------------------------------ 4. view-as

describe("4. view-as is capped at the impersonator's access and rank", () => {
  it("an Admin with impersonate views a Manager without pricing, and cannot view a peer Admin", async () => {
    await org.grantEmployeePermission(morgan, { employeeId: ids.nora, permission: "impersonate", reason: "Support cover" });
    const { newId } = await import("@/platform/ids");
    const { sessions } = await import("@/modules/identity/schema");
    const [s] = await db.select({ userId: orgSchema.employees.userId }).from(orgSchema.employees).where(eq(orgSchema.employees.id, ids.nora));
    const sessionId = newId();
    await db.insert(sessions).values({ id: sessionId, token: `tok-${sessionId}`, userId: s.userId!, expiresAt: new Date(Date.now() + 86_400_000) });
    const noraS = await actorFor(ids.nora, sessionId);
    expect(noraS.permissions.has("impersonate")).toBe(true);
    expect(await failure(org.beginViewAs(noraS, ids.aisha, "probe"))).toMatch(/FORBIDDEN.*ranked below/);
    expect(await failure(org.beginViewAs(noraS, ids.morgan, "probe"))).toMatch(/FORBIDDEN/);
    await org.beginViewAs(noraS, ids.tobias, "Checking the manager view");

    const { capViewAsActor } = await import("@/platform/authz/view-as");
    const manager = await actorFor(ids.tobias);
    expect(manager.permissions.has("pricing.view")).toBe(true);
    const view = capViewAsActor(noraS, { ...manager, readOnly: true, impersonator: { employeeId: ids.nora, name: "Nora Castillo" } });
    expect(view.employeeId).toBe(ids.tobias);
    expect(view.permissions.has("pricing.view")).toBe(false);
    expect(view.permissions.has("payroll.disburse")).toBe(false);
    expect(view.permissions.has("payroll.publish")).toBe(false);
    for (const [p, scope] of view.permissions) {
      const held = noraS.permissions.get(p);
      if (p !== "salary.self") expect(held, p).toBeTruthy();
      expect(scope).toBeTruthy();
    }
  });

  it("a Team Lead with impersonate viewing an Employee sees neither their pay nor their legal name", async () => {
    const { capViewAsActor } = await import("@/platform/authz/view-as");
    const { canSeeLegalName } = await import("@/modules/org/legal-name");
    const lead = await actorFor(ids.mateo);
    const target = await actorFor(ids.emp1);
    const view = capViewAsActor({ ...lead, permissions: new Map([...lead.permissions, ["impersonate", "org"]]) }, { ...target, readOnly: true });
    expect(view.permissions.has("salary.self")).toBe(false);
    expect(canSeeLegalName(view, ids.emp1)).toBe(false);
    // Without view-as the person still sees their own legal name.
    expect(canSeeLegalName(target, ids.emp1)).toBe(true);
  });
});

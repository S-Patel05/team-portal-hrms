/**
 * SPECS integration tests on a throwaway Postgres database (port 5433): key allocation,
 * optimistic concurrency, baselines + immutability triggers, drift control through change
 * requests and the approvals kernel, reviews, comments, authorization and pricing redaction.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { actorFor, makeEmployee } from "../helpers/fixtures";
import { expectNoPricingLeak, PRICE_CANARY_TEXT } from "../helpers/pricing-canary";
import type { Block } from "@/modules/specs/model/blocks";
import type { Actor } from "@/platform/authz/actor";

let t: TestDb;
let svc: typeof import("@/modules/specs/service");
let content: typeof import("@/modules/specs/seed-content");
let schema: typeof import("@/modules/specs/schema");
let dbmod: typeof import("@/platform/db/client");
let approvals: typeof import("@/platform/approvals");

let manager: Actor;
let author: Actor;
let reviewer: Actor;
let outsider: Actor;
const PROJECT = "01938f2a-4c1e-7000-8000-00000000abcd";

async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { cause?: Error; code?: string };
    return `${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

async function draftRev(documentId: string) {
  const [d] = await dbmod.db.select().from(schema.specDrafts).where(eq(schema.specDrafts.documentId, documentId));
  return d;
}

function visible(blocks: Block[]) {
  return blocks.filter((b) => b.type !== "pricing_ref");
}

beforeAll(async () => {
  t = await createTestDb();
  svc = await import("@/modules/specs/service");
  content = await import("@/modules/specs/seed-content");
  schema = await import("@/modules/specs/schema");
  dbmod = await import("@/platform/db/client");
  approvals = await import("@/platform/approvals");
  manager = await actorFor((await makeEmployee({ role: "manager", name: "Maya Manager" })).id);
  author = await actorFor((await makeEmployee({ role: "employee", name: "Ali Author" })).id);
  reviewer = await actorFor((await makeEmployee({ role: "team_lead", name: "Rania Reviewer" })).id);
  outsider = await actorFor((await makeEmployee({ role: "employee", name: "Lucas Outsider" })).id);
  // spec_documents.project_id references ENGINE's projects table.
  const clientsSchema = await import("@/modules/clients/schema");
  const [client] = await dbmod.db.insert(clientsSchema.clients).values({ name: "Saffron House Restaurants", status: "active" }).returning();
  await dbmod.db
    .insert(clientsSchema.projects)
    .values({ id: PROJECT, clientId: client.id, name: "TableTop v2 Restaurant System", code: "SH-TABL", type: "new_build", ownerId: manager.employeeId });
});
afterAll(async () => {
  await t?.drop();
});

describe("specs lifecycle", () => {
  let docId: string;
  let firstKeys: Map<string, string>;

  it("creates a document and allocates permanent keys server-side", async () => {
    ({ id: docId } = await svc.createDocument(author, { projectId: PROJECT, projectName: "TableTop v2 Restaurant System", title: "Spec", kind: "srs", docCode: "TABL", template: "blank" }));
    const spec = content.restaurantSpecV1();
    const d = await draftRev(docId);
    // the client tries to mint its own key: it must be discarded
    const forged = spec.blocks.map((b) => (b.type === "requirement" ? { ...b, reqKey: "REQ-TABL-999" } : b));
    const res = await svc.saveDraft(author, docId, { rev: d.rev, blocks: visible(forged) });
    const keys = res.blocks.filter((b) => "reqKey" in b).map((b) => (b as { reqKey: string }).reqKey);
    expect(keys).not.toContain("REQ-TABL-999");
    expect(keys).toContain("REQ-TABL-001");
    expect(keys).toContain("US-TABL-001");
    expect(keys).toContain("NFR-TABL-001");
    expect(new Set(keys).size).toBe(keys.length);
    firstKeys = new Map(res.blocks.filter((b) => "reqKey" in b).map((b) => [b.id, (b as { reqKey: string }).reqKey]));
  });

  it("never reuses a key after its block is deleted, and keeps keys stable on later saves", async () => {
    const d = await draftRev(docId);
    const victim = d.body.blocks.find((b) => b.type === "requirement")!;
    const without = d.body.blocks.filter((b) => b.id !== victim.id);
    const extra = content.req("Brand new", "A new requirement.", { provenance: content.inferred("test") });
    const res = await svc.saveDraft(author, docId, { rev: d.rev, blocks: [...visible(without), extra] });
    const newKey = (res.blocks.find((b) => b.id === extra.id) as { reqKey: string }).reqKey;
    expect(newKey).not.toBe(firstKeys.get(victim.id));
    for (const b of res.blocks) if (firstKeys.has(b.id)) expect((b as { reqKey: string }).reqKey).toBe(firstKeys.get(b.id));
    // registry rows are append-only
    expect(await failure(dbmod.db.delete(schema.specReqKeys).where(eq(schema.specReqKeys.documentId, docId)))).toMatch(/append-only/);
  });

  it("rejects a stale rev (optimistic concurrency)", async () => {
    const d = await draftRev(docId);
    expect(await failure(svc.saveDraft(author, docId, { rev: d.rev - 1, blocks: visible(d.body.blocks) }))).toMatch(/CONFLICT/);
  });

  it("does not let actors without pricing.view add or remove pricing references, and keeps them on save", async () => {
    const d = await draftRev(docId);
    const priced = [...d.body.blocks, { id: "pricing-block-0001", parentId: null, visibility: "all", type: "pricing_ref", optionId: PRICE_CANARY_TEXT, label: "Price" }];
    expect(await failure(svc.saveDraft(author, docId, { rev: d.rev, blocks: priced }))).toMatch(/FORBIDDEN/);
    const res = await svc.saveDraft(manager, docId, { rev: d.rev, blocks: priced });
    expect(res.blocks.some((b) => b.type === "pricing_ref")).toBe(true);
    // the author edits without seeing it; it survives
    const d2 = await draftRev(docId);
    const authorView = await svc.loadSpec(author, docId);
    expectNoPricingLeak(authorView, "author loadSpec");
    await svc.saveDraft(author, docId, { rev: d2.rev, blocks: authorView.blocks });
    const d3 = await draftRev(docId);
    expect(d3.body.blocks.filter((b) => b.type === "pricing_ref")).toHaveLength(1);
    const managerView = await svc.loadSpec(manager, docId);
    expect(JSON.stringify(managerView)).toContain(PRICE_CANARY_TEXT);
  });

  it("hides the document from employees who are not involved", async () => {
    expect(await failure(svc.loadSpec(outsider, docId))).toMatch(/NOT_FOUND/);
    expect((await svc.listDocuments(outsider)).map((d) => d.id)).not.toContain(docId);
  });

  it("refuses to baseline until the completeness gates pass, and only for Managers", async () => {
    await svc.saveVersion(author, docId, { note: "first" });
    expect(await failure(svc.baselineDocument(author, docId, { ref: "draft" }))).toMatch(/FORBIDDEN/);
    const msg = await failure(svc.baselineDocument(manager, docId, { ref: "draft" }));
    expect(msg).toMatch(/Completeness gates failed/);
    expect(msg).toMatch(/No blocking open questions/);
    expect(msg).toMatch(/Assumptions acknowledged/);
  });

  it("baselines once gates pass; the baseline is immutable in the database", async () => {
    const spec = await svc.loadSpec(author, docId);
    const q = spec.blocks.find((b) => b.type === "open_question" && b.blocking)!;
    await svc.updateOpenQuestion(author, docId, q.id, { status: "answered", answer: "5% service charge, opt-in" });
    for (const a of (await svc.loadSpec(author, docId)).blocks.filter((b) => b.type === "assumption" && !b.acknowledged)) {
      await svc.setAssumptionAcknowledged(author, docId, a.id, true);
    }
    const check = await svc.checkBaseline(manager, docId, "draft");
    expect(check.gates.passed).toBe(true);
    const { label } = await svc.baselineDocument(manager, docId, { ref: "draft" });
    expect(label).toBe("Baseline 1");
    const [v] = await dbmod.db.select().from(schema.specVersions).where(eq(schema.specVersions.state, "baselined"));
    expect(await failure(dbmod.db.update(schema.specVersions).set({ note: "tampered" }).where(eq(schema.specVersions.id, v.id)))).toMatch(/immutable/);
    expect(await failure(dbmod.db.execute(sql`update spec_versions set body = '{"blocks":[]}'::jsonb where id = ${v.id}`))).toMatch(/immutable/);
    expect(await failure(dbmod.db.delete(schema.specVersions).where(eq(schema.specVersions.id, v.id)))).toMatch(/permanent/);
    expect(await failure(dbmod.db.delete(schema.specBaselines))).toMatch(/append-only/);
  });

  it("locks the draft after baseline until a change request is in progress", async () => {
    const d = await draftRev(docId);
    expect(await failure(svc.saveDraft(author, docId, { rev: d.rev, blocks: visible(d.body.blocks) }))).toMatch(/baselined/);
  });

  let crId: string;
  it("runs a change request: raise → start → edit → submit → approve creates Baseline 2", async () => {
    const cr = await svc.raiseChangeRequest(author, docId, {
      title: "Add Foodpanda import",
      whatChanged: "Foodpanda orders arrive in the POS.",
      why: "Staff retype orders.",
      requestedBySource: "client",
      requestedByName: "Owner",
      scopeImpact: "moderate",
      timelineImpactDays: 6,
      hasPriceImpact: true, // ignored: the author has no pricing.view
    });
    crId = cr.id;
    expect(cr.key).toBe("CR-001");
    const [row] = await dbmod.db.select().from(schema.specChangeRequests).where(eq(schema.specChangeRequests.id, crId));
    expect(row.priceImpactRef).toBeNull();
    expect(await failure(svc.submitChangeRequest(author, docId, crId))).toMatch(/in_progress|proposed/);
    await svc.startChangeRequest(author, docId, crId);
    const d = await draftRev(docId);
    const fp = content.req("Foodpanda orders arrive in the POS", "Orders appear within 60 seconds.", { provenance: content.client("Half our orders are Foodpanda", "Call"), classification: "connect" });
    await svc.saveDraft(author, docId, { rev: d.rev, blocks: [...visible(d.body.blocks), fp] });
    await svc.submitChangeRequest(author, docId, crId);
    // submitter cannot approve their own CR; an employee cannot approve at all
    const [submitted] = await dbmod.db.select().from(schema.specChangeRequests).where(eq(schema.specChangeRequests.id, crId));
    expect(submitted.status).toBe("submitted");
    expect(submitted.requirementChanges?.some((c) => c.change === "added")).toBe(true);
    expect(await failure(svc.decideChangeRequest(outsider, docId, crId, { decision: "approved" }))).toMatch(/FORBIDDEN/);
    await svc.decideChangeRequest(manager, docId, crId, { decision: "approved", comment: "OK with client" });
    const versions = await svc.listVersions(manager, docId);
    expect(versions.filter((v) => v.state === "baselined").map((v) => v.baselineNo)).toEqual([2]);
    expect(versions.filter((v) => v.state === "superseded").map((v) => v.baselineNo)).toEqual([1]);
    const drift = await svc.listDrift(manager, docId);
    expect(drift.map((e) => e.kind)).toEqual(expect.arrayContaining(["cr_raised", "cr_started", "cr_submitted", "cr_approved", "baseline_created"]));
    // locked again
    const d2 = await draftRev(docId);
    expect(d2.changeRequestId).toBeNull();
  });

  it("shows CR price impact only to pricing holders", async () => {
    await svc.raiseChangeRequest(manager, docId, {
      title: "Priced change",
      whatChanged: "Adds a module.",
      why: "Client asked.",
      requestedBySource: "client",
      requestedByName: "Owner",
      scopeImpact: "major",
      timelineImpactDays: 10,
      hasPriceImpact: true,
    });
    const asManager = await svc.listChangeRequests(manager, docId);
    const asAuthor = await svc.listChangeRequests(author, docId);
    expect(asManager.find((c) => c.title === "Priced change")?.priceImpactRef).toMatch(/^pricing:cr:/);
    expect(asAuthor.find((c) => c.title === "Priced change")).not.toHaveProperty("priceImpactRef");
  });

  it("reviews: assignment via the approvals kernel, marks required before the verdict", async () => {
    const versions = await svc.listVersions(manager, docId);
    const baselined = versions.find((v) => v.state === "baselined")!;
    expect(await failure(svc.assignReview(author, docId, { ref: baselined.id, reviewerIds: [reviewer.employeeId], dueAt: new Date(Date.now() + 3 * 86400000) }))).toMatch(/FORBIDDEN/);
    const { ids } = await svc.assignReview(manager, docId, { ref: baselined.id, reviewerIds: [reviewer.employeeId], dueAt: new Date(Date.now() + 3 * 86400000) });
    const inbox = await approvals.listApprovalInbox(reviewer);
    expect(inbox.some((r) => r.type === "specs.review")).toBe(true);
    const review = await svc.getReview(reviewer, ids[0]);
    expect(await failure(svc.submitReview(reviewer, ids[0], { verdict: "approved", summary: "" }))).toMatch(/Mark every section/);
    expect(await failure(svc.saveReviewMark(reviewer, ids[0], { sectionBlockId: review.sections[0].id, status: "issue" }))).toMatch(/Say what the issue is/);
    for (const [i, s] of review.sections.entries()) {
      await svc.saveReviewMark(reviewer, ids[0], i === 0 ? { sectionBlockId: s.id, status: "issue", feasible: false, note: "Too tight for M2" } : { sectionBlockId: s.id, status: "ok" });
    }
    await svc.submitReview(reviewer, ids[0], { verdict: "changes_requested", summary: "Timeline is tight." });
    const [a] = (await svc.listDocumentReviews(manager, docId)).filter((r) => r.id === ids[0]);
    expect(a).toMatchObject({ status: "submitted", verdict: "changes_requested", issueCount: 1 });
    // the reviewer can now see the document (assignment grants read access)
    expect((await svc.listDocuments(reviewer)).map((d) => d.id)).toContain(docId);
  });

  it("comments are threaded, resolvable, and stay anchored across versions", async () => {
    const spec = await svc.loadSpec(author, docId);
    const target = spec.blocks.find((b) => b.type === "nfr")!;
    const root = await svc.addComment(reviewer, docId, { blockId: target.id, body: "Is 7 s realistic?", viewingLabel: "Draft" });
    await svc.addComment(author, docId, { blockId: target.id, threadId: root.id, body: "Changing to 10 s.", viewingLabel: "Draft" });
    let threads = await svc.listThreads(author, docId, spec.blocks);
    const th = threads.find((x) => x.id === root.id)!;
    expect(th.replies).toHaveLength(1);
    expect(th.outdated).toBe(false);
    await svc.setThreadResolved(author, docId, root.id, true, "v4");
    // on a version where the block text differs, the thread is "outdated"; where it is missing, "orphaned"
    const changed = spec.blocks.map((b) => (b.id === target.id && b.type === "nfr" ? { ...b, threshold: "P95 ≤ 10 s" } : b));
    threads = await svc.listThreads(author, docId, changed);
    expect(threads.find((x) => x.id === root.id)).toMatchObject({ resolved: true, outdated: true });
    threads = await svc.listThreads(author, docId, spec.blocks.filter((b) => b.id !== target.id));
    expect(threads.find((x) => x.id === root.id)?.orphaned).toBe(true);
    expect(await failure(svc.deleteComment(author, docId, root.id))).toMatch(/your own|replies/);
  });

  it("past versions can start a new document with stable keys (SPEC-10)", async () => {
    const versions = await svc.listVersions(author, docId);
    const v1 = versions.find((v) => v.versionNo === 1)!;
    const { id: copyId } = await svc.duplicateDocument(author, docId, { versionId: v1.id, title: "Spec copy" });
    const copy = await svc.loadSpec(author, copyId);
    const original = await svc.loadSpec(author, docId, { versionId: v1.id });
    const keysOf = (bs: Block[]) => bs.filter((b) => "reqKey" in b).map((b) => (b as { reqKey: string }).reqKey).sort();
    expect(keysOf(copy.blocks)).toEqual(keysOf(original.blocks));
    // adding a requirement in the copy continues numbering instead of reusing
    const d = await draftRev(copyId);
    const res = await svc.saveDraft(author, copyId, { rev: d.rev, blocks: [...visible(d.body.blocks), content.req("Another", "Text.", { provenance: content.inferred("x") })] });
    const newest = res.blocks.at(-1) as { reqKey: string };
    expect(keysOf(original.blocks)).not.toContain(newest.reqKey);
  });
});

describe("requirement keys are unique per project (SPEC-02, PITFALLS G3)", () => {
  const keyed = (bs: Block[]) => bs.filter((b): b is Extract<Block, { reqKey: string | null }> => "reqKey" in b && !!b.reqKey);

  it("a regenerated or duplicated document never re-issues a key for a different block", async () => {
    // The original spec, keyed REQ-HF1-001..002.
    const { id: first } = await svc.createDocument(author, { projectId: PROJECT, projectName: "TableTop v2 Restaurant System", title: "Harbor fuel", kind: "srs", docCode: "HF1", template: "blank" });
    let d = await draftRev(first);
    const a1 = content.req("Nightly sync", "Invoices must sync to QuickBooks Online every night.", { provenance: content.inferred("x") });
    const a2 = content.req("Approval", "The dock manager approves fuel orders above 500 gallons.", { provenance: content.inferred("x") });
    const r1 = await svc.saveDraft(author, first, { rev: d.rev, blocks: [...visible(d.body.blocks), a1, a2] });
    expect(keyed(r1.blocks).map((b) => b.reqKey)).toEqual(["REQ-HF1-001", "REQ-HF1-002"]);

    // GENERATION's regenerate creates a NEW document with the same code and new blocks.
    const { id: second } = await svc.createDocument(author, { projectId: PROJECT, projectName: "TableTop v2 Restaurant System", title: "Harbor fuel (regenerated)", kind: "srs", docCode: "HF1", template: "blank" });
    d = await draftRev(second);
    const b1 = content.req("Nightly sync (rev)", "Invoices must sync to QuickBooks Online every night (rev).", { provenance: content.inferred("x") });
    const r2 = await svc.saveDraft(author, second, { rev: d.rev, blocks: [...visible(d.body.blocks), b1] });
    expect(keyed(r2.blocks).map((b) => b.reqKey)).toEqual(["REQ-HF1-003"]);

    // A duplicate keeps carried-over keys on the same blocks; new blocks in either lineage get fresh keys.
    await svc.saveVersion(author, first, { note: "v1" });
    const v1 = (await svc.listVersions(author, first)).find((v) => v.versionNo === 1)!;
    const { id: copy } = await svc.duplicateDocument(author, first, { versionId: v1.id, title: "Harbor fuel copy" });
    d = await draftRev(copy);
    const rc = await svc.saveDraft(author, copy, { rev: d.rev, blocks: [...visible(d.body.blocks), content.req("Copy only", "Only in the copy.", { provenance: content.inferred("x") })] });
    d = await draftRev(first);
    const ro = await svc.saveDraft(author, first, { rev: d.rev, blocks: [...visible(d.body.blocks), content.req("Original only", "Only in the original.", { provenance: content.inferred("x") })] });
    const copyKeys = new Map(keyed(rc.blocks).map((b) => [b.reqKey!, b.id]));
    const origKeys = new Map(keyed(ro.blocks).map((b) => [b.reqKey!, b.id]));
    expect(copyKeys.get("REQ-HF1-001")).toBe(a1.id);
    expect(copyKeys.get("REQ-HF1-004")).toBeDefined();
    expect(origKeys.get("REQ-HF1-005")).toBeDefined();

    // Across every document of the project, one key names one block.
    const rows = await dbmod.db.select().from(schema.specReqKeys);
    const byKey = new Map<string, Set<string>>();
    for (const r of rows.filter((x) => [first, second, copy].includes(x.documentId))) byKey.set(r.reqKey, (byKey.get(r.reqKey) ?? new Set()).add(r.blockId));
    for (const [key, blocks] of byKey) expect([key, blocks.size]).toEqual([key, 1]);
    // The project registry enforces it in the database, and is append-only.
    const project = await dbmod.db.select().from(schema.specProjectReqKeys).where(eq(schema.specProjectReqKeys.projectId, PROJECT));
    expect(project.filter((r) => r.reqKey.startsWith("REQ-HF1-")).map((r) => r.reqKey).sort()).toEqual(["REQ-HF1-001", "REQ-HF1-002", "REQ-HF1-003", "REQ-HF1-004", "REQ-HF1-005"]);
    expect(
      await failure(dbmod.db.insert(schema.specProjectReqKeys).values({ projectId: PROJECT, reqKey: "REQ-HF1-001", blockId: "someone-else", kind: "requirement", documentId: second })),
    ).toMatch(/unique|duplicate/i);
    expect(await failure(dbmod.db.delete(schema.specProjectReqKeys).where(eq(schema.specProjectReqKeys.projectId, PROJECT)))).toMatch(/append-only/);
  });
});

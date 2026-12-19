/**
 * Shared fixture for PROPOSALS / pricing tests: a client project with a BASELINED spec (the
 * restaurant seed content) and the cast of actors the authorization matrix needs. Call
 * after `createTestDb()`; import lazily.
 */
import { eq } from "drizzle-orm";
import type { Actor } from "@/platform/authz/actor";
import { actorFor, makeEmployee } from "./fixtures";

export interface ProposalsFixture {
  projectId: string;
  specDocumentId: string;
  manager: Actor;
  admin: Actor;
  adminGranted: Actor;
  teamLead: Actor;
  reviewer: Actor;
  outsider: Actor;
  author: Actor;
  /** Prompts sent to the (fake) AI provider, newest last. */
  prompts: string[];
}

export async function setupProposalsFixture(): Promise<ProposalsFixture> {
  const prompts: string[] = [];
  await import("@/modules/engine/jobs");
  await import("@/modules/proposals/jobs");
  const { setFakeProviderForTests } = await import("@/modules/ai/client");
  const { FakeProvider } = await import("@/modules/ai/providers/fake");
  const fake = new FakeProvider({ chunkDelayMs: 0 });
  setFakeProviderForTests({
    id: "fake",
    async generate(req) {
      prompts.push([...req.system.map((s) => s.text), ...req.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))].join("\n"));
      return fake.generate(req);
    },
  });
  const { db } = await import("@/platform/db/client");
  const { seed: aiSeed } = await import("@/modules/ai/seed");
  await aiSeed!.run({ db, employeeIdByCode: new Map(), employeeIdByEmail: new Map(), teamIdBySlug: new Map(), now: new Date(), log: () => undefined });

  const mk = async (role: "manager" | "admin" | "team_lead" | "employee", name: string) => (await makeEmployee({ role, name })).id;
  const ids = {
    manager: await mk("manager", "Tobias Manager"),
    admin: await mk("admin", "Nora Admin"),
    adminGranted: await mk("admin", "Grant Admin"),
    teamLead: await mk("team_lead", "Leah Lead"),
    reviewer: await mk("employee", "Diego Reviewer"),
    outsider: await mk("employee", "Ines Outsider"),
    author: await mk("employee", "Aisha Author"),
  };
  const { permissionOverrides } = await import("@/platform/authz/schema");
  await db.insert(permissionOverrides).values({ employeeId: ids.adminGranted, permission: "pricing.view", effect: "grant", scope: "org", reason: "Commercial lead for Q4", grantedBy: ids.manager });

  const manager = await actorFor(ids.manager);
  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(manager, { name: "Saffron House Restaurants", industry: "Restaurants" });
  const project = await clients.createProject(manager, {
    clientId: c.id,
    name: "TableTop v2 Restaurant System",
    type: "new_build",
    ownerId: ids.manager,
    memberIds: [ids.reviewer, ids.author],
  });

  // baselined spec through the real SPECS workflow
  const author = await actorFor(ids.author);
  const specs = await import("@/modules/specs/service");
  const content = await import("@/modules/specs/seed-content");
  const { specDrafts } = await import("@/modules/specs/schema");
  const { id: docId } = await specs.createDocument(author, { projectId: project.id, projectName: "TableTop v2 Restaurant System", title: "TableTop v2 SRS", kind: "srs", docCode: "TABL", template: "blank" });
  const [d] = await db.select().from(specDrafts).where(eq(specDrafts.documentId, docId));
  await specs.saveDraft(author, docId, { rev: d.rev, blocks: content.restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref") });
  const loaded = await specs.loadSpec(author, docId);
  for (const b of loaded.blocks) {
    if (b.type === "open_question" && b.blocking && b.status === "open") await specs.updateOpenQuestion(author, docId, b.id, { status: "answered", answer: "Agreed with the client." });
    if (b.type === "assumption" && !b.acknowledged) await specs.setAssumptionAcknowledged(author, docId, b.id, true);
  }
  await specs.saveVersion(author, docId, { note: "for baseline" });
  await specs.baselineDocument(manager, docId, { ref: "draft" });

  return {
    projectId: project.id,
    specDocumentId: docId,
    manager: await actorFor(ids.manager),
    admin: await actorFor(ids.admin),
    adminGranted: await actorFor(ids.adminGranted),
    teamLead: await actorFor(ids.teamLead),
    reviewer: await actorFor(ids.reviewer),
    outsider: await actorFor(ids.outsider),
    author,
    prompts,
  };
}

/** Emulate the worker: drain job rows from the outbox through the same handlers pg-boss would call. */
export async function drainEngine(max = 300) {
  const { and, asc, eq: eqq, isNull } = await import("drizzle-orm");
  const { db } = await import("@/platform/db/client");
  const { outbox } = await import("@/platform/outbox/schema");
  const { advanceRun, runStep } = await import("@/modules/engine/runner");
  for (let i = 0; i < max; i++) {
    const [row] = await db
      .select()
      .from(outbox)
      .where(and(isNull(outbox.dispatchedAt), eqq(outbox.kind, "job")))
      .orderBy(asc(outbox.createdAt))
      .limit(1);
    if (!row) return;
    await db.update(outbox).set({ dispatchedAt: new Date() }).where(eqq(outbox.id, row.id));
    const p = row.payload as Record<string, string>;
    if (row.name === "engine.advance-run") await advanceRun(p.runId);
    else if (row.name === "engine.run-step") await runStep(p.runId, p.stepKey).catch(() => undefined);
  }
  throw new Error("outbox did not drain");
}

export async function failure(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    const err = e as Error & { code?: string; cause?: Error };
    return `${err.code ?? ""} ${err.message} ${err.cause?.message ?? ""}`;
  }
}

/**
 * AUTH-05 for long-lived streams: the run events, project feed and shell realtime SSE
 * routes authorize once at connect, then must re-resolve the session and the employee on
 * a timer and close. Here the interval is shortened; production uses 30 s.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { makeEmployee } from "../helpers/fixtures";
import type { Actor } from "@/platform/authz/actor";

const state = vi.hoisted(() => ({ actor: null as Actor | null }));
vi.mock("@/platform/authz", () => ({ getActor: async () => state.actor }));

let t: TestDb;
let db: typeof import("@/platform/db/client").db;
let idSchema: typeof import("@/modules/identity/schema");
let orgSchema: typeof import("@/modules/org/schema");
let engineSchema: typeof import("@/modules/engine/schema");
let projectId: string;
let runId: string;
let member: { id: string; userId: string };
let manager: Actor;

async function sessionFor(employeeId: string, userId: string): Promise<Actor> {
  const { newId } = await import("@/platform/ids");
  const sessionId = newId();
  await db.insert(idSchema.sessions).values({ id: sessionId, token: `tok-${sessionId}`, userId, expiresAt: new Date(Date.now() + 86_400_000) });
  const { loadActorForEmployee } = await import("@/platform/authz/load-actor");
  const a = await loadActorForEmployee(employeeId, { userId, sessionId });
  if (!a) throw new Error("no actor");
  return a;
}

/** Read an SSE body until it ends (or `ms` passes); returns the text seen. */
async function readFor(res: Response, ms: number, onChunk?: (all: string) => void): Promise<{ text: string; ended: boolean }> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let text = "";
  const deadline = Date.now() + ms;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) {
      await reader.cancel();
      return { text, ended: false };
    }
    const next = await Promise.race([reader.read(), new Promise<"timeout">((r) => setTimeout(() => r("timeout"), left))]);
    if (next === "timeout") {
      await reader.cancel();
      return { text, ended: false };
    }
    if (next.done) return { text, ended: true };
    text += dec.decode(next.value);
    onChunk?.(text);
  }
}

beforeAll(async () => {
  t = await createTestDb();
  db = (await import("@/platform/db/client")).db;
  idSchema = await import("@/modules/identity/schema");
  orgSchema = await import("@/modules/org/schema");
  engineSchema = await import("@/modules/engine/schema");
  const { streamRevalidation } = await import("@/platform/authz/revalidate");
  streamRevalidation.everyMs = 300;
  const { loadCompanySettings } = await import("@/modules/settings/service");
  await loadCompanySettings();
  const m = await makeEmployee({ role: "manager", name: "Tobias Brandt" });
  const e = await makeEmployee({ role: "employee", name: "Ivy A" });
  member = { id: e.id, userId: e.userId! };
  manager = await sessionFor(m.id, m.userId!);
  const clients = await import("@/modules/clients/service");
  const c = await clients.createClient(manager, { name: "Harborview Insurance Group", industry: "Insurance" });
  const p = await clients.createProject(manager, { clientId: c.id, name: "Lead routing", type: "integration", ownerId: manager.employeeId, memberIds: [member.id], deadline: "2027-02-15" });
  projectId = p.id;
  const [run] = await db
    .insert(engineSchema.engineRuns)
    .values({ projectId, kind: "chat_reply", title: "Draft scope", status: "running", input: {}, capMicros: 1_000_000, requestedBy: manager.employeeId })
    .returning();
  runId = run.id;
});
afterAll(async () => {
  const { streamRevalidation } = await import("@/platform/authz/revalidate");
  streamRevalidation.everyMs = 30_000;
  await t?.drop();
});

describe("SSE streams close after deactivation or session revocation", () => {
  it("run events: a deactivated member stops receiving generated text", async () => {
    const actor = await sessionFor(member.id, member.userId);
    state.actor = actor;
    const { GET } = await import("@/app/api/engine/runs/[id]/events/route");
    const res = await GET(new Request(`http://localhost/api/engine/runs/${runId}/events`), { params: Promise.resolve({ id: runId }) });
    expect(res.status).toBe(200);
    await db.insert(engineSchema.engineRunEvents).values({ runId, type: "delta", payload: { text: "BEFORE confidential" } });
    let deactivated = false;
    const seen = await readFor(res, 8_000, (all) => {
      if (!deactivated && all.includes("BEFORE confidential")) {
        deactivated = true;
        void db.update(orgSchema.employees).set({ status: "inactive" }).where(eq(orgSchema.employees.id, member.id)).then(() => undefined);
      }
    });
    expect(seen.text).toContain("BEFORE confidential");
    expect(seen.ended).toBe(true);
    expect(seen.text).toContain('"status":"unauthorized"');
    // An event written after the stream closed is never delivered on it.
    await db.insert(engineSchema.engineRunEvents).values({ runId, type: "delta", payload: { text: "AFTER confidential" } });
    expect(seen.text).not.toContain("AFTER confidential");
    await db.update(orgSchema.employees).set({ status: "active" }).where(eq(orgSchema.employees.id, member.id));
  });

  it("project feed: a deleted session closes the stream even though the in-memory actor is unchanged", async () => {
    const actor = await sessionFor(member.id, member.userId);
    state.actor = actor;
    const { GET } = await import("@/app/api/engine/projects/[id]/events/route");
    const res = await GET(new Request(`http://localhost/api/engine/projects/${projectId}/events`), { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    await db.delete(idSchema.sessions).where(eq(idSchema.sessions.id, actor.sessionId!));
    const seen = await readFor(res, 5_000);
    expect(seen.text).toContain("event: ready");
    expect(seen.ended).toBe(true);
  });

  it("project feed: removal from the project (fresh access check) closes the stream", async () => {
    const actor = await sessionFor(member.id, member.userId);
    state.actor = actor;
    const { GET } = await import("@/app/api/engine/projects/[id]/events/route");
    const res = await GET(new Request(`http://localhost/api/engine/projects/${projectId}/events`), { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(200);
    const { projectMembers } = await import("@/modules/clients/schema");
    await db.delete(projectMembers).where(eq(projectMembers.employeeId, member.id));
    const seen = await readFor(res, 5_000);
    expect(seen.ended).toBe(true);
  });

  it("shell realtime: a revoked session ends the stream with session.revoked", async () => {
    const actor = await sessionFor(member.id, member.userId);
    state.actor = actor;
    const { GET } = await import("@/app/api/realtime/route");
    const res = await GET(new Request("http://localhost/api/realtime"));
    expect(res.status).toBe(200);
    await db.delete(idSchema.sessions).where(eq(idSchema.sessions.userId, member.userId));
    const seen = await readFor(res, 5_000);
    expect(seen.ended).toBe(true);
    expect(seen.text).toContain("session.revoked");
  });

  it("a still-valid session keeps its stream open", async () => {
    const actor = await sessionFor(manager.employeeId, manager.userId!);
    state.actor = actor;
    const { GET } = await import("@/app/api/realtime/route");
    const res = await GET(new Request("http://localhost/api/realtime"));
    const seen = await readFor(res, 1_500);
    expect(seen.ended).toBe(false);
  });

  it("revalidateStreamActor refuses a session past its absolute lifetime", async () => {
    const { revalidateStreamActor } = await import("@/platform/authz/revalidate");
    const actor = await sessionFor(manager.employeeId, manager.userId!);
    expect(await revalidateStreamActor(actor)).not.toBeNull();
    await db
      .update(idSchema.sessions)
      .set({ createdAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) })
      .where(eq(idSchema.sessions.id, actor.sessionId!));
    expect(await revalidateStreamActor(actor)).toBeNull();
  });
});

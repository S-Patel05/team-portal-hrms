import "server-only";
import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit } from "@/platform/audit";
import { jobQueue } from "@/platform/jobs";
import { publish } from "@/platform/realtime/publish";
import { assertWritable } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { DomainError, NotFoundError } from "@/platform/errors";
import { employees } from "@/modules/org/schema";
import { getBudgetSettings } from "@/modules/ai/settings";
import { assertProjectAccess } from "@/modules/clients/service";
import { engineRunEvents, engineRuns, engineSteps, TERMINAL_RUN_STATUSES, type RunRow, type RunStatus } from "./schema";

/**
 * Durable run/step ledger (ENG-08, ARCHITECTURE §5.4). Runs are created in the caller's
 * transaction together with their steps and an outbox job, so a run exists iff its work is
 * queued. The worker (`./runner.ts`) advances runs step by step; each step persists its
 * output, cost and events before the next one starts, so a restart resumes from the last
 * completed step. Progress is an append-only event log replayed over SSE by `seq`.
 */

export const ADVANCE_RUN_JOB = "engine.advance-run";
export const RUN_STEP_JOB = "engine.run-step";

export const runChannel = (runId: string) => `run:${runId}`;
export const projectChannel = (projectId: string) => `project:${projectId}`;

export interface StepSpec {
  key: string;
  label: string;
  parents?: string[];
  input?: Record<string, unknown>;
}

export interface CreateRunInput {
  projectId: string;
  kind: string;
  title: string;
  requestedBy: string | null;
  input: Record<string, unknown>;
  steps: StepSpec[];
}

/** Event payloads are small and allowlisted: ids, labels, notes, model text deltas. Never secrets or pricing. */
export async function emitRunEvent(conn: DbOrTx, run: { id: string; projectId: string }, type: string, payload: Record<string, unknown> = {}) {
  const [row] = await conn.insert(engineRunEvents).values({ runId: run.id, type, payload }).returning({ seq: engineRunEvents.seq });
  await publish(conn, runChannel(run.id), { type: "run.event", seq: row.seq });
  if (type !== "delta") await publish(conn, projectChannel(run.projectId), { type: "run.changed", runId: run.id, event: type });
  return row.seq;
}

export async function createRun(conn: DbOrTx, input: CreateRunInput): Promise<RunRow> {
  if (input.steps.length === 0) throw new DomainError("A run needs at least one step.");
  const keys = new Set(input.steps.map((s) => s.key));
  for (const s of input.steps) for (const p of s.parents ?? []) if (!keys.has(p)) throw new Error(`Step ${s.key} depends on unknown step ${p}`);
  const budget = await getBudgetSettings(conn);
  const [run] = await conn
    .insert(engineRuns)
    .values({
      projectId: input.projectId,
      kind: input.kind,
      title: input.title,
      requestedBy: input.requestedBy,
      input: input.input,
      capMicros: budget.perRunCapMicros,
    })
    .returning();
  await conn.insert(engineSteps).values(
    input.steps.map((s, i) => ({
      runId: run.id,
      stepKey: s.key,
      label: s.label,
      parentKeys: s.parents ?? [],
      position: i,
      input: s.input ?? {},
    })),
  );
  await emitRunEvent(conn, run, "run.queued", { title: run.title, steps: input.steps.map((s) => ({ key: s.key, label: s.label })) });
  await jobQueue.enqueue(ADVANCE_RUN_JOB, { runId: run.id }, { tx: conn });
  return run;
}

export function isTerminal(status: RunStatus) {
  return TERMINAL_RUN_STATUSES.includes(status);
}

// ------------------------------------------------------------------ reads (web)

export interface RunListItem {
  id: string;
  kind: string;
  title: string;
  status: RunStatus;
  progress: number;
  currentStep: string | null;
  spentMicros: number;
  capMicros: number;
  requestedByName: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  error: string | null;
}

export async function listRuns(actor: Actor, projectId: string, opts: { limit?: number; kinds?: string[] } = {}): Promise<RunListItem[]> {
  await assertProjectAccess(actor, projectId, "read");
  const conds = [eq(engineRuns.projectId, projectId)];
  if (opts.kinds?.length) conds.push(inArray(engineRuns.kind, opts.kinds));
  return db
    .select({
      id: engineRuns.id,
      kind: engineRuns.kind,
      title: engineRuns.title,
      status: engineRuns.status,
      progress: engineRuns.progress,
      currentStep: engineRuns.currentStep,
      spentMicros: engineRuns.spentMicros,
      capMicros: engineRuns.capMicros,
      requestedByName: employees.displayName,
      createdAt: engineRuns.createdAt,
      finishedAt: engineRuns.finishedAt,
      error: engineRuns.error,
    })
    .from(engineRuns)
    .leftJoin(employees, eq(employees.id, engineRuns.requestedBy))
    .where(and(...conds))
    .orderBy(desc(engineRuns.createdAt))
    .limit(opts.limit ?? 50);
}

/** Load a run the actor may read (via its project). */
export async function getRunForActor(actor: Actor, runId: string) {
  const [run] = await db.select().from(engineRuns).where(eq(engineRuns.id, runId)).limit(1);
  if (!run) throw new NotFoundError("Run not found.");
  const { project, access } = await assertProjectAccess(actor, run.projectId, "read");
  return { run, project, access };
}

export async function getRunDetail(actor: Actor, runId: string) {
  const { run, project, access } = await getRunForActor(actor, runId);
  const steps = await db.select().from(engineSteps).where(eq(engineSteps.runId, runId)).orderBy(asc(engineSteps.position));
  const [requester] = run.requestedBy
    ? await db.select({ name: employees.displayName }).from(employees).where(eq(employees.id, run.requestedBy))
    : [];
  return { run, project, access, steps, requestedByName: requester?.name ?? null };
}

export interface RunEventView {
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export async function eventsAfter(runId: string, afterSeq: number, limit = 500): Promise<RunEventView[]> {
  const rows = await db
    .select()
    .from(engineRunEvents)
    .where(and(eq(engineRunEvents.runId, runId), gt(engineRunEvents.seq, afterSeq)))
    .orderBy(asc(engineRunEvents.seq))
    .limit(limit);
  return rows.map((r) => ({ seq: r.seq, type: r.type, payload: r.payload, createdAt: r.createdAt.toISOString() }));
}

// ------------------------------------------------------------------ control (web)

/** Cancel a queued/running run. The worker notices within seconds and aborts the AI call. */
export async function cancelRun(actor: Actor, runId: string) {
  assertWritable(actor);
  const { run, access } = await getRunForActor(actor, runId);
  if (!access.manage && run.requestedBy !== actor.employeeId) throw new DomainError("Only the person who started this run or a manager can cancel it.");
  if (isTerminal(run.status)) throw new DomainError("This run has already finished.");
  await db.transaction(async (tx) => {
    await tx
      .update(engineRuns)
      .set({ status: "cancelled", finishedAt: new Date(), cancelledBy: actor.employeeId, currentStep: null })
      .where(and(eq(engineRuns.id, runId), sql`${engineRuns.status} not in ('succeeded','failed','cancelled','stopped_budget')`));
    await tx
      .update(engineSteps)
      .set({ status: "skipped" })
      .where(and(eq(engineSteps.runId, runId), inArray(engineSteps.status, ["pending", "queued"])));
    await emitRunEvent(tx, run, "run.cancelled", { by: actor.name });
    await audit(actor, "engine.run.cancel", { type: "engine_run", id: runId }, { kind: run.kind }, { tx });
  });
}

/**
 * Resume a failed / budget-stopped / cancelled run from where it stopped: completed steps
 * keep their output; failed and skipped steps go back to pending. The per-run cap is
 * refreshed from current settings (a Super Admin may have raised it).
 */
export async function resumeRun(actor: Actor, runId: string) {
  assertWritable(actor);
  const { run, access } = await getRunForActor(actor, runId);
  if (!access.contribute) throw new DomainError("You cannot resume runs on this project.");
  if (!["failed", "stopped_budget", "cancelled"].includes(run.status)) throw new DomainError("Only stopped or failed runs can be resumed.");
  if (run.status === "stopped_budget" && !access.manage) throw new DomainError("A manager must approve more spend on a run that hit its cost cap.");
  const budget = await getBudgetSettings();
  await db.transaction(async (tx) => {
    await tx
      .update(engineSteps)
      .set({ status: "pending", error: null })
      .where(and(eq(engineSteps.runId, runId), inArray(engineSteps.status, ["failed", "skipped", "queued", "running"])));
    await tx
      .update(engineRuns)
      .set({
        status: "queued",
        error: null,
        finishedAt: null,
        cancelledBy: null,
        // A resumed run gets a fresh per-run allowance on top of what it already spent.
        capMicros: run.spentMicros + budget.perRunCapMicros,
      })
      .where(eq(engineRuns.id, runId));
    await emitRunEvent(tx, run, "run.resumed", { by: actor.name });
    await jobQueue.enqueue(ADVANCE_RUN_JOB, { runId }, { tx });
    await audit(actor, "engine.run.resume", { type: "engine_run", id: runId }, { kind: run.kind }, { tx });
  });
}

export { RUN_STATUS_LABELS } from "./labels";

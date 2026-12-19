import "server-only";
import { and, asc, eq, inArray, lt, or, sql, isNull } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { jobQueue } from "@/platform/jobs";
import { logger } from "@/platform/logger";
import { notify } from "@/platform/notifications";
import { isAppError } from "@/platform/errors";
import { projects } from "@/modules/clients/schema";
import { AiNotConfiguredError, BudgetStopError, callAi } from "@/modules/ai/client";
import { AiProviderError } from "@/modules/ai/providers/types";
import { VaultAccessError } from "@/modules/vault/broker";
import { engineRuns, engineSteps, type RunRow, type StepRow } from "./schema";
import { ADVANCE_RUN_JOB, RUN_STEP_JOB, emitRunEvent, isTerminal } from "./runs";
import { getRunKind, type StepContext } from "./kinds/registry";

/**
 * Worker-side orchestrator. `advanceRun` decides what can run next (row-locked, so
 * concurrent advances are safe); `runStep` executes one bounded step and persists its
 * output + cost + events in one transaction before asking for the next advance. Steps are
 * idempotent on (run, step): a completed step is never executed twice.
 */

export const MAX_STEP_ATTEMPTS = 3;
const HEARTBEAT_MS = 15_000;
const CANCEL_POLL_MS = 1_500;
const DELTA_FLUSH_MS = 250;
const STALE_STEP_MS = 3 * 60_000;
/** A busy AI chain that names a wait longer than this parks the step until then (shorter waits use the job retry). */
const CAPACITY_WAIT_MIN_MS = 30_000;
/** One park is at most this long (the chain is re-planned when the step wakes). */
const CAPACITY_WAIT_MAX_MS = 60 * 60_000;
/** A run waits for AI capacity at most this long after it was created, then fails as before. */
const CAPACITY_WAIT_TOTAL_MS = 6 * 60 * 60_000;

class StepCancelled extends Error {}

/** Error text safe to show users (no internals, no payloads). */
export function userSafeError(err: unknown): string {
  if (err instanceof BudgetStopError || err instanceof AiNotConfiguredError || err instanceof AiProviderError || err instanceof VaultAccessError) return err.message;
  if (isAppError(err)) return err.message;
  if (err instanceof Error && err.name === "UserFacingError") return err.message;
  return "The step hit an unexpected error. The team has the details in the worker log.";
}

/** An error whose message is meant for users. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}

async function finishRun(tx: DbOrTx, run: RunRow, status: "succeeded" | "failed" | "stopped_budget", message: string | null, result?: Record<string, unknown>) {
  const kind = (() => {
    try {
      return getRunKind(run.kind);
    } catch {
      return null;
    }
  })();
  let finalResult = result;
  if (status === "succeeded" && kind?.onSucceeded) {
    const steps = await tx.select().from(engineSteps).where(eq(engineSteps.runId, run.id));
    const outputs = Object.fromEntries(steps.map((s) => [s.stepKey, s.output]));
    const r = await kind.onSucceeded(tx, run, outputs);
    if (r) finalResult = r;
  }
  if (status !== "succeeded") {
    await tx
      .update(engineSteps)
      .set({ status: "skipped" })
      .where(and(eq(engineSteps.runId, run.id), inArray(engineSteps.status, ["pending", "queued"])));
    if (kind?.onStopped) await kind.onStopped(tx, run, status, message ?? "");
  }
  await tx
    .update(engineRuns)
    .set({
      status,
      error: status === "succeeded" ? null : message,
      finishedAt: new Date(),
      currentStep: null,
      progress: status === "succeeded" ? 100 : run.progress,
      ...(finalResult ? { result: finalResult } : {}),
    })
    .where(eq(engineRuns.id, run.id));
  await emitRunEvent(tx, run, status === "succeeded" ? "run.succeeded" : status === "stopped_budget" ? "run.budget_stopped" : "run.failed", message ? { message } : {});

  const shouldNotify = status !== "succeeded" || kind?.notifyOnFinish !== false;
  if (run.requestedBy && shouldNotify) {
    const [p] = await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, run.projectId));
    await notify(
      {
        to: [run.requestedBy],
        type: status === "succeeded" ? "engine.run.succeeded" : status === "stopped_budget" ? "engine.run.budget_stopped" : "engine.run.failed",
        title:
          status === "succeeded"
            ? `${run.title} finished`
            : status === "stopped_budget"
              ? `${run.title} stopped at a cost cap`
              : `${run.title} failed`,
        body: [p?.name, message].filter(Boolean).join(" · ").slice(0, 280) || undefined,
        href: `/projects/${run.projectId}/runs/${run.id}`,
        entity: { type: "engine_run", id: run.id },
        dedupeKey: `run:${run.id}:${status}`,
      },
      tx,
    );
  }
}

export async function advanceRun(runId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [run] = await tx.select().from(engineRuns).where(eq(engineRuns.id, runId)).for("update").limit(1);
    if (!run || isTerminal(run.status) || run.status === "waiting_input") return;
    const steps = await tx.select().from(engineSteps).where(eq(engineSteps.runId, runId)).orderBy(asc(engineSteps.position));

    const failed = steps.find((s) => s.status === "failed");
    if (failed) {
      await finishRun(tx, run, "failed", failed.error ?? `${failed.label} failed.`);
      return;
    }
    if (steps.every((s) => s.status === "succeeded" || s.status === "skipped")) {
      await finishRun(tx, run, "succeeded", null);
      return;
    }
    if (run.status === "queued") {
      await tx.update(engineRuns).set({ status: "running", startedAt: run.startedAt ?? new Date(), heartbeatAt: new Date() }).where(eq(engineRuns.id, runId));
      await emitRunEvent(tx, run, "run.started", {});
    }
    const done = new Set(steps.filter((s) => s.status === "succeeded" || s.status === "skipped").map((s) => s.stepKey));
    const ready = steps.filter((s) => s.status === "pending" && s.parentKeys.every((p) => done.has(p)));
    for (const s of ready) {
      await tx.update(engineSteps).set({ status: "queued" }).where(eq(engineSteps.id, s.id));
      await jobQueue.enqueue(RUN_STEP_JOB, { runId, stepKey: s.stepKey }, { tx, singletonKey: `${runId}:${s.stepKey}` });
      await emitRunEvent(tx, run, "step.queued", { stepKey: s.stepKey, label: s.label });
    }
  });
}

async function loadStep(runId: string, stepKey: string): Promise<{ run: RunRow; step: StepRow } | null> {
  const [run] = await db.select().from(engineRuns).where(eq(engineRuns.id, runId)).limit(1);
  if (!run) return null;
  const [step] = await db
    .select()
    .from(engineSteps)
    .where(and(eq(engineSteps.runId, runId), eq(engineSteps.stepKey, stepKey)))
    .limit(1);
  if (!step) return null;
  return { run, step };
}

export async function runStep(runId: string, stepKey: string): Promise<void> {
  const loaded = await loadStep(runId, stepKey);
  if (!loaded) return;
  const { run } = loaded;
  let { step } = loaded;
  if (isTerminal(run.status)) return;
  if (step.status === "succeeded" || step.status === "skipped") {
    await jobQueue.enqueue(ADVANCE_RUN_JOB, { runId });
    return;
  }
  if (step.status !== "queued") return; // pending (not ready), running elsewhere, or failed

  // Claim the step atomically: only one job may move it from queued to running.
  const claimed = await db.transaction(async (tx) => {
    const [s] = await tx
      .update(engineSteps)
      .set({ status: "running", attempt: sql`${engineSteps.attempt} + 1`, startedAt: new Date(), heartbeatAt: new Date(), error: null })
      .where(and(eq(engineSteps.id, step.id), eq(engineSteps.status, "queued")))
      .returning();
    if (!s) return false;
    step = s;
    await tx.update(engineRuns).set({ currentStep: step.label, heartbeatAt: new Date() }).where(eq(engineRuns.id, runId));
    await emitRunEvent(tx, run, "step.started", { stepKey, label: step.label, attempt: step.attempt });
    return true;
  });
  if (!claimed) return;

  const kind = getRunKind(run.kind);
  const [project] = await db.select().from(projects).where(eq(projects.id, run.projectId));
  const all = await db.select({ key: engineSteps.stepKey, output: engineSteps.output, status: engineSteps.status }).from(engineSteps).where(eq(engineSteps.runId, runId));
  const outputs = Object.fromEntries(all.filter((s) => s.status === "succeeded").map((s) => [s.key, s.output]));

  const controller = new AbortController();
  let cancelled = false;
  let buffer = "";
  let flushing: Promise<unknown> = Promise.resolve();
  const flush = () => {
    if (!buffer) return flushing;
    const text = buffer;
    buffer = "";
    flushing = flushing.then(() => emitRunEvent(db, run, "delta", { stepKey, text }).catch((err) => logger.warn({ err }, "delta emit failed")));
    return flushing;
  };
  const flushTimer = setInterval(() => void flush(), DELTA_FLUSH_MS);
  const cancelTimer = setInterval(async () => {
    try {
      const [r] = await db.select({ status: engineRuns.status }).from(engineRuns).where(eq(engineRuns.id, runId));
      if (!r || r.status === "cancelled") {
        cancelled = true;
        controller.abort();
      }
    } catch {
      /* transient */
    }
  }, CANCEL_POLL_MS);
  const heartbeat = setInterval(() => {
    void db.update(engineSteps).set({ heartbeatAt: new Date() }).where(eq(engineSteps.id, step.id)).catch(() => undefined);
    void db.update(engineRuns).set({ heartbeatAt: new Date() }).where(eq(engineRuns.id, runId)).catch(() => undefined);
  }, HEARTBEAT_MS);

  const ctx: StepContext = {
    run,
    step,
    project,
    signal: controller.signal,
    outputs,
    delta: (text) => {
      buffer += text;
    },
    note: async (text) => {
      await emitRunEvent(db, run, "step.progress", { stepKey, note: text.slice(0, 200) });
    },
    ai: async (taskKey, req) => {
      const result = await callAi(
        {
          taskKey,
          projectId: run.projectId,
          runId,
          stepKey,
          employeeId: run.requestedBy,
          run: {
            capMicros: run.capMicros,
            spentMicros: async (conn) => {
              const [r] = await conn.select({ spent: engineRuns.spentMicros }).from(engineRuns).where(eq(engineRuns.id, runId));
              return r?.spent ?? 0;
            },
            // Booked by callAi in the transaction that releases the call's budget reservation.
            addSpent: async (conn, micros) => {
              await conn
                .update(engineRuns)
                .set({ spentMicros: sql`${engineRuns.spentMicros} + ${micros}` })
                .where(eq(engineRuns.id, runId));
            },
          },
        },
        {
          ...req,
          signal: req.signal ?? controller.signal,
          // The chain is retrying on another credential after streaming part of an answer: drop the
          // unsent partial text and tell watchers (and onStopped rebuilds) to start over.
          onRestart: () => {
            buffer = "";
            flushing = flushing.then(() => emitRunEvent(db, run, "delta", { stepKey, text: "", reset: true }).catch((err) => logger.warn({ err }, "delta reset emit failed")));
            req.onRestart?.();
          },
        },
      );
      const [updated] = await db.select({ spent: engineRuns.spentMicros }).from(engineRuns).where(eq(engineRuns.id, runId));
      await db.update(engineSteps).set({ costMicros: sql`${engineSteps.costMicros} + ${result.costMicros}` }).where(eq(engineSteps.id, step.id));
      await emitRunEvent(db, run, "usage", { stepKey, costMicros: result.costMicros, spentMicros: updated?.spent ?? 0, model: result.model, provider: result.provider });
      return result;
    },
  };

  try {
    let output: Record<string, unknown>;
    try {
      output = await kind.execute(stepKey, ctx);
    } finally {
      clearInterval(flushTimer);
      clearInterval(cancelTimer);
      clearInterval(heartbeat);
      await flush();
    }
    if (cancelled) throw new StepCancelled();
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(engineRuns).where(eq(engineRuns.id, runId)).for("update");
      await tx.update(engineSteps).set({ status: "succeeded", output, finishedAt: new Date() }).where(eq(engineSteps.id, step.id));
      const [{ total, ok }] = await tx
        .select({
          total: sql<number>`count(*)::int`,
          ok: sql<number>`count(*) filter (where ${engineSteps.status} in ('succeeded','skipped'))::int`,
        })
        .from(engineSteps)
        .where(eq(engineSteps.runId, runId));
      await tx
        .update(engineRuns)
        .set({ progress: Math.min(99, Math.round((ok / Math.max(1, total)) * 100)) })
        .where(eq(engineRuns.id, runId));
      await emitRunEvent(tx, run, "step.succeeded", { stepKey, label: step.label });
      if (r && !isTerminal(r.status)) await jobQueue.enqueue(ADVANCE_RUN_JOB, { runId }, { tx });
    });
  } catch (err) {
    if (cancelled || err instanceof StepCancelled) {
      await db.update(engineSteps).set({ status: "skipped", finishedAt: new Date(), error: "Cancelled" }).where(eq(engineSteps.id, step.id));
      const [r] = await db.select().from(engineRuns).where(eq(engineRuns.id, runId));
      if (r) {
        const k = getRunKind(r.kind);
        if (k.onStopped) await db.transaction((tx) => k.onStopped!(tx, r, "cancelled", "Cancelled"));
      }
      return;
    }
    const message = userSafeError(err);
    if (err instanceof BudgetStopError) {
      await db.transaction(async (tx) => {
        const [r] = await tx.select().from(engineRuns).where(eq(engineRuns.id, runId)).for("update");
        await tx.update(engineSteps).set({ status: "failed", error: message, finishedAt: new Date() }).where(eq(engineSteps.id, step.id));
        if (r && !isTerminal(r.status)) await finishRun(tx, r, "stopped_budget", message);
      });
      return;
    }
    const retryable = err instanceof AiProviderError && err.retryable;
    // Every AI credential is cooling down (rate limits, a day quota, credit): park the step until
    // the soonest cool-down ends instead of spending its retries every 20 s. The wait does not
    // count as an attempt; the run gives up only once it has waited CAPACITY_WAIT_TOTAL_MS.
    const waitMs = retryable ? ((err as AiProviderError).retryAfterMs ?? 0) : 0;
    if (waitMs > CAPACITY_WAIT_MIN_MS && Date.now() - run.createdAt.getTime() + waitMs <= CAPACITY_WAIT_TOTAL_MS) {
      const wakeAt = new Date(Date.now() + Math.min(waitMs + 2_000, CAPACITY_WAIT_MAX_MS));
      const minutes = Math.max(1, Math.round((wakeAt.getTime() - Date.now()) / 60_000));
      await db.transaction(async (tx) => {
        // heartbeatAt = wake time keeps the sweeper from re-queuing the parked step early.
        await tx
          .update(engineSteps)
          .set({ status: "queued", error: message, attempt: sql`greatest(${engineSteps.attempt} - 1, 0)`, heartbeatAt: wakeAt })
          .where(eq(engineSteps.id, step.id));
        await emitRunEvent(tx, run, "step.retrying", { stepKey, message: `Waiting for AI capacity; trying again in about ${minutes} min.`, attempt: step.attempt });
        await jobQueue.enqueue(RUN_STEP_JOB, { runId, stepKey }, { tx, startAfter: wakeAt, singletonKey: `${runId}:${stepKey}:wait:${wakeAt.getTime()}` });
      });
      return;
    }
    if (retryable && step.attempt < MAX_STEP_ATTEMPTS) {
      await db.update(engineSteps).set({ status: "queued", error: message }).where(eq(engineSteps.id, step.id));
      await emitRunEvent(db, run, "step.retrying", { stepKey, message, attempt: step.attempt });
      throw err; // pg-boss retries with backoff
    }
    logger.error({ err, runId, stepKey, kind: run.kind }, "engine step failed");
    await db.transaction(async (tx) => {
      const [r] = await tx.select().from(engineRuns).where(eq(engineRuns.id, runId)).for("update");
      await tx.update(engineSteps).set({ status: "failed", error: message, finishedAt: new Date() }).where(eq(engineSteps.id, step.id));
      await emitRunEvent(tx, run, "step.failed", { stepKey, label: step.label, message });
      if (r && !isTerminal(r.status)) await finishRun(tx, r, "failed", message);
    });
  }
}

/**
 * Resume after restarts (ENG-08): re-queue steps whose worker vanished (stale heartbeat)
 * and nudge any non-terminal run that has gone quiet. Safe to run often: step jobs use a
 * singleton key and `advanceRun` is idempotent.
 */
export async function sweepRuns(now = new Date()): Promise<{ requeued: number; nudged: number }> {
  const staleBefore = new Date(now.getTime() - STALE_STEP_MS);
  const stale = await db
    .select({ id: engineSteps.id, runId: engineSteps.runId, stepKey: engineSteps.stepKey, status: engineSteps.status })
    .from(engineSteps)
    .innerJoin(engineRuns, eq(engineRuns.id, engineSteps.runId))
    .where(
      and(
        inArray(engineRuns.status, ["queued", "running"]),
        or(
          and(eq(engineSteps.status, "running"), or(isNull(engineSteps.heartbeatAt), lt(engineSteps.heartbeatAt, staleBefore))),
          // A step parked for AI capacity carries its wake time in heartbeatAt: not stale before then.
          and(eq(engineSteps.status, "queued"), lt(engineRuns.updatedAt, staleBefore), or(isNull(engineSteps.heartbeatAt), lt(engineSteps.heartbeatAt, now))),
        ),
      ),
    );
  let requeued = 0;
  for (const s of stale) {
    const moved = await db.transaction(async (tx) => {
      // Re-check the state the select saw: a step that finished, or was claimed, or whose
      // heartbeat moved since then must not be flipped back to queued (that would run the
      // AI call twice).
      const [row] = await tx
        .update(engineSteps)
        .set({ status: "queued" })
        .where(
          and(
            eq(engineSteps.id, s.id),
            eq(engineSteps.status, s.status),
            s.status === "running" ? or(isNull(engineSteps.heartbeatAt), lt(engineSteps.heartbeatAt, staleBefore)) : undefined,
          ),
        )
        .returning({ id: engineSteps.id });
      if (!row) return false;
      // A fresh singleton key: the dead job may still hold the original key until it expires.
      // runStep claims queued→running atomically, so a duplicate job is a no-op.
      await jobQueue.enqueue(RUN_STEP_JOB, { runId: s.runId, stepKey: s.stepKey }, { tx, singletonKey: `${s.runId}:${s.stepKey}:sweep:${Math.floor(now.getTime() / 60_000)}` });
      await tx.update(engineRuns).set({ heartbeatAt: now }).where(eq(engineRuns.id, s.runId));
      return true;
    });
    if (moved) requeued++;
  }
  const quiet = await db
    .select({ id: engineRuns.id })
    .from(engineRuns)
    .where(and(inArray(engineRuns.status, ["queued", "running"]), lt(engineRuns.updatedAt, staleBefore)));
  for (const r of quiet) await jobQueue.enqueue(ADVANCE_RUN_JOB, { runId: r.id });
  return { requeued, nudged: quiet.length };
}

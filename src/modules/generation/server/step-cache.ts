import "server-only";

/**
 * Generation step cache (GENERATION-KIT §2.2): a completed model step is never paid for twice.
 *
 * The idempotency key is sha256 over the prompt version, the output schema (name + JSON Schema),
 * the provider, model and effort the call resolves to, and the exact request content (every
 * system block with its cache TTL, every message). Anything that could change the answer changes
 * the key, so a hit is the answer the same request already produced. Volatile request fields
 * (stream callbacks, abort signals, the fake-output hook) are not part of a request's content.
 *
 * Scope: per project (the dossier is project data; nothing is shared across projects). The stored
 * value is the parsed, validated output after any wording repair; it is re-validated on read.
 */
import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { logger } from "@/platform/logger";
import type { AiMessage, AiSystemPart } from "@/modules/ai/providers/types";
import { canonicalJson } from "@/modules/specs/model/canonical";
import { genStepCache } from "../schema";

export interface StepKeyParts {
  stepKind: string;
  promptVersion: string;
  schema: { name: string; schema: Record<string, unknown> };
  provider: string;
  model: string;
  effort: string;
  system: readonly AiSystemPart[];
  messages: readonly AiMessage[];
}

/** Deterministic idempotency key for a model step (inputs hash + prompt version + model). */
export function stepIdempotencyKey(p: StepKeyParts): string {
  const content = {
    v: 1,
    stepKind: p.stepKind,
    promptVersion: p.promptVersion,
    schema: p.schema,
    provider: p.provider,
    model: p.model,
    effort: p.effort,
    system: p.system.map((s) => ({ text: s.text, cache: s.cache ?? null })),
    messages: p.messages.map((m) => ({ role: m.role, content: m.content })),
  };
  return createHash("sha256").update(canonicalJson(content)).digest("hex");
}

export interface CachedStep {
  output: unknown;
  model: string;
  costMicros: number;
  runId: string | null;
}

export async function readStepCache(projectId: string, key: string): Promise<CachedStep | null> {
  const [row] = await db
    .select({ id: genStepCache.id, output: genStepCache.output, model: genStepCache.model, costMicros: genStepCache.costMicros, runId: genStepCache.runId })
    .from(genStepCache)
    .where(and(eq(genStepCache.projectId, projectId), eq(genStepCache.idempotencyKey, key)))
    .limit(1);
  if (!row) return null;
  await db
    .update(genStepCache)
    .set({ hits: sql`${genStepCache.hits} + 1`, lastHitAt: new Date() })
    .where(eq(genStepCache.id, row.id))
    .catch((err) => logger.warn({ err }, "step cache hit counter failed"));
  return { output: row.output, model: row.model, costMicros: row.costMicros, runId: row.runId };
}

export async function writeStepCache(input: {
  projectId: string;
  key: string;
  stepKind: string;
  promptVersion: string;
  provider: string;
  model: string;
  output: unknown;
  costMicros: number;
  runId: string | null;
  stepKey: string | null;
}): Promise<void> {
  await db
    .insert(genStepCache)
    .values({
      projectId: input.projectId,
      idempotencyKey: input.key,
      stepKind: input.stepKind,
      promptVersion: input.promptVersion,
      provider: input.provider,
      model: input.model,
      output: input.output,
      costMicros: Math.min(input.costMicros, 2_000_000_000),
      runId: input.runId,
      stepKey: input.stepKey,
    })
    .onConflictDoNothing();
}

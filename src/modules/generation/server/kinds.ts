import "server-only";
import { eq } from "drizzle-orm";
import { publish } from "@/platform/realtime/publish";
import type { RunKind } from "@/modules/engine/kinds/registry";
import { readSource, saveDigest } from "@/modules/engine/kinds/source-digest";
import { projectChannel } from "@/modules/engine/runs";
import { genSuggestions } from "../schema";
import { GEN_KINDS } from "./kind-names";
import { stepAssemble, stepBlindReader, stepBlueprint, stepConsistency, stepFindings, stepOutline, stepQuestions, stepRewrite, stepSection, stepUnderstand } from "./pipeline";

/**
 * Generation run kinds on the ENGINE run/step ledger (durable, resumable, streamed).
 * Step keys:
 *   gen_elicit     read:<sourceId>* → understand → questions
 *   gen_blueprint  blueprint
 *   gen_spec       outline → section:<key>* + module:<CODE>* → assemble → review:consistency + review:blind:<CODE>* → findings
 *   gen_review     review:consistency + review:blind:<CODE>* → findings
 *   gen_rewrite    rewrite
 */

async function read(stepKey: string, ctx: Parameters<RunKind["execute"]>[1]) {
  const sourceId = stepKey.slice(5);
  const { digest, model } = await readSource(ctx, sourceId);
  await saveDigest(ctx.project.id, sourceId, digest, model);
  return { facts: digest.facts.length, model };
}

async function review(stepKey: string, ctx: Parameters<RunKind["execute"]>[1]): Promise<Record<string, unknown> | null> {
  if (stepKey === "review:consistency") return stepConsistency(ctx) as unknown as Record<string, unknown>;
  if (stepKey.startsWith("review:blind:")) return stepBlindReader(ctx, stepKey.slice(13)) as unknown as Record<string, unknown>;
  if (stepKey === "findings") return stepFindings(ctx);
  return null;
}

export const elicitKind: RunKind = {
  kind: GEN_KINDS.elicit,
  label: "Analysis round",
  async execute(stepKey, ctx) {
    if (stepKey.startsWith("read:")) return read(stepKey, ctx);
    if (stepKey === "understand") return stepUnderstand(ctx);
    if (stepKey === "questions") return stepQuestions(ctx);
    throw new Error(`Unknown step ${stepKey}`);
  },
};

export const blueprintKind: RunKind = {
  kind: GEN_KINDS.blueprint,
  label: "Build Blueprint",
  async execute(stepKey, ctx) {
    if (stepKey === "blueprint") return stepBlueprint(ctx);
    throw new Error(`Unknown step ${stepKey}`);
  },
};

export const specKind: RunKind = {
  kind: GEN_KINDS.spec,
  label: "Specification generation",
  async execute(stepKey, ctx) {
    if (stepKey === "outline") return stepOutline(ctx) as unknown as Record<string, unknown>;
    if (stepKey.startsWith("section:")) return stepSection(ctx, stepKey.slice(8)) as unknown as Record<string, unknown>;
    if (stepKey.startsWith("module:")) return stepSection(ctx, stepKey) as unknown as Record<string, unknown>;
    if (stepKey === "assemble") return stepAssemble(ctx);
    const r = await review(stepKey, ctx);
    if (r) return r;
    throw new Error(`Unknown step ${stepKey}`);
  },
  async onSucceeded(_tx, _run, outputs) {
    const a = outputs.assemble;
    const f = outputs.findings;
    return a ? { documentId: a.documentId, requirements: a.requirements, stories: a.stories, nfrs: a.nfrs, quotes: a.quotes, findings: f?.findings ?? 0 } : undefined;
  },
};

export const reviewKind: RunKind = {
  kind: GEN_KINDS.review,
  label: "Consistency and blind-reader pass",
  async execute(stepKey, ctx) {
    const r = await review(stepKey, ctx);
    if (r) return r;
    throw new Error(`Unknown step ${stepKey}`);
  },
};

export const rewriteKind: RunKind = {
  kind: GEN_KINDS.rewrite,
  label: "Section rewrite",
  notifyOnFinish: false,
  async execute(stepKey, ctx) {
    if (stepKey === "rewrite") return stepRewrite(ctx);
    throw new Error(`Unknown step ${stepKey}`);
  },
  async onStopped(tx, run, status, message) {
    const id = String(run.input.suggestionId ?? "");
    if (!id) return;
    await tx
      .update(genSuggestions)
      .set({ status: "failed", error: status === "cancelled" ? "The rewrite was cancelled." : message.slice(0, 400) })
      .where(eq(genSuggestions.id, id));
    await publish(tx, projectChannel(run.projectId), { type: "generation.changed", what: "suggestion" });
  },
};

export const generationRunKinds: RunKind[] = [elicitKind, blueprintKind, specKind, reviewKind, rewriteKind];

export { GEN_KINDS };

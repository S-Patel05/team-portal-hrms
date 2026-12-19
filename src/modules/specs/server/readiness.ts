import "server-only";

/**
 * Engine readiness checks at EVERY baseline (SPEC-12, GENERATION-KIT §16 ask 1).
 *
 * SPECS enforces its own completeness gates for every document. For a specification the engine
 * generated, GENERATION adds readiness checks 2-6 and 9 (requirement quality, happy/negative/
 * boundary criteria, measurable NFRs, glossary and personas, traceability, a fresh and clean
 * blind-reader pass). They apply to the first baseline AND to every later baseline produced by
 * approving a change request: a change request can add a vague requirement or a module nobody
 * has read blind, exactly like the first draft could.
 *
 * Dynamic import: generation depends on specs, never the other way round at load time.
 * Documents the engine did not generate (hand-written SRS documents, proposals, blueprints)
 * return null: only SPECS' own gates apply to them.
 */
import type { DbOrTx } from "@/platform/db/client";
import type { Block } from "../model/blocks";

export type ReadinessStage = "first_baseline" | "change_request";

/** The refusal text when the engine readiness checks fail, or null when they pass or do not apply. */
export async function engineReadinessProblem(
  documentId: string,
  kind: string,
  blocks: readonly Block[],
  opts: { stage?: ReadinessStage; conn?: DbOrTx } = {},
): Promise<string | null> {
  const { evaluateBaselineExtras, describeBaselineExtras } = await import("@/modules/generation/baseline-extras");
  const report = await evaluateBaselineExtras(documentId, blocks, { kind, conn: opts.conn });
  return report && !report.passed ? describeBaselineExtras(report, opts.stage ?? "first_baseline") : null;
}

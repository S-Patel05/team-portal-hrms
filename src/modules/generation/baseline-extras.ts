import "server-only";

/**
 * Engine readiness checks enforced at every baseline (GENERATION-KIT §16 ask 1, SPEC-12): the
 * first one and each one a change-request approval produces (`specs/server/readiness.ts`).
 *
 * SPECS enforces its own completeness gates (1, 7, 8) for every document. For a
 * specification the engine GENERATED, the extra readiness checks 2-6 and 9 (requirement
 * quality, happy/negative/boundary criteria, measurable NFRs with a condition, glossary and
 * personas, traceability, a fresh and clean blind-reader pass) must pass too before the first
 * baseline. SPECS reaches this through a dynamic import (no static specs → generation cycle).
 *
 * Documents the engine did not generate (hand-written SRS documents, proposal documents,
 * duplicates) return null: only SPECS' own gates apply to them.
 */
import { and, eq, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import type { Block } from "@/modules/specs/model/blocks";
import { genFindings, genProjectState } from "./schema";
import { evaluateExtendedGates, type BlindFinding } from "./model/scoring";
import { HOUSE_LEXICON } from "./model/lexicon";
import { moduleCodesFor } from "./server/review-helpers";

export interface BaselineExtrasReport {
  passed: boolean;
  /** Failing checks that SPECS does not enforce itself, in readiness-check order. */
  failing: { number: number; title: string; rule: string; issues: { blockId: string | null; label: string }[] }[];
}

/** The extra readiness checks for an engine-generated SRS, or null when they do not apply. */
export async function evaluateBaselineExtras(
  documentId: string,
  blocks: readonly Block[],
  opts: { kind?: string; conn?: DbOrTx } = {},
): Promise<BaselineExtrasReport | null> {
  if (opts.kind && opts.kind !== "srs") return null;
  const conn = opts.conn ?? db;
  const [state] = await conn
    .select({ moduleHeadings: genProjectState.moduleHeadings, blindPasses: genProjectState.blindPasses })
    .from(genProjectState)
    .where(eq(genProjectState.specDocumentId, documentId))
    .limit(1);
  if (!state) return null;
  const moduleCodes = moduleCodesFor(blocks, state.moduleHeadings);
  const rows = await conn
    .select({ id: genFindings.id, moduleCode: genFindings.moduleCode, blockIds: genFindings.blockIds, severity: genFindings.severity, status: genFindings.status })
    .from(genFindings)
    .where(and(eq(genFindings.documentId, documentId), eq(genFindings.origin, "blind_reader"), sql`(${genFindings.supersededAt} is null or ${genFindings.status} <> 'open')`));
  const blind: BlindFinding[] = rows.map((r) => ({ id: r.id, moduleCode: r.moduleCode ?? "", blockId: r.blockIds[0] ?? null, severity: r.severity, status: r.status }));
  const passes = state.blindPasses?.[documentId];
  const report = evaluateExtendedGates(blocks, blind, moduleCodes, HOUSE_LEXICON, passes ? new Map(Object.entries(passes)) : undefined);
  const failing = report.gates
    .filter((g) => !g.enforcedBySpecs && !g.passed)
    .map((g) => ({ number: g.number, title: g.title, rule: g.rule, issues: g.issues }));
  return { passed: failing.length === 0, failing };
}

/** One readable sentence for the baseline dialog, the change-request dialogs and the refusal message. */
export function describeBaselineExtras(r: BaselineExtrasReport, stage: "first_baseline" | "change_request" = "first_baseline"): string {
  const parts = r.failing.map((g) => `${g.number}. ${g.title} (${g.issues.length} ${g.issues.length === 1 ? "issue" : "issues"}${g.issues[0] ? `, first: ${g.issues[0].label}` : ""})`);
  const when = stage === "change_request" ? "before this change request can become the next baseline" : "before the first baseline";
  const fix = stage === "change_request" ? "Fix them in the change request's draft and run a review pass, or resolve or dismiss the findings, on the Engine review tab." : "Fix them, or resolve or dismiss the findings, on the Engine review tab.";
  return `The engine readiness checks must pass ${when}: ${parts.join("; ")}. ${fix}`;
}

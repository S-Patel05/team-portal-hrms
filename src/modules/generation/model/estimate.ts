/**
 * Cost estimate shown BEFORE a run starts (AIP-04). CLIENT-SAFE and pure.
 *
 * Expected cost uses typical output sizes per step kind and assumes the cached prefix is
 * written once per run and read by every later call that shares it. Worst case assumes no
 * cache hits and every call using its full output allowance (the same worst case the
 * engine's pre-flight budget check uses before each call). The engine still stops a run
 * BEFORE any call that would cross the per-run cap or the monthly budget.
 */
import { costMicros, type PriceSnapshot } from "@/modules/ai/cost";

export interface PlannedCall {
  /** Human label ("Write section: Scope"). */
  label: string;
  /** Tokens in the cacheable prefix (system parts). */
  cachedPrefixTokens: number;
  /** Identifier of the shared prefix: calls with the same key share one cache write. */
  prefixKey: string;
  /** Uncached input (user turn). */
  inputTokens: number;
  /** Typical output including thinking. */
  expectedOutputTokens: number;
  maxOutputTokens: number;
  /** Price of the model the call's task is configured to use. */
  price: PriceSnapshot;
}

export interface EstimateRow {
  label: string;
  expectedMicros: number;
  worstMicros: number;
}

export interface RunEstimate {
  calls: number;
  rows: EstimateRow[];
  expectedMicros: number;
  worstMicros: number;
  /** Highest single-call worst case (what the per-call pre-flight check needs as headroom). */
  largestCallMicros: number;
}

const ZERO = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, thinkingTokens: 0 };

export function estimateRun(calls: PlannedCall[]): RunEstimate {
  const written = new Set<string>();
  const rows: EstimateRow[] = calls.map((c) => {
    const firstUse = !written.has(c.prefixKey);
    written.add(c.prefixKey);
    const expected = costMicros(
      {
        ...ZERO,
        inputTokens: c.inputTokens,
        outputTokens: c.expectedOutputTokens,
        cacheWrite1hTokens: firstUse ? c.cachedPrefixTokens : 0,
        cacheReadTokens: firstUse ? 0 : c.cachedPrefixTokens,
      },
      c.price,
    );
    const worst = costMicros({ ...ZERO, inputTokens: c.inputTokens + c.cachedPrefixTokens, outputTokens: c.maxOutputTokens }, c.price);
    return { label: c.label, expectedMicros: expected, worstMicros: worst };
  });
  return {
    calls: calls.length,
    rows,
    expectedMicros: rows.reduce((s, r) => s + r.expectedMicros, 0),
    worstMicros: rows.reduce((s, r) => s + r.worstMicros, 0),
    largestCallMicros: rows.reduce((m, r) => Math.max(m, r.worstMicros), 0),
  };
}

export interface BudgetView {
  perRunCapMicros: number;
  monthlyBudgetMicros: number;
  monthSpentMicros: number;
}

export type EstimateVerdict =
  | { level: "ok"; message: string }
  | { level: "warn"; message: string }
  | { level: "blocked"; message: string };

/** Compare an estimate with the budget settings. "blocked" means the run could not even start its first call. */
export function judgeEstimate(e: RunEstimate, b: BudgetView): EstimateVerdict {
  const monthLeft = b.monthlyBudgetMicros > 0 ? Math.max(0, b.monthlyBudgetMicros - b.monthSpentMicros) : Number.POSITIVE_INFINITY;
  if (e.largestCallMicros > monthLeft) {
    return { level: "blocked", message: "This month’s AI budget does not have room for the largest call in this run. A Super Admin can raise it in AI & vault." };
  }
  if (b.perRunCapMicros > 0 && e.largestCallMicros > b.perRunCapMicros) {
    return { level: "blocked", message: "The per-run cost cap is lower than the largest single call in this run. A Super Admin can raise it in AI & vault." };
  }
  if (e.expectedMicros > monthLeft) return { level: "warn", message: "The expected cost is more than what is left of this month’s AI budget; the run will stop when the budget is reached." };
  if (b.perRunCapMicros > 0 && e.expectedMicros > b.perRunCapMicros) {
    return { level: "warn", message: "The expected cost is above the per-run cap, so the run may stop part-way. A manager can resume it with a fresh allowance." };
  }
  if (b.perRunCapMicros > 0 && e.worstMicros > b.perRunCapMicros) {
    return { level: "ok", message: "Expected cost is within the per-run cap. In the worst case the run stops at the cap and can be resumed by a manager." };
  }
  return { level: "ok", message: "Expected cost is within the per-run cap and this month’s budget." };
}

/** Typical output sizes (tokens, incl. thinking) observed for each step kind. */
export const TYPICAL_OUTPUT = {
  understanding: 11_000,
  questions: 3_500,
  blueprint: 3_000,
  outline: 4_000,
  section: 5_500,
  module: 13_000,
  consistency: 5_000,
  blindReader: 2_800,
  rewrite: 7_000,
  reader: 4_000,
} as const;

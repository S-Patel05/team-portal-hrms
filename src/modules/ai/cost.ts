/**
 * Pure cost calculation from ACTUAL provider usage (PITFALLS F5). Prices are integer
 * micro-dollars per 1M tokens. Thinking tokens are already part of output tokens (both
 * providers bill reasoning as output), so they are recorded but never double-charged.
 */
export interface NormalizedUsage {
  /** Uncached input tokens (after the last cache breakpoint). */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  /** Reasoning tokens, a subset of outputTokens. */
  thinkingTokens: number;
}

export interface PriceSnapshot {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWrite5mPerMTok: number;
  cacheWrite1hPerMTok: number;
}

export const ZERO_USAGE: NormalizedUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  thinkingTokens: 0,
};

/** Cost in micro-USD, rounded up so the ledger never under-reports spend. */
export function costMicros(usage: NormalizedUsage, price: PriceSnapshot): number {
  const raw =
    usage.inputTokens * price.inputPerMTok +
    usage.outputTokens * price.outputPerMTok +
    usage.cacheReadTokens * price.cacheReadPerMTok +
    usage.cacheWrite5mTokens * price.cacheWrite5mPerMTok +
    usage.cacheWrite1hTokens * price.cacheWrite1hPerMTok;
  return Math.ceil(raw / 1_000_000);
}

/** Worst-case cost of a call before it is made (input estimate + full output allowance). */
export function estimateCostMicros(inputTokens: number, maxOutputTokens: number, price: PriceSnapshot): number {
  return costMicros({ ...ZERO_USAGE, inputTokens, outputTokens: maxOutputTokens }, price);
}

/** Rough token estimate (≈4 characters per token) for pre-flight budget checks. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function addUsage(a: NormalizedUsage, b: NormalizedUsage): NormalizedUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWrite5mTokens: a.cacheWrite5mTokens + b.cacheWrite5mTokens,
    cacheWrite1hTokens: a.cacheWrite1hTokens + b.cacheWrite1hTokens,
    thinkingTokens: a.thinkingTokens + b.thinkingTokens,
  };
}

export type BudgetDecision =
  | { ok: true; warn: boolean }
  | { ok: false; reason: "monthly_budget" | "run_cap"; message: string };

/**
 * Decide whether a call may proceed (AIP-04). `estimate` is the worst-case cost of the
 * next call. Runs stop BEFORE a call that would cross a cap, not after.
 */
export function checkBudget(input: {
  monthSpent: number;
  monthlyBudget: number;
  runSpent: number;
  runCap: number;
  estimate: number;
  warnAtPercent: number;
}): BudgetDecision {
  const { monthSpent, monthlyBudget, runSpent, runCap, estimate, warnAtPercent } = input;
  if (monthlyBudget > 0 && monthSpent + estimate > monthlyBudget) {
    return { ok: false, reason: "monthly_budget", message: "This month’s AI budget is used up. A Super Admin can raise it in AI & vault." };
  }
  if (runCap > 0 && runSpent + estimate > runCap) {
    return { ok: false, reason: "run_cap", message: "This run reached its cost cap and stopped before the next AI call." };
  }
  const warn = monthlyBudget > 0 && ((monthSpent + estimate) / monthlyBudget) * 100 >= warnAtPercent;
  return { ok: true, warn };
}

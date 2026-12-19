/**
 * The credential chain's decision logic, kept pure so every rule is unit-tested without a
 * database or a provider: which credentials are eligible and in what order, which model a
 * credential runs for a task, how long a failed credential cools down, and the walk itself
 * (failover per error class, one same-credential retry when structured output does not
 * validate). `client.ts` supplies the side effects (vault, budget, usage, health updates).
 */
import { AiProviderError, FAILOVER_KINDS, TRANSIENT_KINDS, type AiErrorKind } from "./providers/types";
import { PROVIDER_DEFAULT_MODELS, PROVIDER_LABELS, credentialFamily, modelFamily, type AiCredentialType, type AiProviderName, type AiTaskKey, type CredentialModelMap } from "./types";

export interface ChainCredential {
  /** Null only for a legacy single provider key used while the chain is empty. */
  id: string | null;
  type: AiCredentialType;
  label: string;
  priority: number;
  enabled: boolean;
  needsAttention: boolean;
  coolingUntil: Date | null;
  modelMap: CredentialModelMap;
  defaultModel: string | null;
  monthlyCapMicros: number;
  secretId: string;
  baseUrl: string | null;
  authHeader: string | null;
}

export interface ChainTask {
  taskKey: AiTaskKey | "chain_test";
  provider: AiProviderName;
  model: string;
}

export type SkipReason = "paused" | "needs_attention" | "cooling" | "cap";

export interface ChainAttemptRecord {
  credentialId: string | null;
  label: string;
  provider: AiProviderName;
  model: string;
  /** "ok" | an error kind | "invalid_output" | "skipped:<reason>". */
  outcome: string;
  message: string;
}

/**
 * The model a credential runs for a task: its explicit per-task mapping (the reader follows
 * analysis), else the task's own model when the credential speaks that provider, else the
 * credential's default model, else the provider's default.
 */
export function credentialModelFor(cred: Pick<ChainCredential, "type" | "modelMap" | "defaultModel">, task: ChainTask): string {
  const map = cred.modelMap ?? {};
  const mapped = task.taskKey === "chain_test" ? map.analysis : (map[task.taskKey] ?? (task.taskKey === "reader" ? map.analysis : undefined));
  if (mapped?.trim()) return mapped.trim();
  const family = credentialFamily(cred.type);
  const taskFamily = modelFamily(task.model) ?? task.provider;
  if (taskFamily === family) return task.model;
  return cred.defaultModel?.trim() || PROVIDER_DEFAULT_MODELS[family];
}

/** Order the chain and set aside the credentials that cannot be tried right now. */
export function planChain(creds: readonly ChainCredential[], now = new Date()): { usable: ChainCredential[]; skipped: { cred: ChainCredential; reason: SkipReason; until?: Date }[] } {
  const ordered = [...creds].sort((a, b) => a.priority - b.priority);
  const usable: ChainCredential[] = [];
  const skipped: { cred: ChainCredential; reason: SkipReason; until?: Date }[] = [];
  for (const c of ordered) {
    if (!c.enabled) skipped.push({ cred: c, reason: "paused" });
    else if (c.needsAttention) skipped.push({ cred: c, reason: "needs_attention" });
    else if (c.coolingUntil && c.coolingUntil.getTime() > now.getTime()) skipped.push({ cred: c, reason: "cooling", until: c.coolingUntil });
    else usable.push(c);
  }
  return { usable, skipped };
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * How long a credential sits out after a failure (null: no cool-down). Retry-After wins when the
 * provider sent one; a key that is out of credit waits an hour before it is tried again.
 */
export function cooldownMs(kind: AiErrorKind, retryAfterMs?: number): number | null {
  const ra = retryAfterMs !== undefined && retryAfterMs > 0 ? Math.max(retryAfterMs, 5 * SECOND) : undefined;
  switch (kind) {
    case "rate_limited":
      return ra ?? MINUTE;
    case "overloaded":
    case "server_error":
      return ra ?? 30 * SECOND;
    case "connection":
      return 15 * SECOND;
    case "insufficient_credit":
      return ra ?? 60 * MINUTE;
    default:
      return null;
  }
}

/** Raised by an attempt to skip a credential without calling it (its monthly cap is reached). */
export class CredentialSkip extends Error {
  constructor(
    readonly reason: SkipReason,
    message: string,
  ) {
    super(message);
    this.name = "CredentialSkip";
  }
}

/** Raised when the structured output of the last credential still did not validate. */
export class ChainOutputError extends AiProviderError {
  constructor(message: string) {
    super(message, false, undefined, "other");
    this.name = "StructuredOutputError";
  }
}

/** Every credential failed or was skipped. Retryable when waiting can help (cool-downs, transient errors). */
export class ChainExhaustedError extends AiProviderError {
  constructor(
    message: string,
    retryable: boolean,
    kind: AiErrorKind,
    retryAfterMs: number | undefined,
    readonly attempts: ChainAttemptRecord[],
  ) {
    super(message, retryable, undefined, kind, retryAfterMs);
    this.name = "AiProviderError";
  }
}

/** "ok": accept. "retry": malformed / schema mismatch, retry once on this credential then fail over. "stop": final (e.g. refusal). */
export type Verdict = "ok" | "retry" | "stop";

export interface ChainDeps<R> {
  attempt(cred: ChainCredential, model: string): Promise<R>;
  validate?(result: R): Verdict;
  onFailure?(cred: ChainCredential, model: string, err: AiProviderError): Promise<void>;
  onSuccess?(cred: ChainCredential, model: string, result: R): Promise<void>;
}

export interface ChainOutcome<R> {
  result: R;
  credential: ChainCredential;
  model: string;
  attempts: ChainAttemptRecord[];
  /** Set when the answer came from another provider or model than the task asked for. */
  note: string | null;
}

const SKIP_TEXT: Record<SkipReason, string> = {
  paused: "Paused by an admin.",
  needs_attention: "Needs attention: its key was rejected.",
  cooling: "Cooling down after a limit or error.",
  cap: "Its monthly cap is reached.",
};

export function chainNote(task: ChainTask, cred: ChainCredential, model: string): string | null {
  const family = credentialFamily(cred.type);
  if (family === task.provider && model === task.model) return null;
  return `Answered by ${PROVIDER_LABELS[family]} ${model} (credential “${cred.label}”) instead of ${PROVIDER_LABELS[task.provider]} ${task.model}.`;
}

/**
 * Walk the chain: try each usable credential in priority order; fail over on the classes in
 * FAILOVER_KINDS (after `onFailure` records cool-down / needs-attention); stop at once on any other
 * error (a bad request, a safety block, a budget stop, a cancellation would fail everywhere). A
 * result the validator rejects is retried once on the same credential, then the chain moves on.
 */
export async function runChain<R>(creds: readonly ChainCredential[], task: ChainTask, deps: ChainDeps<R>, now = new Date()): Promise<ChainOutcome<R>> {
  const { usable, skipped } = planChain(creds, now);
  const attempts: ChainAttemptRecord[] = skipped.map((s) => ({
    credentialId: s.cred.id,
    label: s.cred.label,
    provider: credentialFamily(s.cred.type),
    model: credentialModelFor(s.cred, task),
    outcome: `skipped:${s.reason}`,
    message: SKIP_TEXT[s.reason],
  }));
  let transient = skipped.some((s) => s.reason === "cooling");
  let soonest = skipped.filter((s) => s.until).reduce<number | undefined>((m, s) => Math.min(m ?? Infinity, s.until!.getTime() - now.getTime()), undefined);
  let lastKind: AiErrorKind = "other";
  let invalidOutput = false;

  for (const cred of usable) {
    const model = credentialModelFor(cred, task);
    const provider = credentialFamily(cred.type);
    const record = (outcome: string, message: string) => attempts.push({ credentialId: cred.id, label: cred.label, provider, model, outcome, message });
    let tries = 0;
    while (tries < 2) {
      tries++;
      let result: R;
      try {
        result = await deps.attempt(cred, model);
      } catch (err) {
        if (err instanceof CredentialSkip) {
          record(`skipped:${err.reason}`, err.message);
          break;
        }
        if (err instanceof AiProviderError && FAILOVER_KINDS.has(err.kind)) {
          record(err.kind, err.message);
          lastKind = err.kind;
          if (TRANSIENT_KINDS.has(err.kind) || err.kind === "insufficient_credit") {
            transient ||= TRANSIENT_KINDS.has(err.kind);
            const cd = cooldownMs(err.kind, err.retryAfterMs);
            if (cd !== null && TRANSIENT_KINDS.has(err.kind)) soonest = Math.min(soonest ?? Infinity, cd);
          }
          await deps.onFailure?.(cred, model, err);
          break;
        }
        throw err;
      }
      const verdict = deps.validate ? deps.validate(result) : "ok";
      if (verdict === "retry") {
        record("invalid_output", tries === 1 ? "The answer did not match the expected structure; asking this credential once more." : "The answer still did not match the expected structure; moving on.");
        invalidOutput = true;
        continue;
      }
      record("ok", "Answered.");
      await deps.onSuccess?.(cred, model, result);
      return { result, credential: cred, model, attempts, note: chainNote(task, cred, model) };
    }
  }

  if (invalidOutput && !transient) throw new ChainOutputError("The model’s output did not match the expected schema.");
  if (usable.length === 0 && attempts.length === 0) throw new ChainExhaustedError("No AI credential is enabled. A Super Admin can add or resume one in Admin → AI.", false, "other", undefined, attempts);
  const summary = attempts.map((a) => `${a.label}: ${a.message}`).join(" ");
  const message = transient
    ? `Every AI credential is busy or cooling down right now; the step will be retried. ${summary}`.trim()
    : `No AI credential could answer. ${summary} A Super Admin can check the credentials in Admin → AI.`;
  throw new ChainExhaustedError(message.slice(0, 900), transient, transient ? "rate_limited" : lastKind, Number.isFinite(soonest) ? soonest : undefined, attempts);
}

import "server-only";
import type { DbOrTx } from "@/platform/db/client";
import type { ProjectRow } from "@/modules/clients/schema";
import type { AiCallResult, AiRequest } from "@/modules/ai/client";
import type { AiTaskKey } from "@/modules/ai/types";
import type { RunRow, StepRow } from "../schema";

/**
 * Run kinds: each kind executes its steps in the worker. Modules register kinds from
 * their `jobs.ts` (loaded by the worker), e.g. `registerRunKind(myKind)`. Wave-2 modules
 * (generation, demos) add their own kinds the same way.
 */
export interface StepContext {
  run: RunRow;
  step: StepRow;
  project: ProjectRow;
  /** Aborted when the run is cancelled or the worker shuts down. */
  signal: AbortSignal;
  /** Metered AI call bound to this run/step/project/requester with the per-run cap applied. */
  ai: (taskKey: AiTaskKey, req: AiRequest) => Promise<AiCallResult>;
  /** Stream model text to watchers (coalesced into ~250 ms "delta" events). */
  delta: (text: string) => void;
  /** A short progress note shown on the run view ("Reading page 3 of 12"). */
  note: (text: string) => Promise<void>;
  /** Outputs of completed parent/earlier steps by key. */
  outputs: Record<string, Record<string, unknown> | null>;
}

export interface RunKind {
  kind: string;
  label: string;
  /** Execute one step; return its JSON output (persisted with the step). */
  execute: (stepKey: string, ctx: StepContext) => Promise<Record<string, unknown>>;
  /** Called in the transaction that marks the run succeeded. */
  onSucceeded?: (tx: DbOrTx, run: RunRow, outputs: Record<string, Record<string, unknown> | null>) => Promise<Record<string, unknown> | void>;
  /** Called when the run fails, is cancelled, or stops at a cost cap. */
  onStopped?: (tx: DbOrTx, run: RunRow, status: "failed" | "cancelled" | "stopped_budget", message: string) => Promise<void>;
  /** Notify the requester when the run finishes (default true; chat replies opt out). */
  notifyOnFinish?: boolean;
}

const kinds = new Map<string, RunKind>();

export function registerRunKind(kind: RunKind) {
  kinds.set(kind.kind, kind);
}

export function getRunKind(kind: string): RunKind {
  const k = kinds.get(kind);
  if (!k) throw new Error(`No run kind registered named "${kind}"`);
  return k;
}

export function registeredRunKinds(): string[] {
  return [...kinds.keys()];
}

/**
 * FakeProvider outputs for generation steps (AI_PROVIDER=fake), so the whole pipeline is
 * demonstrable without an API key:
 *  - the sample project (BWY-01, Bluewater Yacht Services) replays hand-written fixtures
 *    in `fixtures/bluewater/` that read like a real model's output;
 *  - any other project gets a deterministic draft built by `model/heuristics.ts` from the
 *    project's own digests and register, so every step completes with grounded content.
 * These functions only run when the fake provider is active (`GenerateRequest.fake`).
 */
import { createHash } from "node:crypto";
import { fakeFromSchema } from "@/modules/ai/providers/fake";
import type { GenerateRequest } from "@/modules/ai/providers/types";
import { BLUEWATER_FIXTURES, BLUEWATER_PROJECT_CODE } from "./fixtures/bluewater";

export type FixtureKey =
  | "understanding"
  | "questions"
  | "blueprint"
  | "outline"
  | `section:${string}`
  | "consistency"
  | `blind:${string}:${"developer" | "estimator"}`
  | "rewrite";

const registry = new Map<string, Partial<Record<string, unknown>>>([[BLUEWATER_PROJECT_CODE, BLUEWATER_FIXTURES]]);

export function hasFixture(projectCode: string, key: FixtureKey): boolean {
  return registry.get(projectCode)?.[key] !== undefined;
}

function stripNotes(v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v) && "_note" in v) {
    const { _note: _drop, ...rest } = v as Record<string, unknown>;
    return rest;
  }
  return v;
}

/**
 * `GenerateRequest.fake` for a step: fixture JSON for the sample project, else the
 * heuristic output (if given), else a schema-shaped placeholder.
 */
export function fakeFor(projectCode: string, key: FixtureKey, schema: Record<string, unknown>, heuristic?: () => unknown): (req: GenerateRequest) => string {
  return (req) => {
    const hit = registry.get(projectCode)?.[key];
    if (hit !== undefined) return JSON.stringify(stripNotes(hit));
    if (heuristic) return JSON.stringify(heuristic());
    const seed = createHash("sha256").update(key).update(JSON.stringify(req.messages)).digest("hex");
    return JSON.stringify(fakeFromSchema(schema, seed));
  };
}

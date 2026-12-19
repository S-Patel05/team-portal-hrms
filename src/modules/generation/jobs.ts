import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { registerRunKind } from "@/modules/engine/kinds/registry";
import { generationRunKinds } from "./server/kinds";

// Generation runs execute on the ENGINE run/step ledger (engine.advance-run / engine.run-step jobs).
for (const kind of generationRunKinds) registerRunKind(kind);

/** Module "generation" background jobs + outbox event subscribers (registered by the worker). Owner: GENERATION. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];

import { defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { ADVANCE_RUN_JOB, RUN_STEP_JOB } from "./runs";
import { advanceRun, runStep, sweepRuns } from "./runner";
import { registerRunKind } from "./kinds/registry";
import { sourceDigestKind } from "./kinds/source-digest";
import { chatReplyKind } from "./kinds/chat-reply";
import { intakeBriefKind } from "./kinds/intake-brief";

registerRunKind(sourceDigestKind);
registerRunKind(chatReplyKind);
registerRunKind(intakeBriefKind);

/** Module "engine" background jobs: the durable run/step ledger (ENG-08). Owner: ENGINE. */
export const jobs: JobDefinition[] = [
  defineJob<{ runId: string }>({
    name: ADVANCE_RUN_JOB,
    handler: async ({ runId }) => advanceRun(runId),
    retryLimit: 5,
    retryDelaySeconds: 5,
    concurrency: 4,
  }),
  defineJob<{ runId: string; stepKey: string }>({
    name: RUN_STEP_JOB,
    policy: "short", // keyed <run>:<step> (sweeps add a minute bucket)
    handler: async ({ runId, stepKey }) => runStep(runId, stepKey),
    retryLimit: 3,
    retryDelaySeconds: 20,
    // Long AI calls stream for minutes; the sweeper re-queues steps whose worker died.
    expireInSeconds: 30 * 60,
    concurrency: 4,
  }),
  defineJob({
    name: "engine.sweep-runs",
    handler: async () => {
      await sweepRuns();
    },
    schedule: { cron: "* * * * *" },
    retryLimit: 0,
  }),
] as JobDefinition[];

export const subscribers: EventSubscriber[] = [];

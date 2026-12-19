import { defineJob, type EventSubscriber, type JobDefinition } from "@/platform/jobs/types";
import { TEST_CHAIN_JOB, TEST_CREDENTIAL_JOB } from "./credentials";
import { testChain, testCredential } from "./chain-tests";

/** Module "ai" background jobs + outbox event subscribers (registered by the worker). Owner: ENGINE. */
export const jobs: JobDefinition[] = [
  defineJob<{ credentialId: string }>({ name: TEST_CREDENTIAL_JOB, handler: async ({ credentialId }) => testCredential(credentialId), retryLimit: 0 }),
  defineJob<{ checkId: string }>({ name: TEST_CHAIN_JOB, handler: async ({ checkId }) => testChain(checkId), retryLimit: 0 }),
] as JobDefinition[];
export const subscribers: EventSubscriber[] = [];

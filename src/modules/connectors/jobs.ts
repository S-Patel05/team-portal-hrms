import type { EventSubscriber, JobDefinition } from "@/platform/jobs/types";
import { registerRunKind } from "@/modules/engine/kinds/registry";
import { connectorProbeKind } from "./probe";

// Probes run as durable engine runs (connector_probe kind) on the engine's step queue.
registerRunKind(connectorProbeKind);

/** Module "connectors" background jobs + outbox event subscribers (registered by the worker). Owner: ENGINE. */
export const jobs: JobDefinition[] = [];
export const subscribers: EventSubscriber[] = [];

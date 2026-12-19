/** Client-safe labels for clients and projects. Owner: ENGINE. */
import type { ProjectStatus, ProjectType } from "./schema";

export const PROJECT_TYPES = ["new_build", "update_existing", "integration"] as const satisfies readonly ProjectType[];
export const PROJECT_STATUSES = ["intake", "discovery", "specification", "proposal", "delivery", "on_hold", "closed"] as const satisfies readonly ProjectStatus[];

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  new_build: "New custom build",
  update_existing: "Update to existing system",
  integration: "Integration",
};

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  intake: "Intake",
  discovery: "Discovery",
  specification: "Specification",
  proposal: "Proposal",
  delivery: "Delivery",
  on_hold: "On hold",
  closed: "Closed",
};

/**
 * Stage tones (DIRECTION-V3 §4.4): always with an icon and the word. Purple is for AI only, so a stage
 * never uses it: early stages are neutral, work in progress is blue, waiting on the client is golden.
 */
export const PROJECT_STATUS_TONES: Record<ProjectStatus, "neutral" | "info" | "success" | "warning" | "muted"> = {
  intake: "neutral",
  discovery: "info",
  specification: "info",
  proposal: "warning",
  delivery: "success",
  on_hold: "muted",
  closed: "muted",
};

/** The commercial path a project walks, for the stage route line. On hold and Closed sit outside it. */
export const PROJECT_STAGE_PATH = ["intake", "discovery", "specification", "proposal", "delivery"] as const satisfies readonly ProjectStatus[];

/** One plain line per stage: what is happening while a project sits there. */
export const PROJECT_STATUS_HINTS: Record<ProjectStatus, string> = {
  intake: "Collecting what the client has sent.",
  discovery: "Learning how the client works today.",
  specification: "Writing down what we will build.",
  proposal: "The client is deciding on our offer.",
  delivery: "We won it and are building it.",
  on_hold: "Paused for now.",
  closed: "Finished or no longer going ahead.",
};

export const CLIENT_STATUS_LABELS = { prospect: "Prospect", active: "Active", archived: "Archived" } as const;

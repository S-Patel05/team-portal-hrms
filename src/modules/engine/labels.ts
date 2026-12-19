/** Client-safe engine labels. Owner: ENGINE. */
import type { RunStatus } from "./schema";

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  queued: "Waiting to start",
  running: "Running",
  waiting_input: "Waiting for input",
  succeeded: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
  stopped_budget: "Stopped at cost limit",
};

export const RUN_STATUS_TONES: Record<RunStatus, "neutral" | "info" | "success" | "danger" | "warning" | "muted" | "signal"> = {
  queued: "neutral",
  running: "info",
  waiting_input: "signal",
  succeeded: "success",
  failed: "danger",
  cancelled: "muted",
  stopped_budget: "warning",
};

export const RUN_KIND_LABELS: Record<string, string> = {
  chat_reply: "Chat reply",
  source_digest: "Reading a file",
  intake_brief: "Intake brief",
  connector_probe: "Connected system check",
  gen_elicit: "Analysis round",
  gen_blueprint: "Build Blueprint",
  gen_spec: "Writing the specification",
  gen_review: "Specification check",
  gen_rewrite: "Section rewrite",
  proposal_draft: "Document text draft",
  proposal_names: "Version names",
};

export const SOURCE_STATUS_LABELS = {
  pending: "Waiting to be read",
  processing: "Reading",
  ready: "Ready",
  failed: "Failed",
} as const;

export const TERMINAL_STATUSES: readonly RunStatus[] = ["succeeded", "failed", "cancelled", "stopped_budget"];

export const SOURCE_ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.vtt,.srt";

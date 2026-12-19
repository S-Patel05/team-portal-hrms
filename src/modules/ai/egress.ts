import "server-only";
import { logger } from "@/platform/logger";
import type { AiContentPart, AiMessage, AiSystemPart } from "./providers/types";

/**
 * AI egress guard (BUILD-CONTRACT §9, PROP-04, kits README §1). Every project-scoped model
 * call (engine chat, intake brief, source digest, every generation step, proposal drafts,
 * demos) passes through `callAi`, which runs this check on the assembled prompt (system
 * blocks and text message parts) BEFORE any budget is reserved or anything leaves the
 * process. A staff legal name or a stored price for the project refuses the call with a
 * user-facing message; the matched value is never logged or shown.
 */
export class AiEgressBlockedError extends Error {
  readonly reason: "legal_name" | "pricing";
  constructor(reason: "legal_name" | "pricing") {
    super(
      reason === "legal_name"
        ? "This request contains a staff member’s legal name. Material sent to the AI uses work names only: replace it with the work name and try again."
        : "This request contains a stored proposal price. Prices never go to the AI: remove the amount from the project notes, summary, proposal text or message and try again.",
    );
    // `userSafeError` (engine runner) shows UserFacingError messages as they are; never retried.
    this.name = "UserFacingError";
    this.reason = reason;
  }
}

function partText(p: AiContentPart): string {
  return p.type === "text" ? p.text : "";
}

/** The plain text of a prompt: system blocks + every text part of every message. Pure. */
export function promptText(req: { system: readonly AiSystemPart[]; messages: readonly AiMessage[] }): string {
  const parts = [...req.system.map((s) => s.text)];
  for (const m of req.messages) parts.push(typeof m.content === "string" ? m.content : m.content.map(partText).join("\n"));
  return parts.join("\n\n");
}

/** Throws `AiEgressBlockedError` when the prompt for `projectId` carries a legal name or a stored price. */
export async function assertAiEgressSafe(ctx: { projectId?: string | null; taskKey: string; runId?: string | null }, req: { system: readonly AiSystemPart[]; messages: readonly AiMessage[] }): Promise<void> {
  const text = promptText(req);
  if (!text.trim()) return;
  const { findLegalNames, legalNameNeedles } = await import("@/modules/org/legal-name");
  if (findLegalNames(text, await legalNameNeedles()).length) {
    logger.warn({ projectId: ctx.projectId ?? null, taskKey: ctx.taskKey, runId: ctx.runId ?? null }, "AI call refused: legal name in prompt");
    throw new AiEgressBlockedError("legal_name");
  }
  if (!ctx.projectId) return;
  const { pricingNeedlesForProject } = await import("@/modules/exports/commercial");
  const { findNeedles } = await import("@/modules/exports/canary");
  if (findNeedles(text, await pricingNeedlesForProject(ctx.projectId)).length) {
    logger.warn({ projectId: ctx.projectId, taskKey: ctx.taskKey, runId: ctx.runId ?? null }, "AI call refused: stored price in prompt");
    throw new AiEgressBlockedError("pricing");
  }
}

/**
 * Save-time twin of the egress guard for team-written free text that is shown to people
 * without pricing access and is sent to the AI (project summary, generation team notes,
 * proposal titles, option names, taglines and summaries, narrative sections). Refuses the
 * save with a field error when the text carries a staff legal name or one of the project's
 * stored prices. `fields` maps a form field name to its text.
 */
export async function assertTeamTextClean(projectId: string | null, fields: Record<string, string | null | undefined>): Promise<void> {
  const entries = Object.entries(fields).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].trim() !== "");
  if (entries.length === 0) return;
  const { DomainError } = await import("@/platform/errors");
  const { findLegalNames, legalNameNeedles } = await import("@/modules/org/legal-name");
  const names = await legalNameNeedles();
  for (const [field, text] of entries) {
    if (findLegalNames(text, names).length) {
      throw new DomainError("Use the person’s work name here. Legal names stay in payroll and HR records.", { [field]: ["Contains a legal name: use the work name"] });
    }
  }
  if (!projectId) return;
  const { pricingNeedlesForProject } = await import("@/modules/exports/commercial");
  const { findNeedles } = await import("@/modules/exports/canary");
  const needles = await pricingNeedlesForProject(projectId);
  if (needles.length === 0) return;
  for (const [field, text] of entries) {
    if (findNeedles(text, needles).length) {
      throw new DomainError("Prices stay on the pricing page. Remove the amount: this text is shown to people without pricing access and sent to the AI.", {
        [field]: ["Contains a stored price"],
      });
    }
  }
}

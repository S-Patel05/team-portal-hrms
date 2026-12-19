import "server-only";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { publish } from "@/platform/realtime/publish";
import { engineRuns } from "../schema";
import { eq } from "drizzle-orm";
import { sanitizeModelText, type DigestForContext } from "../quarantine";
import { projectChannel } from "../runs";
import { UserFacingError } from "../runner";
import type { IntakeBrief } from "../sources";
import { ENGINE_CHAT_SYSTEM, projectContextText } from "./chat-reply";
import { readSource, saveDigest } from "./source-digest";
import type { RunKind } from "./registry";

export const BRIEF_PROMPT_VERSION = "intake-brief-v1";

const list = { type: "array", items: { type: "string" } } as const;
export const INTAKE_BRIEF_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["overview", "goals", "stakeholders", "currentSystems", "constraints", "openQuestions", "suggestedNextStep"],
  properties: {
    overview: { type: "string", description: "One paragraph: who the client is and what they are trying to fix." },
    goals: { ...list, description: "Business outcomes the client stated, each ending with (source: title)." },
    stakeholders: { ...list, description: "People/roles involved and how they use the current process." },
    currentSystems: { ...list, description: "Tools and systems in use today (candidates to keep or connect)." },
    constraints: { ...list, description: "Deadlines, budget signals, compliance, technical limits." },
    openQuestions: { ...list, description: "The most important gaps to resolve with the client next." },
    suggestedNextStep: { type: "string", description: "One concrete next step for the company." },
  },
} as const;

const s = (max: number) => z.string().transform((v) => sanitizeModelText(v).slice(0, max));
const briefValidator = z.object({
  overview: s(2000),
  goals: z.array(s(400)).max(30),
  stakeholders: z.array(s(400)).max(30),
  currentSystems: z.array(s(400)).max(30),
  constraints: z.array(s(400)).max(30),
  openQuestions: z.array(s(400)).max(30),
  suggestedNextStep: s(600),
});

function fakeBrief(projectName: string, digests: DigestForContext[]): IntakeBrief {
  const facts = digests.flatMap((d) => d.digest.facts.map((f) => ({ ...f, title: d.title })));
  const pick = (kinds: string[], n = 6) =>
    facts
      .filter((f) => kinds.includes(f.kind))
      .slice(0, n)
      .map((f) => `${f.statement} (source: "${f.title}")`);
  return {
    overview: `${projectName}: ${digests.map((d) => d.digest.summary).join(" ").slice(0, 700)}`,
    goals: pick(["goal", "requirement"]),
    stakeholders: pick(["actor"]),
    currentSystems: pick(["integration", "data"]),
    constraints: pick(["constraint", "risk"]),
    openQuestions: digests.flatMap((d) => d.digest.openQuestions).slice(0, 8),
    suggestedNextStep: "Review the open questions with the client in a short follow-up call, then confirm what to keep and what to connect before any build is scoped.",
  };
}

export const intakeBriefKind: RunKind = {
  kind: "intake_brief",
  label: "Intake brief",
  async execute(stepKey, ctx) {
    if (stepKey.startsWith("read:")) {
      const sourceId = stepKey.slice(5);
      const { digest, model } = await readSource(ctx, sourceId);
      await saveDigest(ctx.project.id, sourceId, digest, model);
      return { facts: digest.facts.length, model };
    }
    if (stepKey === "brief") {
      const { text: context, digests } = await projectContextText(ctx);
      if (digests.length === 0) throw new UserFacingError("None of the sources could be read, so there is nothing to summarise yet.");
      await ctx.note(`Synthesising ${digests.length} source${digests.length === 1 ? "" : "s"}`);
      const result = await ctx.ai("analysis", {
        system: [
          { text: ENGINE_CHAT_SYSTEM, cache: "1h" },
          { text: context, cache: "5m" },
        ],
        messages: [
          {
            role: "user",
            content:
              "Write the company's internal intake brief for this project from the source digests. Only include what the sources support; cite the source title on each goal, system and constraint. Put anything uncertain into openQuestions.",
          },
        ],
        jsonSchema: { name: "intake_brief", schema: INTAKE_BRIEF_JSON_SCHEMA as unknown as Record<string, unknown> },
        onText: (d) => ctx.delta(d),
        fake: () => JSON.stringify(fakeBrief(ctx.project.name, digests)),
      });
      if (result.stopReason === "refusal") throw new UserFacingError("The model declined to write this brief.");
      let parsed: unknown;
      try {
        parsed = JSON.parse(result.text);
      } catch {
        throw new UserFacingError("The model returned a malformed brief.");
      }
      const checked = briefValidator.safeParse(parsed);
      if (!checked.success) throw new UserFacingError("The brief did not match the expected structure.");
      return { brief: checked.data, sources: digests.map((d) => d.sourceId), model: result.model, promptVersion: BRIEF_PROMPT_VERSION };
    }
    throw new Error(`Unknown step ${stepKey}`);
  },
  async onSucceeded(tx, run, outputs) {
    const out = outputs.brief;
    await publish(tx, projectChannel(run.projectId), { type: "brief.changed" });
    return out ? { brief: out.brief, sources: out.sources } : undefined;
  },
};

/** Used by tests: read back a run's stored brief. */
export async function storedBrief(runId: string) {
  const [r] = await db.select({ result: engineRuns.result }).from(engineRuns).where(eq(engineRuns.id, runId));
  return (r?.result?.brief as IntakeBrief | undefined) ?? null;
}

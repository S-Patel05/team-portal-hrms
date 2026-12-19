/**
 * Step prompts. System texts are the kit's, verbatim (`kit-text.ts`, byte-stable, cached 1h);
 * the user turns below follow the kit's user templates (volatile, never cached). Version
 * strings come from `model/schemas.ts` GEN_PROMPT_VERSIONS and are stored on every engine
 * step together with GEN_BASE_VERSION. See ./README.md for the change procedure.
 */
import docOutlines from "../doc-outlines.json";
import { GEN_PROMPT_VERSIONS, type GenStepKind } from "../model/schemas";
import { sectionGuide, type DocOutlinesLike } from "../model/context";
import { GEN_BASE_VERSION } from "./base";
import { GEN_FIELD_HINTS, REWRITE_RULES } from "./kit-text";

export { BLIND_READER_SYSTEM, BLUEPRINT_SYSTEM, CONSISTENCY_SYSTEM, OUTLINE_SYSTEM, QUESTIONS_SYSTEM, SECTION_SYSTEM, UNDERSTANDING_SYSTEM } from "./kit-text";

export function promptVersion(kind: GenStepKind): string {
  return kind === "blindReader" ? GEN_PROMPT_VERSIONS.blindReader : `${GEN_PROMPT_VERSIONS[kind]}+${GEN_BASE_VERSION}`;
}

/** Max output tokens per step kind (thinking counts toward the limit; a max_tokens stop retries once at 64K). */
export const MAX_OUTPUT: Record<GenStepKind, number> = {
  understanding: 32_000,
  questions: 16_000,
  blueprint: 16_000,
  outline: 16_000,
  section: 32_000,
  rewrite: 32_000,
  consistency: 32_000,
  blindReader: 16_000,
};

export function understandingUser(a: { projectName: string; evidence: number; sources: number; answers: number; hasPrevious: boolean }): string {
  return [
    `Build the structured project understanding for ${a.projectName} from the evidence index.`,
    `There are ${a.evidence} evidence entries from ${a.sources} sources and ${a.answers} recorded answers.`,
    a.hasPrevious ? "A previous understanding exists (in untrusted_understanding). Keep its ids for items that still exist so the question register stays linked; add new ids after the highest existing one." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function questionsUser(a: { projectName: string; topAreas: { area: string; ambiguity: number }[] }): string {
  const areas = a.topAreas.length ? a.topAreas.map((x) => `${x.area} (ambiguity ${x.ambiguity})`).join(", ") : "none scored yet";
  return [`Propose clarifying questions for ${a.projectName}.`, `Areas with the highest ambiguity right now: ${areas}.`, "Questions already in the register are in untrusted_question_register; do not repeat their topics."].join("\n");
}

export function blueprintUser(a: { clientName: string; projectName: string; hasTeamNotes: boolean }): string {
  return [`Write the Build Blueprint for ${a.clientName} (${a.projectName}).`, a.hasTeamNotes ? "Notes from the Blueprint session are in team_notes." : ""].filter(Boolean).join("\n");
}

export function outlineUser(a: { projectName: string; modules: { code: string; name: string; classification: string }[] }): string {
  return [
    `Plan the specification for ${a.projectName}. Confirmed modules: ${a.modules.map((m) => `${m.code} ${m.name} (${m.classification})`).join(", ")}.`,
    "The document code for requirement keys should be 2-6 uppercase letters based on the client or project name.",
  ].join("\n");
}

const OUTLINES = docOutlines as unknown as DocOutlinesLike;

export function sectionUser(a: {
  sectionKey: string;
  sectionTitle: string;
  brief: string;
  evidenceIds: string[];
  module?: { code: string; name: string; classification: string; priority: string; dependsOn: string[] } | null;
}): string {
  const lines = [
    `Write section: ${a.sectionKey}`,
    `Title: ${a.sectionTitle}`,
    `Brief from the outline: ${a.brief || "Cover this section from the understanding."}`,
    `Relevant evidence ids: ${a.evidenceIds.join(", ")}`,
  ];
  if (a.module) {
    lines.push(
      `Module: ${a.module.code} · ${a.module.name} · classification ${a.module.classification} · priority ${a.module.priority} · depends on ${a.module.dependsOn.join(", ")}`,
      `Use localIds ${a.module.code}-R1, ${a.module.code}-S1, ${a.module.code}-N1 and so on.`,
    );
  }
  lines.push("", "Section guide:", sectionGuide(a.module ? "module" : a.sectionKey, OUTLINES, GEN_FIELD_HINTS));
  return lines.join("\n");
}

export function rewriteUser(a: { sectionKey: string; sectionTitle: string; actorName: string; instruction: string; currentSection: string }): string {
  return `Rewrite section: ${a.sectionKey} ("${a.sectionTitle}")

Instruction from ${a.actorName} (team, trusted):
<team_instruction>
${a.instruction}
</team_instruction>

The section as it stands, one block per line with its anchor:
<current_section>
${a.currentSection}
</current_section>

Rewrite rules
${REWRITE_RULES}`;
}

export function consistencyUser(a: { projectName: string; specText: string; alreadyFound: string }): string {
  return `<spec>
${a.specText}
</spec>

<already_found>
${a.alreadyFound}
</already_found>

Review the spec for ${a.projectName}.`;
}

export const BLIND_PERSONAS = ["developer", "estimator"] as const;
export type BlindPersona = (typeof BLIND_PERSONAS)[number];

export function blindReaderUser(a: { persona: BlindPersona; moduleCode: string; moduleName: string }): string {
  return [
    `Persona: ${a.persona === "developer" ? "You are the developer who will build this module next week." : "You are the estimator who must size this module in days before the contract is signed."}`,
    `Module to review: ${a.moduleCode} (${a.moduleName}). List your guesses.`,
  ].join("\n");
}

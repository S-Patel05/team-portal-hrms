/**
 * GENERATION KIT: model-facing schemas for every AI step of the Requirements Engine.
 *
 * Copy to `src/modules/generation/model/schemas.ts`. CLIENT-SAFE and pure (zod only).
 *
 * Rules these schemas follow (Anthropic structured outputs, `output_config.format`):
 *  - Flat: no recursion, no `$ref`, no `anyOf`/`oneOf`, no nullable unions. Absent values are
 *    "" / [] / the enum value "none", so EVERY property is required. That keeps us at
 *    0 optional parameters and 0 union-typed parameters (API limits: 24 and 16 per request).
 *  - No numeric/string-length constraints in the schema (the API rejects them); limits are
 *    enforced after parsing by `cleanModelOutput` (clip + sanitize) and the zod shape check.
 *  - No property asks for "reasoning"/"thinking"/"step by step" (those can trigger a
 *    `reasoning_extraction` refusal on Opus 5.5). Short `why`/`rationale` fields only.
 *  - Enum values are lower_snake ASCII and never differ only by case (the API does not
 *    guarantee enum casing); `normalizeEnums` lower-cases before validation anyway.
 *  - One schema per step kind, except sections: `SectionDraftSchema` (102 properties, 17 enums) is
 *    the largest grammar we send, so it is split into two families (`ModuleSectionSchema` for
 *    module:<CODE> sections and their rewrites, `NarrativeSectionSchema` for every other section)
 *    to stay well inside the API's grammar-size limits (`schemaComplexity`, tested). Every call of
 *    one family shares one `output_config.format` (changing it breaks the prompt cache), and the
 *    parsed draft is widened back to `SectionDraft` (`fillSectionDraft`).
 */
import { z } from "zod";

// ------------------------------------------------------------------ versions

/** Bump when a prompt or schema changes; stored on every step (engine_steps.prompt_version). */
export const GEN_PROMPT_VERSIONS = {
  understanding: "gen-understanding-v1",
  questions: "gen-questions-v1",
  blueprint: "gen-blueprint-v2",
  outline: "gen-outline-v1",
  section: "gen-section-v2",
  consistency: "gen-consistency-v1",
  blindReader: "gen-blind-reader-v1",
  rewrite: "gen-rewrite-v2",
} as const;
export type GenStepKind = keyof typeof GEN_PROMPT_VERSIONS;

// ------------------------------------------------------------------ shared enums

export const CLASSIFICATION_OR_NONE = ["keep", "connect", "automate", "build", "none"] as const;
export const CLASSIFICATION4 = ["keep", "connect", "automate", "build"] as const;
export const PRIORITY = ["must", "should", "could", "wont"] as const;
export const PROVENANCE = ["client_stated", "inferred", "assumption", "standard_practice"] as const;
export const AREA_CROSS = ["goals", "scope", "people", "data", "integrations", "nfr", "operations"] as const;
export const IMPACT3 = ["blocking", "important", "minor"] as const;
export const SEVERITY3 = ["blocking", "major", "minor"] as const;

const Evidence = z.object({
  evidenceId: z.string().describe("Evidence id from <evidence_index>, e.g. E014 (source fact) or A003 (recorded answer)."),
  quote: z.string().describe("Verbatim words copied from that evidence. Copy exactly; do not paraphrase or fix typos."),
});
export type EvidenceRef = z.infer<typeof Evidence>;

const Provenance = z.object({
  kind: z.enum(PROVENANCE),
  evidenceId: z.string().describe('Required for client_stated (E### or A###). "" otherwise.'),
  quote: z.string().describe('client_stated: verbatim client words from that evidence. Otherwise "".'),
  note: z.string().describe('inferred: what it is inferred from. assumption: what must be confirmed. standard_practice: the practice. "" for client_stated.'),
});
export type GenProvenance = z.infer<typeof Provenance>;

// ------------------------------------------------------------------ 1. understanding (ENG-05)

export const UnderstandingSchema = z.object({
  projectSummary: z.string().describe("4-6 plain sentences: who the client is, what hurts today, what they want."),
  goals: z.array(
    z.object({
      id: z.string().describe("G1, G2, ..."),
      statement: z.string(),
      successMeasure: z.string().describe('How the client would know it worked, if stated. "" if not stated.'),
      evidence: z.array(Evidence),
    }),
  ),
  actors: z.array(
    z.object({
      id: z.string().describe("P1, P2, ..."),
      name: z.string().describe("Role name, e.g. Field technician."),
      description: z.string(),
      headcount: z.string().describe('As stated, e.g. "about 14". "" if unknown.'),
      evidence: z.array(Evidence),
    }),
  ),
  currentSystems: z.array(
    z.object({
      id: z.string().describe("S1, S2, ..."),
      name: z.string(),
      usedFor: z.string(),
      disposition: z.enum(["keep", "connect", "replace", "unknown"]),
      evidence: z.array(Evidence),
    }),
  ),
  modules: z.array(
    z.object({
      id: z.string().describe("M1, M2, ..."),
      code: z.string().describe("2-6 uppercase letters, unique, e.g. WO, VES, TECH."),
      name: z.string(),
      purpose: z.string(),
      classification: z.enum(CLASSIFICATION4),
      classificationWhy: z.string().describe("One sentence: why keep/connect/automate/build and not a lighter option."),
      capabilities: z.array(z.string()),
      evidence: z.array(Evidence),
    }),
  ),
  dataEntities: z.array(
    z.object({
      id: z.string().describe("D1, D2, ..."),
      name: z.string(),
      keyFields: z.array(z.string()),
      systemOfRecord: z.string().describe('Where it lives today or should live. "" if unknown.'),
      evidence: z.array(Evidence),
    }),
  ),
  integrations: z.array(
    z.object({
      id: z.string().describe("I1, I2, ..."),
      system: z.string(),
      direction: z.enum(["inbound", "outbound", "two_way"]),
      dataExchanged: z.string(),
      trigger: z.string().describe('What starts the exchange. "" if unknown.'),
      evidence: z.array(Evidence),
    }),
  ),
  constraints: z.array(
    z.object({
      id: z.string().describe("K1, K2, ..."),
      kind: z.enum(["deadline", "budget", "compliance", "technical", "organisational", "other"]),
      statement: z.string(),
      evidence: z.array(Evidence),
    }),
  ),
  terms: z.array(
    z.object({
      term: z.string(),
      meaning: z.string().describe('Meaning as the sources use it. "" if the sources never explain it.'),
      evidenceId: z.string(),
    }),
  ),
  unknowns: z.array(
    z.object({
      id: z.string().describe("U1, U2, ..."),
      area: z.string().describe("A module code from this output, or one of: goals, scope, people, data, integrations, nfr, operations."),
      gap: z.string().describe("What is missing or unclear, as a statement."),
      impact: z.enum(IMPACT3),
      relatedIds: z.array(z.string()),
    }),
  ),
  conflicts: z.array(
    z.object({
      id: z.string().describe("X1, X2, ..."),
      description: z.string(),
      evidenceIds: z.array(z.string()),
    }),
  ),
  outOfScopeSignals: z.array(
    z.object({
      statement: z.string(),
      evidenceId: z.string().describe('"" if this is the company\'s proposal rather than something the client said.'),
    }),
  ),
});
export type Understanding = z.infer<typeof UnderstandingSchema>;

// ------------------------------------------------------------------ 2. clarifying questions (ENG-07)

export const QuestionsSchema = z.object({
  questions: z.array(
    z.object({
      topicKey: z.string().describe("Stable lower_snake key for the topic, e.g. wo_approval_threshold. Same topic = same key."),
      area: z.string().describe("Module code or cross-cutting area (goals, scope, people, data, integrations, nfr, operations)."),
      text: z.string().describe("One question, in plain client language, answerable in under a minute."),
      whyItMatters: z.string().describe("One sentence the client sees: what changes depending on the answer."),
      blocking: z.boolean(),
      answerFormat: z.enum(["yes_no", "choice", "number", "short_text", "list"]),
      options: z.array(z.string()).describe("For choice: 2-5 options. Otherwise []."),
      defaultAssumption: z.string().describe("What the company will assume if unanswered (required for non-blocking; may be \"\" for blocking)."),
      resolves: z.array(z.string()).describe("Understanding ids this answers, e.g. U3, X1, M2."),
      ambiguityReduction: z.number().int().describe("1 = clears a minor gap, 2 = an important gap, 3 = a blocking gap or conflict."),
      clientEffort: z.number().int().describe("1 = one word/number, 2 = a sentence, 3 = needs to look something up."),
    }),
  ),
});
export type QuestionsOutput = z.infer<typeof QuestionsSchema>;

// ------------------------------------------------------------------ 3. Build Blueprint (ENG-10)

/**
 * Mirrors doc-outlines.json → docTypes.blueprint (DOC-STYLE kit): headline, situation, keep,
 * connect, automate, build ("What may need building"), discovery, next step. The letterhead is
 * derived by EXPORTS and the disclaimer is fixed text added by code (BLUEPRINT_DISCLAIMER).
 */
const BlueprintBasis = z.enum(["client_stated", "inferred", "assumption"]);
const BpItem = z.object({ item: z.string().describe("One line."), basis: BlueprintBasis, evidenceId: z.string().describe('E### / A### for client_stated, else "".') });
export const BlueprintSchema = z.object({
  headline: z.string().describe('"{Client short name}: {the outcome in the client\'s words}", 6-12 words. No product names, no adjectives like seamless or smart.'),
  situation: z.string().describe("35-70 words, second person (\"You told us...\"): how the process works today and what goes wrong. Facts from the material only."),
  keep: z.object({ text: z.string().describe("20-60 words: the tools and habits that work and stay, and why in one clause."), items: z.array(BpItem) }),
  connect: z.object({ text: z.string().describe("20-60 words: which information flows between which systems, in which direction, which manual step it removes, and the source of truth."), items: z.array(BpItem) }),
  automate: z.object({
    text: z.string().describe("20-60 words: repeatable steps with clear rules; for AI one defined job and the point where a person decides. 'Nothing yet' is valid."),
    items: z.array(z.object({ item: z.string(), approach: z.enum(["rules", "ai", "rules_and_ai"]), humanCheck: z.string().describe('Where a person decides. "" only when no money, customer or safety decision is involved.'), basis: BlueprintBasis, evidenceId: z.string() })),
  }),
  build: z.object({
    text: z.string().describe("15-60 words: only what existing tools cannot do, with the condition that would make it necessary. Prefer 'Nothing needs building yet' when true."),
    items: z.array(z.object({ item: z.string(), condition: z.string().describe("What would make this build necessary, e.g. 'only if the CRM deal view cannot hold 50-line orders'."), basis: BlueprintBasis, evidenceId: z.string() })),
  }),
  discovery: z.array(z.string()).describe("2-5 one-line things to find out."),
  nextStep: z.string().describe("25-60 words: exactly one step, what it involves (sessions, access) and what the client receives. No price, no dates, no durations."),
});
export type BlueprintOutput = z.infer<typeof BlueprintSchema>;

// ------------------------------------------------------------------ 4. SRS outline (SPEC-01)

/**
 * House outline = doc-outlines.json → docTypes.srs (DOC-STYLE kit), the single source of
 * section keys, titles, levels and heading roles shared with EXPORTS. `derived` sections
 * (cover, document control, contents, appendices) are rendered by EXPORTS from records and
 * are NOT stored as blocks. `fixed` sections are written by code (zero tokens). `ai` sections
 * are one section step each; `modules` expands to one step per confirmed module.
 */
export const HOUSE_OUTLINE = [
  { key: "how_to_read", title: "How to read this document", mode: "fixed", role: "none", optional: false },
  { key: "executive_summary", title: "Executive summary", mode: "ai", role: "none", optional: false },
  { key: "context_goals", title: "Business context and goals", mode: "ai", role: "none", optional: false },
  { key: "stakeholders", title: "Stakeholders and personas", mode: "ai", role: "none", optional: false },
  { key: "scope", title: "Scope", mode: "ai", role: "scope", optional: false },
  { key: "glossary", title: "Glossary", mode: "ai", role: "glossary", optional: false },
  { key: "acd", title: "Assumptions, constraints and dependencies", mode: "ai", role: "assumptions", optional: false },
  { key: "system_overview", title: "System overview and architecture", mode: "ai", role: "none", optional: false },
  { key: "data_model", title: "Data model", mode: "ai", role: "none", optional: false },
  { key: "functional", title: "Functional requirements by module", mode: "modules", role: "none", optional: false },
  { key: "integrations", title: "Integrations and interfaces", mode: "ai", role: "none", optional: true },
  { key: "nfr", title: "Non-functional requirements", mode: "ai", role: "nfr", optional: false },
  { key: "security", title: "Security, privacy and compliance", mode: "ai", role: "none", optional: false },
  { key: "migration", title: "Data migration and onboarding", mode: "ai", role: "none", optional: true },
  { key: "reporting", title: "Reporting and analytics", mode: "ai", role: "none", optional: true },
  { key: "risks", title: "Risks and mitigations", mode: "ai", role: "risks", optional: false },
  { key: "milestones", title: "Milestones and delivery plan", mode: "ai", role: "none", optional: false },
  { key: "testing_acceptance", title: "Testing and acceptance", mode: "ai", role: "none", optional: false },
  { key: "change_control", title: "Change control", mode: "fixed", role: "none", optional: false },
  { key: "open_questions", title: "Open questions and decisions", mode: "register", role: "open_questions", optional: false },
  { key: "signoff", title: "Acceptance and sign-off", mode: "fixed", role: "none", optional: false },
] as const;
export type HouseSectionKey = (typeof HOUSE_OUTLINE)[number]["key"];
export const AI_SECTION_KEYS: string[] = HOUSE_OUTLINE.filter((s) => s.mode === "ai").map((s) => s.key);

/** Module sub-sections (doc-outlines.json → functional.moduleTemplate), H3, in this order. */
export const MODULE_SUBSECTIONS = {
  purpose: "Purpose and users",
  stories: "User stories and acceptance criteria",
  rules: "Business rules",
  use_cases: "Use cases",
  validation: "Validation, errors and edge cases",
  api: "Interfaces",
  permissions: "Permissions",
  module_acceptance: "Module acceptance",
} as const;

export const OutlineSchema = z.object({
  documentTitle: z.string().describe('"{Project} for {Client}"'),
  subtitle: z.string().describe("One sentence for the cover."),
  docCode: z.string().describe("2-6 uppercase letters for requirement keys, e.g. BWY."),
  modules: z.array(
    z.object({
      code: z.string().describe("Must equal a confirmed module code."),
      name: z.string(),
      classification: z.enum(CLASSIFICATION4),
      priority: z.enum(["must", "should", "could"]),
      brief: z.string().describe("What this module section must cover: users, behaviours, rules, edge cases to settle."),
      evidenceIds: z.array(z.string()),
      dependsOn: z.array(z.string()).describe("Other module codes it depends on."),
    }),
  ),
  sections: z.array(
    z.object({
      key: z.string().describe("One of the house section keys written by the engine."),
      include: z.boolean().describe("false only for optional sections (integrations, migration, reporting) that do not apply."),
      brief: z.string().describe("What this section must say for THIS project, 2-5 sentences."),
      evidenceIds: z.array(z.string()),
    }),
  ),
  suggestedModules: z.array(z.object({ name: z.string(), why: z.string() })).describe("Modules you think are missing from the confirmed list. Not generated; shown to the team."),
});
export type OutlineOutput = z.infer<typeof OutlineSchema>;

// ------------------------------------------------------------------ 5. section draft (SPEC-01/02/13) + rewrite (SPEC-05)

const Anchor = z.string().describe('Rewrite only: the [B###] anchor of the existing block this item replaces. "" for new items (always "" in a first draft).');
const LocalId = z.string().describe("Your id for cross-references inside this section, e.g. WO-R1, WO-S2, WO-N1.");

/**
 * One schema for every section. Code owns the layout (assemble.ts): headings, sub-headings,
 * order, ids, keys. Registers are centralised the way the house outline wants them: open
 * questions go to the question register, assumptions to ACD, risks to Risks, glossary terms
 * to Glossary, out-of-scope items to Scope.
 */
export const SectionDraftSchema = z.object({
  sectionKey: z.string().describe("Echo the requested section key, e.g. scope or module:WO."),
  classification: z.enum(CLASSIFICATION_OR_NONE).describe("Module sections: the module's classification. Other sections: none."),
  paragraphs: z.array(z.object({ anchor: Anchor, text: z.string(), tone: z.enum(["plain", "note", "info", "warning", "decision"]) })),
  bullets: z.array(z.string()).describe("One bullet list rendered after the paragraphs. [] if none."),
  tables: z.array(z.object({ anchor: Anchor, caption: z.string(), columns: z.array(z.string()), rows: z.array(z.array(z.string())) })),
  diagrams: z.array(z.object({ anchor: Anchor, caption: z.string(), mermaid: z.string().describe("Mermaid source: flowchart, sequenceDiagram, erDiagram or stateDiagram only. No links, no styling.") })),
  requirements: z.array(
    z.object({
      anchor: Anchor,
      localId: LocalId,
      kind: z.enum(["functional", "business_rule", "data", "permission", "interface", "security"]),
      title: z.string().describe("Short noun phrase, max 10 words."),
      statement: z.string().describe('One EARS sentence with exactly one "shall": "When <trigger>, the <system> shall <response>."'),
      rationale: z.string().describe('Business reason in one sentence. "" if obvious.'),
      priority: z.enum(PRIORITY),
      classification: z.enum(CLASSIFICATION_OR_NONE),
      provenance: Provenance,
    }),
  ),
  stories: z.array(
    z.object({
      anchor: Anchor,
      localId: LocalId,
      title: z.string(),
      asA: z.string().describe("A role from the stakeholders table."),
      iWant: z.string(),
      soThat: z.string(),
      priority: z.enum(PRIORITY),
      classification: z.enum(CLASSIFICATION_OR_NONE),
      satisfies: z.array(z.string()).describe("localIds of requirements in this section this story satisfies (or existing REQ keys when rewriting)."),
      provenance: Provenance,
      criteria: z.array(
        z.object({
          kind: z.enum(["happy", "negative", "boundary"]),
          given: z.string(),
          when: z.string(),
          then: z.string().describe("Observable, testable outcome."),
        }),
      ),
    }),
  ),
  nfrs: z.array(
    z.object({
      anchor: Anchor,
      localId: LocalId,
      title: z.string(),
      category: z.enum(["performance", "availability", "security", "privacy", "usability", "accessibility", "reliability", "scalability", "maintainability", "compliance", "other"]),
      statement: z.string(),
      metric: z.string().describe("What is measured."),
      threshold: z.string().describe("Number + unit."),
      condition: z.string().describe("Load, data volume, network or device conditions."),
      method: z.string().describe("How it is verified (tool, environment, runs)."),
      priority: z.enum(PRIORITY),
      provenance: Provenance,
    }),
  ),
  useCases: z.array(z.object({ anchor: Anchor, name: z.string(), actors: z.string().describe("Roles with persona first names, e.g. Operations manager (Luis), Field technician (Andre)."), steps: z.array(z.string()).describe('"<Actor>: <action>" per step.') })),
  edgeCases: z.array(z.string()).describe('Module sections: "{Condition}: rejected with {message}; {what stays unchanged}." Include concurrency and permission-denied cases.'),
  acceptance: z.object({ milestone: z.string().describe('Module sections: the milestone that accepts it, e.g. "2". "" elsewhere.'), conditions: z.array(z.string()).describe("Numbered, measurable acceptance conditions.") }),
  glossary: z.array(z.object({ anchor: Anchor, term: z.string(), definition: z.string() })),
  assumptions: z.array(z.object({ anchor: Anchor, text: z.string(), impactIfWrong: z.string(), owner: z.enum(["client", "team"]), validateBy: z.string().describe('Milestone or ISO date, "" if not known.') })),
  risks: z.array(z.object({ anchor: Anchor, text: z.string(), likelihood: z.enum(["low", "medium", "high"]), impact: z.enum(["low", "medium", "high"]), mitigation: z.string(), owner: z.enum(["client", "team", "both"]) })),
  openQuestions: z.array(z.object({ anchor: Anchor, text: z.string(), blocking: z.boolean(), whyItMatters: z.string(), defaultAssumption: z.string() })),
  outOfScope: z.array(z.object({ item: z.string(), later: z.boolean().describe("true = deferred to a later release; false = excluded."), evidenceId: z.string() })),
});
export type SectionDraft = z.infer<typeof SectionDraftSchema>;

/** Module sections: stories, use cases, edge cases, acceptance (no NFR register, no diagrams). */
export const ModuleSectionSchema = SectionDraftSchema.omit({ nfrs: true, diagrams: true });
/** Every other section: narrative, tables, diagrams, NFRs and the registers (no stories or use cases). */
export const NarrativeSectionSchema = SectionDraftSchema.omit({ stories: true, useCases: true, edgeCases: true, acceptance: true });

export type SectionFamily = "module" | "narrative";
export const sectionFamily = (sectionKey: string): SectionFamily => (sectionKey.startsWith("module:") ? "module" : "narrative");

const SECTION_FORMATS = {
  module: { name: "srs_module_section", schema: ModuleSectionSchema },
  narrative: { name: "srs_narrative_section", schema: NarrativeSectionSchema },
} as const;

/** A family draft widened to the full `SectionDraft` (absent fields empty), which is what assembly consumes. */
export function fillSectionDraft(d: Partial<SectionDraft> & Pick<SectionDraft, "sectionKey" | "classification">): SectionDraft {
  return {
    paragraphs: [],
    bullets: [],
    tables: [],
    diagrams: [],
    requirements: [],
    stories: [],
    nfrs: [],
    useCases: [],
    edgeCases: [],
    acceptance: { milestone: "", conditions: [] },
    glossary: [],
    assumptions: [],
    risks: [],
    openQuestions: [],
    outOfScope: [],
    ...d,
  };
}

// ------------------------------------------------------------------ 6. consistency pass (SPEC-12)

export const CONSISTENCY_KINDS = [
  "contradiction",
  "duplicate",
  "scope_conflict",
  "classification_mismatch",
  "undefined_term",
  "unmeasurable",
  "vague_wording",
  "missing_negative_path",
  "missing_requirement",
  "wrong_actor",
  "other",
] as const;

export const ConsistencySchema = z.object({
  findings: z.array(
    z.object({
      kind: z.enum(CONSISTENCY_KINDS),
      severity: z.enum(SEVERITY3),
      anchors: z.array(z.string()).describe("[B###] anchors involved, e.g. B031. At least one."),
      description: z.string().describe("What is wrong, specifically, in one or two sentences."),
      suggestedFix: z.string().describe("The concrete edit you would make."),
      questionForClient: z.string().describe('If only the client can resolve it, the question to ask. "" otherwise.'),
    }),
  ),
});
export type ConsistencyOutput = z.infer<typeof ConsistencySchema>;

// ------------------------------------------------------------------ 7. blind reader (SPEC-12)

export const BlindReaderSchema = z.object({
  moduleCode: z.string(),
  estimable: z.enum(["yes", "with_guesses", "no"]),
  guesses: z.array(
    z.object({
      anchor: z.string().describe("[B###] anchor of the requirement/story you would have to guess about."),
      category: z.enum(["behaviour", "data", "permission", "integration", "volume", "ui", "error_handling", "timing", "other"]),
      question: z.string().describe("The question you would ask before implementing or estimating."),
      wouldAssume: z.string().describe("What you would build if nobody answered."),
      severity: z.enum(SEVERITY3),
    }),
  ),
});
export type BlindReaderOutput = z.infer<typeof BlindReaderSchema>;

// ------------------------------------------------------------------ JSON Schema for output_config.format

const UNSUPPORTED_KEYS = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "maxItems", "uniqueItems", "pattern"]);

/** zod → flat JSON Schema accepted by Anthropic `output_config.format` (and OpenAI strict). Throws if not flat. */
export function toOutputSchema(schema: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, { io: "output", target: "draft-2020-12" }) as Record<string, unknown>;
  const walk = (node: unknown, path: string): unknown => {
    if (Array.isArray(node)) return node.map((n, i) => walk(n, `${path}[${i}]`));
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (UNSUPPORTED_KEYS.has(k)) continue;
      if (k === "minItems" && typeof v === "number" && v > 1) continue;
      if (k === "anyOf" || k === "oneOf" || k === "allOf" || k === "$ref" || k === "$defs") throw new Error(`Schema is not flat at ${path}.${k}`);
      if (k === "properties") {
        out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, walk(pv, `${path}.${pk}`)]));
        continue;
      }
      out[k] = walk(v, `${path}.${k}`);
    }
    if (out.type === "object") {
      const props = Object.keys((out.properties as Record<string, unknown>) ?? {});
      const req = new Set((out.required as string[]) ?? []);
      const optional = props.filter((p) => !req.has(p));
      if (optional.length) throw new Error(`Optional properties at ${path}: ${optional.join(", ")} (make them required)`);
      out.additionalProperties = false;
    }
    if (Array.isArray(out.type)) throw new Error(`Union type at ${path}`);
    return out;
  };
  return walk(raw, "$") as Record<string, unknown>;
}

/** Name + schema pair for the AiProvider port (`GenerateRequest.jsonSchema`). */
export const OUTPUT_FORMATS = {
  understanding: { name: "project_understanding", schema: UnderstandingSchema },
  questions: { name: "clarifying_questions", schema: QuestionsSchema },
  blueprint: { name: "build_blueprint", schema: BlueprintSchema },
  outline: { name: "srs_outline", schema: OutlineSchema },
  section: { name: "srs_section_draft", schema: SectionDraftSchema },
  rewrite: { name: "srs_section_draft", schema: SectionDraftSchema },
  consistency: { name: "consistency_findings", schema: ConsistencySchema },
  blindReader: { name: "blind_reader_guesses", schema: BlindReaderSchema },
} as const satisfies Record<GenStepKind, { name: string; schema: z.ZodType }>;

const jsonCache = new Map<string, Record<string, unknown>>();
const isSectionKind = (kind: GenStepKind) => kind === "section" || kind === "rewrite";

/** Zod schema and name for a step (sections and rewrites by the family of `sectionKey`; without it, the full draft schema). */
function formatOf(kind: GenStepKind, sectionKey?: string): { name: string; schema: z.ZodType; cacheKey: string } {
  if (isSectionKind(kind) && sectionKey) {
    const family = sectionFamily(sectionKey);
    return { ...SECTION_FORMATS[family], cacheKey: `section:${family}` };
  }
  return { ...OUTPUT_FORMATS[kind], cacheKey: kind };
}

export function outputFormat(kind: GenStepKind, opts: { sectionKey?: string } = {}): { name: string; schema: Record<string, unknown> } {
  const f = formatOf(kind, opts.sectionKey);
  let s = jsonCache.get(f.cacheKey);
  if (!s) {
    s = toOutputSchema(f.schema);
    jsonCache.set(f.cacheKey, s);
  }
  return { name: f.name, schema: s };
}

export interface SchemaComplexity {
  properties: number;
  objects: number;
  arrays: number;
  enums: number;
  enumValues: number;
  depth: number;
  /** Not in `required` (API limit 24 per request). */
  optional: number;
  /** anyOf / type arrays (API limit 16 per request). */
  unions: number;
}

/** Size measures of a JSON Schema, checked against the structured-outputs limits in tests. */
export function schemaComplexity(schema: Record<string, unknown>): SchemaComplexity {
  const c: SchemaComplexity = { properties: 0, objects: 0, arrays: 0, enums: 0, enumValues: 0, depth: 0, optional: 0, unions: 0 };
  const walk = (n: unknown, d: number) => {
    if (!n || typeof n !== "object") return;
    const node = n as Record<string, unknown>;
    c.depth = Math.max(c.depth, d);
    if (Array.isArray(node.anyOf) || Array.isArray(node.type)) c.unions += 1;
    if (Array.isArray(node.enum)) {
      c.enums += 1;
      c.enumValues += node.enum.length;
    }
    if (node.type === "object") {
      c.objects += 1;
      const props = (node.properties ?? {}) as Record<string, unknown>;
      const req = new Set((node.required as string[] | undefined) ?? []);
      for (const [k, v] of Object.entries(props)) {
        c.properties += 1;
        if (!req.has(k)) c.optional += 1;
        walk(v, d + 1);
      }
    } else if (node.type === "array") {
      c.arrays += 1;
      walk(node.items, d + 1);
    }
  };
  walk(schema, 0);
  return c;
}

// ------------------------------------------------------------------ post-parse cleaning

/** Same rules as engine/quarantine.ts `sanitizeModelText` (copy kept local so this file stays standalone). */
export function sanitizeModelText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:https?:|javascript:|data:)[^)]*\)/gi, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

const MAX_STRING = 4000;
const MAX_ARRAY = 300;

/** Lower-case enum-like strings (API does not guarantee enum casing), sanitize and clip every string, cap arrays. */
export function cleanModelOutput(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    const clean = sanitizeModelText(value).slice(0, MAX_STRING);
    return ENUM_KEYS.has(key) ? clean.toLowerCase() : clean;
  }
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY).map((v) => cleanModelOutput(v, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleanModelOutput(v, k)]));
  return value;
}
const ENUM_KEYS = new Set([
  "kind", "tone", "priority", "classification", "category", "disposition", "direction", "impact", "severity", "likelihood",
  "owner", "answerFormat", "approach", "basis", "estimable",
]);

export class GenOutputError extends Error {
  constructor(message: string, readonly reason: "refusal" | "max_tokens" | "malformed_json" | "schema_mismatch") {
    super(message);
    this.name = "GenOutputError";
  }
}

/** Parse a provider result for a step kind. Check stop reason FIRST (refusal/max_tokens text may not match the schema). */
export function parseStepOutput<K extends GenStepKind>(
  kind: K,
  result: { text: string; stopReason: "end" | "max_tokens" | "refusal" | "other" },
  opts: { sectionKey?: string } = {},
): z.infer<(typeof OUTPUT_FORMATS)[K]["schema"]> {
  if (result.stopReason === "refusal") throw new GenOutputError("The model declined this step. Review the sources for content it could not process.", "refusal");
  if (result.stopReason === "max_tokens") throw new GenOutputError("The model ran out of output room. Raise max output tokens for this task or split the section.", "max_tokens");
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.text);
  } catch {
    throw new GenOutputError("The model returned malformed JSON.", "malformed_json");
  }
  const f = formatOf(kind, opts.sectionKey);
  const checked = f.schema.safeParse(cleanModelOutput(parsed));
  if (!checked.success) throw new GenOutputError(`Output did not match the ${f.name} schema: ${checked.error.issues[0]?.path.join(".")}`, "schema_mismatch");
  const data = isSectionKind(kind) && opts.sectionKey ? fillSectionDraft(checked.data as SectionDraft) : checked.data;
  return data as z.infer<(typeof OUTPUT_FORMATS)[K]["schema"]>;
}

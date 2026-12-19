/**
 * Spec block model (SPEC-02/04, ARCHITECTURE §4.2). CLIENT-SAFE and pure.
 *
 * A spec version body is a FLAT ordered list of typed blocks. Nesting is expressed with
 * `parentId` (derived from heading levels by `normalizeParents`), never by recursion, so
 * the same schema can be used as an Anthropic structured-output format later (flat
 * schemas only). `id` is an opaque, immutable blockId that anchors comments, diffs,
 * review marks and traceability across every version of a document.
 *
 * Requirement-like blocks (requirement, user_story, nfr) carry a `reqKey` that only the
 * SERVER allocates (never reused, never renumbered) plus a provenance tag.
 *
 * Money never appears in a block. Pricing is referenced only through `pricing_ref`
 * placeholders that render nothing for actors without `pricing.view`.
 */
import { z } from "zod";

export const SPEC_SCHEMA_VERSION = 1;

// ---------------------------------------------------------------- inline text

export const INLINE_MARKS = ["bold", "italic", "underline", "strike", "code"] as const;
export type InlineMark = (typeof INLINE_MARKS)[number];

export const inlineSchema = z.object({
  text: z.string().max(20_000),
  marks: z.array(z.enum(INLINE_MARKS)).max(5).optional(),
  /** http(s)/mailto only; validated so stored links can never carry javascript: URLs. */
  href: z
    .string()
    .max(2000)
    .regex(/^(https?:\/\/|mailto:)/i, "Links must start with http://, https:// or mailto:")
    .optional(),
});
export type Inline = z.infer<typeof inlineSchema>;
export const inlineContent = z.array(inlineSchema).max(500);

// ---------------------------------------------------------------- enums

export const CLASSIFICATIONS = ["keep", "connect", "automate", "build"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];
export const CLASSIFICATION_LABEL: Record<Classification, string> = {
  keep: "Keep",
  connect: "Connect",
  automate: "Automate",
  build: "Build",
};
export const CLASSIFICATION_HINT: Record<Classification, string> = {
  keep: "Keep the existing tool as it is",
  connect: "Connect existing tools so data flows between them",
  automate: "Automate a manual step, with or without AI",
  build: "Build something new because nothing existing fits",
};

export const PRIORITIES = ["must", "should", "could", "wont"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABEL: Record<Priority, string> = { must: "Must", should: "Should", could: "Could", wont: "Won't (this release)" };

export const REQ_STATUSES = ["active", "withdrawn"] as const;
export type ReqStatus = (typeof REQ_STATUSES)[number];

export const PROVENANCE_KINDS = ["client_stated", "inferred", "assumption", "standard_practice"] as const;
export type ProvenanceKind = (typeof PROVENANCE_KINDS)[number];
export const PROVENANCE_LABEL: Record<ProvenanceKind, string> = {
  client_stated: "Client stated",
  inferred: "Inferred",
  assumption: "Assumption",
  standard_practice: "Standard practice",
};

/**
 * Provenance (PITFALLS F7). `client_stated` REQUIRES the verbatim quote and a source
 * reference (chat message, file + page, meeting note). Flat object (no unions inside) so
 * it stays structured-output friendly; the refinement enforces the conditional fields.
 */
export const provenanceSchema = z
  .object({
    kind: z.enum(PROVENANCE_KINDS),
    quote: z.string().max(4000).optional(),
    sourceRef: z.string().max(500).optional(),
    note: z.string().max(2000).optional(),
  })
  .superRefine((p, ctx) => {
    if (p.kind === "client_stated") {
      if (!p.quote?.trim()) ctx.addIssue({ code: "custom", path: ["quote"], message: "Client-stated items need the client's verbatim quote." });
      if (!p.sourceRef?.trim()) ctx.addIssue({ code: "custom", path: ["sourceRef"], message: "Client-stated items need a source reference." });
    }
  });
export type Provenance = z.infer<typeof provenanceSchema>;

export const HEADING_ROLES = [
  "none",
  "scope",
  "out_of_scope",
  "module",
  "glossary",
  "assumptions",
  "risks",
  "open_questions",
  "nfr",
] as const;
export type HeadingRole = (typeof HEADING_ROLES)[number];
export const HEADING_ROLE_LABEL: Record<HeadingRole, string> = {
  none: "Section",
  scope: "In scope",
  out_of_scope: "Out of scope",
  module: "Module",
  glossary: "Glossary",
  assumptions: "Assumptions",
  risks: "Risks",
  open_questions: "Open questions",
  nfr: "Non-functional requirements",
};

export const AC_KINDS = ["happy", "negative", "boundary"] as const;
export type AcKind = (typeof AC_KINDS)[number];

export const NFR_CATEGORIES = [
  "performance",
  "availability",
  "security",
  "privacy",
  "usability",
  "accessibility",
  "reliability",
  "scalability",
  "maintainability",
  "compliance",
  "other",
] as const;
export type NfrCategory = (typeof NFR_CATEGORIES)[number];

export const LEVELS = ["low", "medium", "high"] as const;

// ---------------------------------------------------------------- blocks

const blockId = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/, "Invalid block id");
const reqKey = z
  .string()
  .max(40)
  .regex(/^(REQ|US|NFR)-[A-Z0-9]{2,10}-\d{3,}$/, "Invalid requirement key")
  .nullable();

const base = {
  id: blockId,
  parentId: blockId.nullable().default(null),
  /** `internal` blocks are dropped from client-audience views (internal notes, review aids). */
  visibility: z.enum(["all", "internal"]).default("all"),
};

const requirementCommon = {
  reqKey: reqKey.default(null),
  title: z.string().max(300),
  priority: z.enum(PRIORITIES).default("should"),
  status: z.enum(REQ_STATUSES).default("active"),
  classification: z.enum(CLASSIFICATIONS).nullable().default(null),
  provenance: provenanceSchema,
  /** Requirement keys this item traces to (e.g. a story satisfying REQ-TABL-004). */
  traces: z.array(z.string().max(40)).max(50).default([]),
};

export const acceptanceCriterionSchema = z.object({
  id: blockId,
  kind: z.enum(AC_KINDS).default("happy"),
  given: z.string().max(2000),
  when: z.string().max(2000),
  then: z.string().max(2000),
});
export type AcceptanceCriterion = z.infer<typeof acceptanceCriterionSchema>;

export const headingBlock = z.object({
  ...base,
  type: z.literal("heading"),
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  text: z.string().max(300),
  role: z.enum(HEADING_ROLES).default("none"),
  /** Keep / Connect / Automate / Build for module sections (SPEC-13). */
  classification: z.enum(CLASSIFICATIONS).nullable().default(null),
});

export const paragraphBlock = z.object({ ...base, type: z.literal("paragraph"), content: inlineContent });

export const listBlock = z.object({
  ...base,
  type: z.literal("list"),
  style: z.enum(["bullet", "ordered"]).default("bullet"),
  items: z.array(inlineContent).max(300),
});

export const tableBlock = z.object({
  ...base,
  type: z.literal("table"),
  caption: z.string().max(300).default(""),
  headerRow: z.boolean().default(true),
  rows: z.array(z.array(z.string().max(4000)).max(20)).max(300),
});

export const calloutBlock = z.object({
  ...base,
  type: z.literal("callout"),
  tone: z.enum(["note", "info", "warning", "decision"]).default("note"),
  content: inlineContent,
});

export const requirementBlock = z.object({
  ...base,
  type: z.literal("requirement"),
  ...requirementCommon,
  statement: z.string().max(4000),
  rationale: z.string().max(4000).default(""),
});

export const userStoryBlock = z.object({
  ...base,
  type: z.literal("user_story"),
  ...requirementCommon,
  asA: z.string().max(300),
  iWant: z.string().max(2000),
  soThat: z.string().max(2000),
  acceptanceCriteria: z.array(acceptanceCriterionSchema).max(50).default([]),
});

export const nfrBlock = z.object({
  ...base,
  type: z.literal("nfr"),
  ...requirementCommon,
  category: z.enum(NFR_CATEGORIES).default("performance"),
  statement: z.string().max(4000),
  /** What is measured (e.g. "P95 latency of POS add-line-item"). */
  metric: z.string().max(500),
  /** Target (e.g. "≤ 120 ms"). */
  threshold: z.string().max(500),
  /** Conditions under which it holds (e.g. "8 concurrent users, LAN"). */
  condition: z.string().max(1000),
  /** How it is verified (e.g. "k6 load test in UAT, 3 runs"). */
  method: z.string().max(1000),
});

export const glossaryTermBlock = z.object({
  ...base,
  type: z.literal("glossary_term"),
  term: z.string().max(200),
  definition: z.string().max(4000),
});

export const assumptionBlock = z.object({
  ...base,
  type: z.literal("assumption"),
  text: z.string().max(4000),
  owner: z.string().max(200).default(""),
  validateBy: z.string().max(40).default(""),
  /** Gate: every assumption must be acknowledged before baseline. */
  acknowledged: z.boolean().default(false),
});

export const riskBlock = z.object({
  ...base,
  type: z.literal("risk"),
  text: z.string().max(4000),
  likelihood: z.enum(LEVELS).default("medium"),
  impact: z.enum(LEVELS).default("medium"),
  mitigation: z.string().max(4000).default(""),
  owner: z.string().max(200).default(""),
});

export const openQuestionBlock = z.object({
  ...base,
  type: z.literal("open_question"),
  text: z.string().max(4000),
  area: z.string().max(200).default(""),
  owner: z.string().max(200).default(""),
  blocking: z.boolean().default(false),
  status: z.enum(["open", "answered", "assumed"]).default("open"),
  answer: z.string().max(4000).default(""),
  whyItMatters: z.string().max(2000).default(""),
});

export const imageBlock = z.object({
  ...base,
  type: z.literal("image"),
  /** Private storage file id (owner kind `spec_image`). Never an external URL (no SSRF / tracking pixels). */
  fileId: z.string().uuid().nullable().default(null),
  alt: z.string().max(500).default(""),
  caption: z.string().max(500).default(""),
});

export const diagramBlock = z.object({
  ...base,
  type: z.literal("diagram"),
  kind: z.literal("mermaid").default("mermaid"),
  source: z.string().max(20_000),
  caption: z.string().max(500).default(""),
});

export const pricingRefBlock = z.object({
  ...base,
  type: z.literal("pricing_ref"),
  /** Opaque id resolved ONLY by the pricing module for actors with pricing.view. No amounts here. */
  optionId: z.string().max(100),
  label: z.string().max(200).default(""),
});

export const pageBreakBlock = z.object({ ...base, type: z.literal("page_break") });

export const blockSchema = z.discriminatedUnion("type", [
  headingBlock,
  paragraphBlock,
  listBlock,
  tableBlock,
  calloutBlock,
  requirementBlock,
  userStoryBlock,
  nfrBlock,
  glossaryTermBlock,
  assumptionBlock,
  riskBlock,
  openQuestionBlock,
  imageBlock,
  diagramBlock,
  pricingRefBlock,
  pageBreakBlock,
]);

export type Block = z.infer<typeof blockSchema>;
export type BlockInput = z.input<typeof blockSchema>;
export type BlockType = Block["type"];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

export type HeadingBlock = BlockOf<"heading">;
export type RequirementBlock = BlockOf<"requirement">;
export type UserStoryBlock = BlockOf<"user_story">;
export type NfrBlock = BlockOf<"nfr">;
export type RequirementLike = RequirementBlock | UserStoryBlock | NfrBlock;

export const BLOCK_TYPES = blockSchema.options.map((o) => o.shape.type.value) as BlockType[];

export const MAX_BLOCKS = 5000;

export const specBodySchema = z
  .object({ blocks: z.array(blockSchema).max(MAX_BLOCKS) })
  .superRefine((body, ctx) => {
    const seen = new Set<string>();
    const acSeen = new Set<string>();
    body.blocks.forEach((b, i) => {
      if (seen.has(b.id)) ctx.addIssue({ code: "custom", path: ["blocks", i, "id"], message: `Duplicate block id ${b.id}` });
      seen.add(b.id);
      if (b.type === "user_story") {
        for (const ac of b.acceptanceCriteria) {
          if (acSeen.has(ac.id)) ctx.addIssue({ code: "custom", path: ["blocks", i, "acceptanceCriteria"], message: `Duplicate criterion id ${ac.id}` });
          acSeen.add(ac.id);
        }
      }
    });
  });
export type SpecBody = z.infer<typeof specBodySchema>;

export const BLOCK_LABEL: Record<BlockType, string> = {
  heading: "Heading",
  paragraph: "Text",
  list: "List",
  table: "Table",
  callout: "Callout",
  requirement: "Requirement",
  user_story: "User story",
  nfr: "Non-functional requirement",
  glossary_term: "Glossary term",
  assumption: "Assumption",
  risk: "Risk",
  open_question: "Open question",
  image: "Image",
  diagram: "Diagram",
  pricing_ref: "Pricing reference",
  page_break: "Page break",
};

// ---------------------------------------------------------------- helpers

export const REQ_KIND_PREFIX = { requirement: "REQ", user_story: "US", nfr: "NFR" } as const;
export type ReqKind = keyof typeof REQ_KIND_PREFIX;

export function isRequirementLike(b: Block): b is RequirementLike {
  return b.type === "requirement" || b.type === "user_story" || b.type === "nfr";
}

export function inlineToText(content: readonly Inline[]): string {
  return content.map((c) => c.text).join("");
}

export function textInline(text: string): Inline[] {
  return text ? [{ text }] : [];
}

/**
 * Recompute `parentId` from document order and heading levels: every block belongs to the
 * nearest preceding heading of a lower level (headings nest under shallower headings).
 * Pure; returns new objects only where parentId changed.
 */
export function normalizeParents(blocks: readonly Block[]): Block[] {
  const stack: { id: string; level: number }[] = [];
  return blocks.map((b) => {
    let parentId: string | null;
    if (b.type === "heading") {
      while (stack.length && stack[stack.length - 1].level >= b.level) stack.pop();
      parentId = stack.length ? stack[stack.length - 1].id : null;
      stack.push({ id: b.id, level: b.level });
    } else {
      parentId = stack.length ? stack[stack.length - 1].id : null;
    }
    return b.parentId === parentId ? b : { ...b, parentId };
  });
}

/** Parse and normalize untrusted input into a valid body (throws ZodError). */
export function parseBody(input: unknown): SpecBody {
  const body = specBodySchema.parse(input);
  return { blocks: normalizeParents(body.blocks) };
}

export interface OutlineEntry {
  id: string;
  text: string;
  level: 1 | 2 | 3;
  number: string;
  role: HeadingRole;
  classification: Classification | null;
}

/** Display-only section numbering ("2.3"), computed at render time — never stored in keys. */
export function outlineOf(blocks: readonly Block[]): OutlineEntry[] {
  const counters = [0, 0, 0];
  const out: OutlineEntry[] = [];
  for (const b of blocks) {
    if (b.type !== "heading") continue;
    const i = b.level - 1;
    counters[i] += 1;
    for (let j = i + 1; j < counters.length; j++) counters[j] = 0;
    out.push({
      id: b.id,
      text: b.text,
      level: b.level,
      number: counters.slice(0, i + 1).map((n) => Math.max(n, 1)).join("."),
      role: b.role,
      classification: b.classification,
    });
  }
  return out;
}

/** The top-level section (level-1 heading id) each block sits in; null before the first heading. */
export function topSectionOf(blocks: readonly Block[]): Map<string, string | null> {
  const map = new Map<string, string | null>();
  let current: string | null = null;
  for (const b of blocks) {
    if (b.type === "heading" && b.level === 1) current = b.id;
    map.set(b.id, current);
  }
  return map;
}

/**
 * GENERATION KIT: deterministic assembly of model drafts into the SPECS block schema, laid
 * out exactly as the DOC-STYLE kit's house outline (doc-outlines.json → docTypes.srs/blueprint).
 *
 * Copy to `src/modules/generation/model/assemble.ts`. Pure (ids come from `newId`).
 *
 * The model writes CONTENT; code owns STRUCTURE: headings, roles, order, block ids, requirement
 * keys (allocated later by SPECS `prepareBody`), provenance verification and traces. Registers
 * are centralised: open questions → question register (rendered in "Open questions and
 * decisions"), assumptions → ACD, risks → Risks, glossary terms → Glossary, out-of-scope → Scope.
 */
import { newId } from "@/platform/ids";
import { normalizeParents, isRequirementLike, type Block, type Classification, type HeadingRole, type Inline } from "@/modules/specs/model/blocks";
import { blockToPlainText, textFingerprint } from "@/modules/specs/model/text";
import { HOUSE_OUTLINE, MODULE_SUBSECTIONS, type BlueprintOutput, type OutlineOutput, type SectionDraft } from "./schemas";
import { resolveProvenance, type EvidenceEntry, type ProvenanceVerification } from "./quotes";

type Cls = Classification | null;
type HeadingBlock = Extract<Block, { type: "heading" }>;
const cls = (c: string): Cls => (c === "keep" || c === "connect" || c === "automate" || c === "build" ? c : null);
const inl = (text: string): Inline[] => (text ? [{ text }] : []);
const base = (id?: string) => ({ id: id ?? newId(), parentId: null, visibility: "all" as const });

function heading(text: string, level: 1 | 2 | 3, role: HeadingRole = "none", classification: Cls = null, id?: string): Block {
  return { ...base(id), type: "heading", level, text, role, classification };
}
function para(text: string, id?: string): Block {
  return { ...base(id), type: "paragraph", content: inl(text) };
}
function list(items: string[], style: "bullet" | "ordered" = "bullet", id?: string): Block {
  return { ...base(id), type: "list", style, items: items.map(inl) };
}
function callout(tone: "note" | "info" | "warning" | "decision", text: string, id?: string): Block {
  return { ...base(id), type: "callout", tone, content: inl(text) };
}
function table(caption: string, columns: string[], rows: string[][], id?: string): Block {
  return { ...base(id), type: "table", caption, headerRow: true, rows: [columns, ...rows.map((r) => columns.map((_, i) => r[i] ?? ""))] };
}

/** Fixed texts from DOC-STYLE-KIT.md ("Fixed texts (SRS)") and doc-outlines.json. Never generated. */
export const FIXED_TEXT = {
  precedence:
    "This specification describes what will be built and how each part is accepted. It does not set prices, payment terms or legal terms; those are in the signed agreement. If this document and the agreement disagree, the agreement governs commercial scope and this document governs implementation.",
  changeControl:
    "Once a version is baselined it does not change. Every later change starts as a change request that records what changes, why, who asked for it, which requirement IDs it affects, and its effect on scope and timeline. A clarification, where the specification was unclear and the client confirms what was always meant, is recorded too, but it does not change scope. Approval of a change request creates a new baseline with a new version number and content hash. Commercial effects of a change are handled under the agreement.",
  signoff:
    "Signing confirms that this version describes what will be built and how it will be accepted. It does not accept the delivered system; delivery acceptance happens per milestone against the criteria in the Testing and acceptance section.",
  outOfScopeLead: "These are not part of this release. Asking for any of them after baseline is a change request.",
  blueprintDisclaimer: "This Blueprint is a written recommendation. It is not a technical specification, prototype, or fixed quote. Implementation is a separate paid engagement agreed in writing.",
} as const;

export interface VerificationRow {
  section: string;
  item: string;
  status: ProvenanceVerification["status"];
  downgraded: boolean;
  reason: string | null;
}

export interface AssembleContext {
  sectionKey: string;
  evidence: ReadonlyMap<string, EvidenceEntry>;
  /** Rewrite only: anchor (B###) → existing block. Matching items keep the block id (and so the reqKey). */
  anchors?: ReadonlyMap<string, Block>;
}

export interface ExtractedQuestion {
  area: string;
  text: string;
  blocking: boolean;
  whyItMatters: string;
  defaultAssumption: string;
  existingBlockId: string | null;
}

export interface AssembledSection {
  blocks: Block[];
  verification: VerificationRow[];
  /** localId → blockId (for story "satisfies" → traces after keys are allocated). */
  localIds: Map<string, string>;
  /** story blockId → localIds (or existing keys) it satisfies. */
  satisfies: Map<string, string[]>;
  /** Items that live in central registers/sections, not in the section that produced them. */
  glossary: Block[];
  assumptions: Block[];
  risks: Block[];
  questions: ExtractedQuestion[];
  outOfScope: { item: string; later: boolean }[];
}

const MERMAID_RE = /^\s*(flowchart|graph|sequenceDiagram|erDiagram|stateDiagram(-v2)?)\b/;

function reuse(ctx: AssembleContext, anchor: string, type: Block["type"]): Block | undefined {
  if (!anchor || !ctx.anchors) return undefined;
  const b = ctx.anchors.get(anchor.replace(/[[\]]/g, ""));
  return b && b.type === type ? b : undefined;
}

/** Turn one SectionDraft into the blocks under its heading (the caller adds the H1/H2). */
export function assembleDraftBody(d: SectionDraft, ctx: AssembleContext, opts: { module: boolean; moduleName?: string }): AssembledSection {
  const out: Block[] = [];
  const verification: VerificationRow[] = [];
  const localIds = new Map<string, string>();
  const satisfies = new Map<string, string[]>();
  const prov = (item: string, p: SectionDraft["requirements"][number]["provenance"]) => {
    const v = resolveProvenance(p, ctx.evidence);
    verification.push({ section: ctx.sectionKey, item, status: v.status, downgraded: v.downgraded, reason: v.reason });
    return v.provenance;
  };
  const sub = (title: string) => {
    if (opts.module) out.push(heading(title, 3));
  };

  const textBlocks = (): Block[] => [
    ...d.paragraphs.map((p) => {
      const old = reuse(ctx, p.anchor, p.tone === "plain" ? "paragraph" : "callout");
      return p.tone === "plain" ? para(p.text, old?.id) : callout(p.tone, p.text, old?.id);
    }),
    ...(d.bullets.length ? [list(d.bullets)] : []),
  ];
  const tableBlocks = (pred: (caption: string) => boolean): Block[] =>
    d.tables.filter((t) => t.columns.length && pred(t.caption)).map((t) => table(t.caption, t.columns, t.rows, reuse(ctx, t.anchor, "table")?.id));
  const diagramBlocks = (): Block[] =>
    d.diagrams
      .filter((g) => MERMAID_RE.test(g.mermaid) && !/(click|href|https?:)/i.test(g.mermaid))
      .map((g) => ({ ...base(reuse(ctx, g.anchor, "diagram")?.id), type: "diagram" as const, kind: "mermaid" as const, source: g.mermaid.slice(0, 6000), caption: g.caption }));

  const reqBlock = (r: SectionDraft["requirements"][number]): Block => {
    const old = reuse(ctx, r.anchor, "requirement");
    const block: Block = {
      ...base(old?.id),
      type: "requirement",
      reqKey: old && isRequirementLike(old) ? old.reqKey : null,
      title: r.title,
      priority: r.priority,
      status: "active",
      classification: cls(r.classification),
      provenance: prov(r.title, r.provenance),
      traces: [],
      statement: r.statement,
      rationale: r.rationale,
    };
    if (r.localId) localIds.set(r.localId, block.id);
    return block;
  };
  const storyBlocks = (): Block[] =>
    d.stories.map((s) => {
      const old = reuse(ctx, s.anchor, "user_story");
      const id = old?.id ?? newId();
      if (s.localId) localIds.set(s.localId, id);
      satisfies.set(id, s.satisfies);
      return {
        ...base(id),
        type: "user_story",
        reqKey: old && isRequirementLike(old) ? old.reqKey : null,
        title: s.title,
        priority: s.priority,
        status: "active",
        classification: cls(s.classification),
        provenance: prov(s.title, s.provenance),
        traces: [],
        asA: s.asA,
        iWant: s.iWant,
        soThat: s.soThat,
        acceptanceCriteria: s.criteria.map((c) => ({ id: newId(), kind: c.kind, given: c.given, when: c.when, then: c.then })),
      };
    });
  const nfrBlocks = (): Block[] =>
    d.nfrs.map((n) => {
      const old = reuse(ctx, n.anchor, "nfr");
      const block: Block = {
        ...base(old?.id),
        type: "nfr",
        reqKey: old && isRequirementLike(old) ? old.reqKey : null,
        title: n.title,
        priority: n.priority,
        status: "active",
        classification: null,
        provenance: prov(n.title, n.provenance),
        traces: [],
        category: n.category,
        statement: n.statement,
        metric: n.metric,
        threshold: n.threshold,
        condition: n.condition,
        method: n.method,
      };
      if (n.localId) localIds.set(n.localId, block.id);
      return block;
    });
  const caseBlocks = (): Block[] =>
    d.useCases.flatMap((u) => [para(`Use case: ${u.name}`), para(`Actors: ${u.actors}`), list(u.steps, "ordered", reuse(ctx, u.anchor, "list")?.id)]);

  if (opts.module) {
    // doc-outlines.json → functional.moduleTemplate, in order; optional H3s only when they have content
    sub(MODULE_SUBSECTIONS.purpose);
    out.push(...textBlocks(), ...diagramBlocks());
    if (d.stories.length) {
      sub(MODULE_SUBSECTIONS.stories);
      out.push(...storyBlocks());
    }
    const rules = d.requirements.filter((r) => r.kind !== "permission" && r.kind !== "interface");
    if (rules.length) {
      sub(MODULE_SUBSECTIONS.rules);
      out.push(...rules.map(reqBlock));
    }
    if (d.useCases.length) {
      sub(MODULE_SUBSECTIONS.use_cases);
      out.push(...caseBlocks());
    }
    if (d.edgeCases.length) {
      sub(MODULE_SUBSECTIONS.validation);
      out.push(list(d.edgeCases));
    }
    const api = d.requirements.filter((r) => r.kind === "interface");
    const apiTables = tableBlocks((c) => !/^permissions?/i.test(c));
    if (api.length || apiTables.length) {
      sub(MODULE_SUBSECTIONS.api);
      out.push(...apiTables, ...api.map(reqBlock));
    }
    const perms = d.requirements.filter((r) => r.kind === "permission");
    const permTables = tableBlocks((c) => /^permissions?/i.test(c));
    if (perms.length || permTables.length) {
      sub(MODULE_SUBSECTIONS.permissions);
      out.push(...permTables, ...perms.map(reqBlock));
    }
    if (d.nfrs.length) {
      sub("Quality requirements for this module");
      out.push(...nfrBlocks());
    }
    if (d.acceptance.conditions.length) {
      sub(MODULE_SUBSECTIONS.module_acceptance);
      out.push(para(`${opts.moduleName ?? "This module"} is accepted${d.acceptance.milestone ? ` at milestone ${d.acceptance.milestone}` : ""} when:`), list(d.acceptance.conditions, "ordered"));
    }
  } else {
    out.push(...textBlocks(), ...tableBlocks(() => true), ...diagramBlocks());
    out.push(...d.requirements.map(reqBlock), ...storyBlocks(), ...nfrBlocks(), ...caseBlocks());
    if (d.edgeCases.length) out.push(list(d.edgeCases));
  }

  const glossary: Block[] = d.glossary.map((gt) => ({ ...base(reuse(ctx, gt.anchor, "glossary_term")?.id), type: "glossary_term", term: gt.term, definition: gt.definition }));
  const assumptions: Block[] = d.assumptions.map((a) => ({
    ...base(reuse(ctx, a.anchor, "assumption")?.id),
    type: "assumption",
    text: a.impactIfWrong ? `${a.text} If wrong: ${a.impactIfWrong}` : a.text,
    owner: a.owner === "client" ? "Client" : "The company",
    validateBy: a.validateBy,
    acknowledged: false,
  }));
  const risks: Block[] = d.risks.map((r) => ({
    ...base(reuse(ctx, r.anchor, "risk")?.id),
    type: "risk",
    text: r.text,
    likelihood: r.likelihood,
    impact: r.impact,
    mitigation: r.mitigation,
    owner: r.owner === "both" ? "Client and the company" : r.owner === "client" ? "Client" : "The company",
  }));
  const area = ctx.sectionKey.startsWith("module:") ? ctx.sectionKey.slice(7) : ctx.sectionKey;
  const questions: ExtractedQuestion[] = d.openQuestions.map((q) => ({ area, text: q.text, blocking: q.blocking, whyItMatters: q.whyItMatters, defaultAssumption: q.defaultAssumption, existingBlockId: reuse(ctx, q.anchor, "open_question")?.id ?? null }));
  return { blocks: out, verification, localIds, satisfies, glossary, assumptions, risks, questions, outOfScope: d.outOfScope.map((o) => ({ item: o.item, later: o.later })) };
}

// ------------------------------------------------------------------ whole document

export interface RegisterRow {
  id: string;
  /** Existing open_question block id in the spec (keeps comments/anchors across re-generation). */
  specBlockId: string | null;
  area: string;
  text: string;
  blocking: boolean;
  status: "open" | "answered" | "assumed" | "dismissed";
  answer: string;
  /** Who gave the answer, shown in the register ("Answered items stay listed with the answer and who gave it"). */
  answeredBy: string;
  defaultAssumption: string;
  whyItMatters: string;
}

export interface DocumentInput {
  outline: OutlineOutput;
  /** Keyed by house section key or `module:<CODE>`. */
  drafts: ReadonlyMap<string, SectionDraft>;
  evidence: ReadonlyMap<string, EvidenceEntry>;
  /** The question register BEFORE this generation (generation adds the drafts' new questions to it). */
  register: RegisterRow[];
  audienceNames: string;
}

export interface AssembledDocument {
  blocks: Block[];
  verification: VerificationRow[];
  /** module heading block id → module code (persist as gen_modules.heading_block_id). */
  moduleHeadings: Map<string, string>;
  /** story blockId → requirement blockIds it satisfies; turned into reqKey traces after key allocation. */
  traceLinks: Map<string, string[]>;
  /** Questions the drafts raised: insert into gen_questions (source "generation"); they are already rendered in the register section. */
  newQuestions: (ExtractedQuestion & { blockId: string })[];
}

/** Register row → open_question block. "Default if no answer" is always printed (doc-outlines open_questions rule). */
export function questionBlock(q: { area: string; text: string; blocking: boolean; status: RegisterRow["status"]; answer: string; answeredBy: string; whyItMatters: string; defaultAssumption: string }, id?: string): Block {
  const why = [q.whyItMatters, q.defaultAssumption ? `Default if no answer: ${q.defaultAssumption}` : ""].filter(Boolean).join(" ");
  return {
    ...base(id),
    type: "open_question",
    text: q.text,
    area: q.area,
    owner: "Client",
    blocking: q.blocking,
    status: q.status === "dismissed" ? "assumed" : q.status,
    answer: q.answer ? `${q.answer}${q.answeredBy ? ` (${q.answeredBy})` : ""}` : "",
    whyItMatters: why,
  };
}

export function assembleDocument(input: DocumentInput): AssembledDocument {
  const blocks: Block[] = [];
  const verification: VerificationRow[] = [];
  const moduleHeadings = new Map<string, string>();
  const traceLinks = new Map<string, string[]>();
  const glossary = new Map<string, Block>();
  const assumptions: Block[] = [];
  const risks: Block[] = [];
  const questions: ExtractedQuestion[] = [];
  const oos: { item: string; later: boolean }[] = [];
  const included = (key: string) => input.outline.sections.find((s) => s.key === key)?.include !== false;

  const absorb = (a: AssembledSection) => {
    verification.push(...a.verification);
    for (const g of a.glossary) if (g.type === "glossary_term" && !glossary.has(g.term.toLowerCase())) glossary.set(g.term.toLowerCase(), g);
    assumptions.push(...a.assumptions);
    risks.push(...a.risks);
    questions.push(...a.questions);
    oos.push(...a.outOfScope);
    for (const [storyId, locals] of a.satisfies) traceLinks.set(storyId, locals.map((l) => a.localIds.get(l)).filter((x): x is string => Boolean(x)));
  };
  const markers = new Map<string, number>(); // where central items are inserted, by section key

  for (const s of HOUSE_OUTLINE) {
    if (s.mode === "fixed") {
      blocks.push(...fixedSection(s.key, input));
      continue;
    }
    if (s.mode === "register") {
      blocks.push(heading(s.title, 1, "open_questions"));
      markers.set("open_questions", blocks.length);
      continue;
    }
    if (s.mode === "modules") {
      blocks.push(heading(s.title, 1));
      for (const m of input.outline.modules) {
        const h = heading(m.name, 2, "module", cls(m.classification));
        moduleHeadings.set(h.id, m.code);
        blocks.push(h);
        const d = input.drafts.get(`module:${m.code}`);
        if (!d) {
          blocks.push(callout("warning", "This module section has not been generated yet."));
          continue;
        }
        const a = assembleDraftBody(d, { sectionKey: `module:${m.code}`, evidence: input.evidence }, { module: true, moduleName: m.name });
        absorb(a);
        blocks.push(...a.blocks);
      }
      continue;
    }
    if (s.optional && !included(s.key)) continue;
    const d = input.drafts.get(s.key);
    blocks.push(heading(s.title, 1, s.role as HeadingRole));
    if (!d) {
      blocks.push(callout("warning", "This section has not been generated yet."));
      markers.set(s.key, blocks.length);
      continue;
    }
    const a = assembleDraftBody(d, { sectionKey: s.key, evidence: input.evidence }, { module: false });
    absorb(a);
    if (s.key === "scope") {
      blocks.push(heading("In scope", 2, "scope"), ...a.blocks);
      markers.set("scope", blocks.length);
      continue;
    }
    blocks.push(...a.blocks);
    if (s.key === "glossary" || s.key === "acd" || s.key === "risks") markers.set(s.key, blocks.length);
  }

  // Central items, inserted from the last marker backwards so earlier indexes stay valid.
  const seen = new Set<string>();
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const uniq = (xs: { item: string; later: boolean }[]) => xs.filter((x) => (seen.has(norm(x.item)) ? false : (seen.add(norm(x.item)), true)));
  const excluded = uniq(oos.filter((o) => !o.later));
  const later = uniq(oos.filter((o) => o.later));
  const qBlocks: { q: ExtractedQuestion | RegisterRow; block: Block }[] = [
    ...input.register.filter((r) => r.status !== "dismissed").map((r) => ({ q: r, block: questionBlock(r, r.specBlockId ?? undefined) })),
    ...questions.filter((q) => !input.register.some((r) => norm(r.text) === norm(q.text))).map((q) => ({ q, block: questionBlock({ ...q, status: "open", answer: "", answeredBy: "" }, q.existingBlockId ?? undefined) })),
  ];
  const inserts: [string, Block[]][] = [
    ["scope", [heading("Out of scope", 2, "out_of_scope"), para(FIXED_TEXT.outOfScopeLead), list(excluded.map((o) => o.item)), ...(later.length ? [heading("Later, not now", 2), list(later.map((o) => o.item))] : [])]],
    ["glossary", [...glossary.values()].sort((a, b) => (a.type === "glossary_term" && b.type === "glossary_term" ? a.term.localeCompare(b.term) : 0))],
    ["acd", assumptions],
    ["risks", risks],
    ["open_questions", qBlocks.map((x) => x.block)],
  ];
  for (const [key, items] of inserts.sort((a, b) => (markers.get(b[0]) ?? 0) - (markers.get(a[0]) ?? 0))) {
    const at = markers.get(key);
    if (at !== undefined && items.length) blocks.splice(at, 0, ...items);
  }

  const newQuestions = qBlocks.filter((x) => !("id" in x.q)).map((x) => ({ ...(x.q as ExtractedQuestion), blockId: x.block.id }));
  return { blocks: normalizeParents(blocks), verification, moduleHeadings, traceLinks, newQuestions };
}

/** After SPECS allocates keys: story.traces = reqKeys of the requirements it satisfies. Re-save through prepareBody. */
export function fillTraces(blocks: readonly Block[], links: ReadonlyMap<string, string[]>): Block[] {
  const keyOf = new Map(blocks.filter(isRequirementLike).map((b) => [b.id, b.reqKey]));
  return blocks.map((b) => {
    if (b.type !== "user_story") return b;
    const keys = (links.get(b.id) ?? []).map((id) => keyOf.get(id)).filter((k): k is string => Boolean(k));
    return keys.length ? { ...b, traces: [...new Set([...b.traces, ...keys])] } : b;
  });
}

function fixedSection(key: string, input: DocumentInput): Block[] {
  switch (key) {
    case "how_to_read":
      return [
        heading("How to read this document", 1),
        para(FIXED_TEXT.precedence),
        table("Legend", ["Item", "Meaning"], [
          ["REQ, US, NFR", "Requirement, user story, non-functional requirement. Keys are permanent and never reused; withdrawn items stay listed as withdrawn."],
          ["Must / Should / Could / Won't", "Priority (MoSCoW). Won't means not in this release."],
          ["Keep / Connect / Automate / Build", "Keep an existing tool as it is, connect existing tools, automate a manual step, or build something new because nothing existing fits."],
          ["Client stated / Inferred / Assumption / Standard practice", "Where each item comes from. Client-stated items carry the client's own words and where they were said."],
        ]),
        ...(input.audienceNames ? [para(`Written for: ${input.audienceNames}.`)] : []),
      ];
    case "change_control":
      return [
        heading("Change control", 1),
        para(FIXED_TEXT.changeControl),
        list([
          "Who can request a change: the client's named contacts and the company.",
          "Who approves: the client's signatory and the company's project lead.",
          "Each request records: what changes, why, who asked, affected requirement IDs, and the effect on scope and timeline.",
        ]),
      ];
    case "signoff":
      return [heading("Acceptance and sign-off", 1), para(FIXED_TEXT.signoff)];
    default:
      return [];
  }
}

// ------------------------------------------------------------------ Blueprint → blocks (ENG-10)

/**
 * Build Blueprint blocks (DOC-STYLE A1). Each part has a fixed slot ("keep:h", "keep:p", ...); pass
 * `idFor` to give slots stable block ids, so consecutive Blueprint versions of one document diff part
 * by part instead of as a full replacement. Without it ids are random (previews).
 */
export function blueprintBlocks(b: BlueprintOutput, opts: { idFor?: (slot: string) => string } = {}): Block[] {
  const id = (slot: string) => opts.idFor?.(slot);
  const part = (slot: string, title: string, c: Cls, text: string, items: string[]): Block[] => [
    heading(title, 2, "none", c, id(`${slot}:h`)),
    para(text, id(`${slot}:p`)),
    ...(items.length > 1 ? [list(items, "bullet", id(`${slot}:l`))] : []),
  ];
  return normalizeParents([
    heading(b.headline, 1, "none", null, id("headline")),
    para(b.situation, id("situation")),
    ...part("keep", "What to keep", "keep", b.keep.text, b.keep.items.map((x) => x.item)),
    ...part("connect", "What to connect", "connect", b.connect.text, b.connect.items.map((x) => x.item)),
    ...part("automate", "Where automation or AI fits", "automate", b.automate.text, b.automate.items.map((x) => (x.humanCheck ? `${x.item} ${x.humanCheck}` : x.item))),
    ...part("build", "What may need building", "build", b.build.text, b.build.items.map((x) => `${x.item} (${x.condition})`)),
    heading("What still needs discovery", 2, "none", null, id("discovery:h")),
    list(b.discovery, "bullet", id("discovery:l")),
    heading("Proposed next step", 2, "none", null, id("next:h")),
    para(b.nextStep, id("next:p")),
    callout("note", FIXED_TEXT.blueprintDisclaimer, id("disclaimer")),
  ]);
}

/** Stable block id for a Blueprint slot within one document (valid SPECS block id: `bp_` + 24 hex). */
export function blueprintSlotId(documentKey: string, slot: string): string {
  return `bp_${fnv(`${documentKey}|${slot}`)}${fnv(`${slot}|${documentKey}`)}${fnv(`${documentKey}#${slot}`)}`.slice(0, 27);
}

function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

const wc = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** Word budgets from doc-outlines.json → docTypes.blueprint. Out-of-budget parts are warnings in the editor; never auto-truncate. */
export function blueprintBudget(b: BlueprintOutput): { total: number; issues: string[] } {
  const parts: [string, number, number, number][] = [
    ["headline", wc(b.headline), 6, 12],
    ["situation", wc(b.situation), 35, 70],
    ["keep", wc(b.keep.text), 20, 60],
    ["connect", wc(b.connect.text), 20, 60],
    ["automate", wc(b.automate.text), 20, 60],
    ["build", wc(b.build.text), 15, 60],
    ["next step", wc(b.nextStep), 25, 60],
  ];
  const issues = parts.filter(([, n, lo, hi]) => n < lo || n > hi).map(([k, n, lo, hi]) => `${k}: ${n} words (target ${lo}-${hi})`);
  if (b.discovery.length < 2 || b.discovery.length > 5) issues.push(`discovery: ${b.discovery.length} items (target 2-5)`);
  const total = parts.reduce((s, [, n]) => s + n, 0) + b.discovery.reduce((s, x) => s + wc(x), 0);
  if (total < 250 || total > 450) issues.push(`total: ${total} words (target 250-450)`);
  return { total, issues };
}

// ------------------------------------------------------------------ anchors (consistency, blind reader, rewrite)

/** Render blocks as plain text with short anchors [B001]… so the model can point at blocks without seeing ids. */
export function renderWithAnchors(blocks: readonly Block[]): { text: string; anchorToId: Map<string, string>; idToAnchor: Map<string, string> } {
  const anchorToId = new Map<string, string>();
  const idToAnchor = new Map<string, string>();
  const lines: string[] = [];
  blocks.forEach((b, i) => {
    const a = `B${String(i + 1).padStart(3, "0")}`;
    anchorToId.set(a, b.id);
    idToAnchor.set(b.id, a);
    const t = blockToPlainText(b);
    if (t) lines.push(`[${a}] ${t}`);
  });
  return { text: lines.join("\n"), anchorToId, idToAnchor };
}

/** The heading and everything under it until the next heading of the same or a higher level. */
export function sectionRange(blocks: readonly Block[], headingId: string): { start: number; end: number } {
  const start = blocks.findIndex((b) => b.id === headingId);
  if (start < 0 || blocks[start].type !== "heading") throw new Error("Section heading not found");
  const level = (blocks[start] as HeadingBlock).level;
  let end = start + 1;
  while (end < blocks.length) {
    const b = blocks[end];
    if (b.type === "heading" && b.level <= level) break;
    end += 1;
  }
  return { start, end };
}

export function rangeHashes(blocks: readonly Block[]): Record<string, string> {
  return Object.fromEntries(blocks.map((b) => [b.id, textFingerprint(JSON.stringify(b))]));
}

export interface RewriteSuggestion {
  headingId: string;
  /** Fingerprints of the section's blocks when the suggestion was made (stale check on accept). */
  baseHashes: Record<string, string>;
  proposed: Block[];
  /** New central items the rewrite introduced; appended to their sections on accept. */
  side: { glossary: Block[]; assumptions: Block[]; risks: Block[]; questions: ExtractedQuestion[] };
  verification: VerificationRow[];
  withdrawn: string[];
  /** story blockId → requirement blockIds (new localIds); run fillTraces after SPECS allocates keys on accept. */
  traceLinks: Map<string, string[]>;
}

/**
 * SPEC-05: build a suggestion for one section. Never writes the draft. Keyed requirement-like
 * blocks the model dropped are KEPT and marked withdrawn (visible in the diff, reversible by
 * rejecting), so a rewrite can never silently delete a requirement or reuse its key.
 */
export function buildRewriteSuggestion(current: readonly Block[], headingId: string, draft: SectionDraft, evidence: ReadonlyMap<string, EvidenceEntry>): RewriteSuggestion {
  const { start, end } = sectionRange(current, headingId);
  const range = current.slice(start, end);
  const { anchorToId } = renderWithAnchors(range);
  const anchors = new Map<string, Block>();
  for (const [a, id] of anchorToId) anchors.set(a, range.find((b) => b.id === id)!);
  const head = range[0] as HeadingBlock;
  const isModule = head.role === "module";
  const a = assembleDraftBody(draft, { sectionKey: draft.sectionKey, evidence, anchors }, { module: isModule, moduleName: head.text });
  // Keep ids of code-generated sub-headings and unchanged acceptance criteria so the diff shows only real changes.
  const oldHeadings = new Map(range.filter((b): b is HeadingBlock => b.type === "heading" && b.id !== headingId).map((b) => [b.text, b.id]));
  const oldPlain = new Map(range.filter((b) => b.type === "paragraph" || b.type === "list").map((b) => [blockToPlainText(b), b.id]));
  const body = a.blocks.map((b): Block => {
    if (b.type === "heading" && oldHeadings.has(b.text)) return { ...b, id: oldHeadings.get(b.text)! };
    if ((b.type === "paragraph" || b.type === "list") && oldPlain.has(blockToPlainText(b))) return { ...b, id: oldPlain.get(blockToPlainText(b))! };
    if (b.type === "user_story") {
      const old = range.find((x) => x.id === b.id);
      if (old?.type === "user_story") {
        const sig = (c: { kind: string; given: string; when: string; then: string }) => `${c.kind}|${c.given}|${c.when}|${c.then}`;
        const oldIds = new Map(old.acceptanceCriteria.map((c) => [sig(c), c.id]));
        const keyRefs = (a.satisfies.get(b.id) ?? []).filter((x) => /^(REQ|US|NFR)-[A-Z0-9]+-\d+$/.test(x));
        return { ...b, traces: [...new Set([...old.traces, ...keyRefs])], acceptanceCriteria: b.acceptanceCriteria.map((c) => ({ ...c, id: oldIds.get(sig(c)) ?? c.id })) };
      }
    }
    return b;
  });
  const kept = new Set(body.map((b) => b.id));
  const withdrawn = range.filter((b) => isRequirementLike(b) && b.reqKey && !kept.has(b.id)).map((b) => (isRequirementLike(b) ? { ...b, status: "withdrawn" as const } : b));
  const newHead: Block = isModule && draft.classification !== "none" ? { ...head, classification: cls(draft.classification) } : head;
  const traceLinks = new Map<string, string[]>();
  for (const [storyId, locals] of a.satisfies) traceLinks.set(storyId, locals.map((l) => a.localIds.get(l)).filter((x): x is string => Boolean(x)));
  return {
    headingId,
    traceLinks,
    baseHashes: rangeHashes(range),
    proposed: [newHead, ...body, ...withdrawn],
    side: { glossary: a.glossary, assumptions: a.assumptions, risks: a.risks, questions: a.questions },
    verification: a.verification,
    withdrawn: withdrawn.map((b) => b.id),
  };
}

/** Append blocks at the end of the level-1 section with the given heading role. */
function appendToRole(blocks: Block[], role: HeadingRole, items: Block[]): Block[] {
  if (!items.length) return blocks;
  const h = blocks.find((b) => b.type === "heading" && b.level === 1 && b.role === role);
  if (!h) return blocks;
  const { end } = sectionRange(blocks, h.id);
  return [...blocks.slice(0, end), ...items, ...blocks.slice(end)];
}

/**
 * Accept: only if the section is unchanged since the suggestion was made. Returns the new full
 * block list (side items appended to Glossary / ACD / Risks / Open questions) and the new
 * questions to insert into the register.
 */
export function applyRewriteSuggestion(current: readonly Block[], s: RewriteSuggestion): { ok: true; blocks: Block[]; newQuestions: (ExtractedQuestion & { blockId: string })[] } | { ok: false; reason: "stale" } {
  const { start, end } = sectionRange(current, s.headingId);
  const now = rangeHashes(current.slice(start, end));
  const same = Object.keys(now).length === Object.keys(s.baseHashes).length && Object.entries(now).every(([id, h]) => s.baseHashes[id] === h);
  if (!same) return { ok: false, reason: "stale" };
  let blocks: Block[] = [...current.slice(0, start), ...s.proposed, ...current.slice(end)];
  blocks = appendToRole(blocks, "glossary", s.side.glossary);
  blocks = appendToRole(blocks, "assumptions", s.side.assumptions);
  blocks = appendToRole(blocks, "risks", s.side.risks);
  const qs = s.side.questions.map((q) => ({ ...q, block: questionBlock({ ...q, status: "open", answer: "", answeredBy: "" }, q.existingBlockId ?? undefined) }));
  blocks = appendToRole(blocks, "open_questions", qs.map((q) => q.block));
  return { ok: true, blocks: normalizeParents(blocks), newQuestions: qs.map(({ block, ...q }) => ({ ...q, blockId: block.id })) };
}

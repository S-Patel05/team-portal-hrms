/**
 * GENERATION KIT: ambiguity / completeness score (ENG-06), deterministic lint, the 8 baseline
 * gates + blind-reader check (SPEC-08, SPEC-12).
 *
 * Copy to `src/modules/generation/model/scoring.ts`. CLIENT-SAFE and pure: the same function
 * runs in the worker (persisted with the run) and in the browser (live panel while editing).
 *
 * The score is computed from STRUCTURED data (register, blocks, findings), never from a
 * model's impression. Every number shown in the UI comes with its metric rows so a manager
 * can see exactly why an area scores what it scores ("Publish the formula in the UI").
 */
import { isRequirementLike, type Block, type UserStoryBlock } from "@/modules/specs/model/blocks";
import { evaluateGates, undefinedAcronyms, type GateIssue, type GateResult } from "@/modules/specs/model/gates";
import { blockText, textFingerprint } from "@/modules/specs/model/text";
import type { Understanding } from "./schemas";

// ------------------------------------------------------------------ formula

export const METRICS = {
  open_questions: { weight: 0.25, label: "Open questions", formula: "min(1, (3 x blocking + non-blocking without a default) / 6)" },
  conflicts: { weight: 0.1, label: "Unresolved conflicts", formula: "min(1, conflicts / 2)" },
  ac_coverage: { weight: 0.15, label: "Acceptance-criteria coverage", formula: "stories missing a happy or negative criterion (or a boundary one where limits are mentioned) / stories" },
  nfr_measurable: { weight: 0.1, label: "Measurable NFRs", formula: "NFRs missing metric, numeric threshold, condition or method / NFRs" },
  undefined_terms: { weight: 0.1, label: "Undefined terms", formula: "min(1, undefined terms / 5)" },
  assumptions: { weight: 0.1, label: "Unacknowledged assumptions", formula: "unacknowledged assumptions / assumptions" },
  vague_wording: { weight: 0.05, label: "Vague wording", formula: "min(1, weak-word hits per 1,000 words / 10)" },
  traceability: { weight: 0.05, label: "Traceability", formula: "untraced items / items (no verified evidence, or story satisfying no requirement)" },
  blind_reader: { weight: 0.1, label: "Blind-reader guesses", formula: "min(1, (2 x blocking + major) / 6) over unresolved findings" },
} as const;
export type MetricId = keyof typeof METRICS;

export const BANDS = [
  { id: "ready", max: 15, label: "Ready" },
  { id: "needs_answers", max: 35, label: "Needs answers" },
  { id: "not_ready", max: 100, label: "Not ready" },
] as const;
/** An area must be at or below this to count as baseline-ready (shown, not enforced by SPECS). */
export const AREA_READY_THRESHOLD = 20;

export interface MetricRow {
  metric: MetricId;
  label: string;
  /** Raw inputs, e.g. { blocking: 1, nonBlocking: 2 }. */
  inputs: Record<string, number>;
  penalty: number; // 0..1
  weight: number;
  contribution: number; // weight * penalty / sum(applicable weights) * 100
  formula: string;
}

export interface AreaScore {
  area: string;
  ambiguity: number; // 0..100, lower is better
  readiness: number; // 100 - ambiguity
  band: (typeof BANDS)[number]["id"];
  rows: MetricRow[];
}

export interface ProjectScore {
  stage: "understanding" | "spec";
  overall: number; // weighted mean of area ambiguity (weight = items in area, min 1)
  worstArea: string | null;
  areas: AreaScore[];
  /** Every area at or below AREA_READY_THRESHOLD. Baseline-ready = this AND evaluateExtendedGates().passed. */
  allAreasWithinThreshold: boolean;
}

type MetricInput = { metric: MetricId; inputs: Record<string, number>; penalty: number } | null;

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function scoreArea(area: string, inputs: MetricInput[]): AreaScore {
  const applicable = inputs.filter((x): x is NonNullable<MetricInput> => x !== null);
  const wsum = applicable.reduce((s, x) => s + METRICS[x.metric].weight, 0) || 1;
  const rows: MetricRow[] = applicable.map((x) => ({
    metric: x.metric,
    label: METRICS[x.metric].label,
    inputs: x.inputs,
    penalty: r1(clamp01(x.penalty) * 100) / 100,
    weight: METRICS[x.metric].weight,
    contribution: r1((METRICS[x.metric].weight * clamp01(x.penalty) * 100) / wsum),
    formula: METRICS[x.metric].formula,
  }));
  const ambiguity = Math.round(rows.reduce((s, r) => s + r.contribution, 0));
  const band = BANDS.find((b) => ambiguity <= b.max)!.id;
  return { area, ambiguity, readiness: 100 - ambiguity, band, rows };
}

// ------------------------------------------------------------------ register (shared by both stages)

export interface RegisterQuestion {
  id: string;
  area: string;
  blocking: boolean;
  status: "open" | "answered" | "assumed" | "dismissed";
  defaultAssumption: string;
  /** Understanding ids this question resolves (U#, X#). */
  resolves: string[];
}

function questionMetric(qs: RegisterQuestion[], extraBlocking = 0, extraNonBlocking = 0): MetricInput {
  const open = qs.filter((q) => q.status === "open");
  const blocking = open.filter((q) => q.blocking).length + extraBlocking;
  const nonBlocking = open.filter((q) => !q.blocking && !q.defaultAssumption.trim()).length + extraNonBlocking;
  return { metric: "open_questions", inputs: { blocking, nonBlocking }, penalty: (3 * blocking + nonBlocking) / 6 };
}

// ------------------------------------------------------------------ stage U: from the structured understanding

export interface UnderstandingScoreInput {
  understanding: Understanding;
  register: RegisterQuestion[];
  /** Evidence verification results per understanding item id (from quotes.ts). */
  evidenceOk: ReadonlyMap<string, boolean>;
}

export function scoreUnderstanding({ understanding: u, register, evidenceOk }: UnderstandingScoreInput): ProjectScore {
  const areas = new Set<string>(["goals", "scope", "people", "data", "integrations", "nfr", "operations", ...u.modules.map((m) => m.code)]);
  for (const x of u.unknowns) areas.add(x.area);
  for (const q of register) areas.add(q.area);
  const resolvedByQuestion = new Set(register.filter((q) => q.status !== "open").flatMap((q) => q.resolves));
  const askedFor = new Set(register.flatMap((q) => q.resolves));

  const itemsByArea = new Map<string, { id: string; evidence: unknown[] }[]>();
  const push = (area: string, item: { id: string; evidence: unknown[] }) => itemsByArea.set(area, [...(itemsByArea.get(area) ?? []), item]);
  u.goals.forEach((g) => push("goals", g));
  u.actors.forEach((a) => push("people", a));
  u.dataEntities.forEach((d) => push("data", d));
  u.integrations.forEach((i) => push("integrations", i));
  u.currentSystems.forEach((s) => push("integrations", s));
  u.constraints.forEach((c) => push(c.kind === "compliance" || c.kind === "technical" ? "nfr" : "scope", c));
  u.modules.forEach((m) => push(m.code, m));

  const out: AreaScore[] = [];
  for (const area of [...areas].sort()) {
    const unknowns = u.unknowns.filter((x) => x.area === area && !resolvedByQuestion.has(x.id) && !askedFor.has(x.id));
    const q = questionMetric(
      register.filter((x) => x.area === area),
      unknowns.filter((x) => x.impact === "blocking").length,
      unknowns.filter((x) => x.impact === "important").length,
    );
    const conflicts = u.conflicts.filter((c) => !resolvedByQuestion.has(c.id) && c.evidenceIds.length > 0 && conflictArea(c.description, u) === area).length;
    const items = itemsByArea.get(area) ?? [];
    const untraced = items.filter((i) => i.evidence.length === 0 || evidenceOk.get(i.id) === false).length;
    const undefinedTerms = area === "scope" ? u.terms.filter((t) => !t.meaning.trim()).length : 0;
    out.push(
      scoreArea(area, [
        q,
        { metric: "conflicts", inputs: { conflicts }, penalty: conflicts / 2 },
        area === "scope" ? { metric: "undefined_terms", inputs: { undefinedTerms }, penalty: undefinedTerms / 5 } : null,
        items.length ? { metric: "traceability", inputs: { untraced, items: items.length }, penalty: untraced / items.length } : null,
      ]),
    );
  }
  return finish("understanding", out, (a) => Math.max(1, (itemsByArea.get(a)?.length ?? 0) + u.unknowns.filter((x) => x.area === a).length));
}

/** A conflict belongs to the first module whose code or name it mentions, else "scope". */
function conflictArea(description: string, u: Understanding): string {
  const d = description.toLowerCase();
  const m = u.modules.find((x) => d.includes(x.name.toLowerCase()) || new RegExp(`\\b${x.code.toLowerCase()}\\b`).test(d));
  return m?.code ?? "scope";
}

// ------------------------------------------------------------------ deterministic lint over spec blocks

/**
 * Lexicons. Builders: pass doc-outlines.json → lint.vagueTerms / lint.voiceBannedPhrases (DOC-STYLE
 * kit) merged with these defaults. Vague hits are FLAGS for a human (SPEC-12 findings), never an
 * auto-fail. Banned phrases are rewritten before a draft is saved (one repair call, GENERATION-KIT §8).
 */
export interface Lexicon {
  vague: string[];
  banned: string[];
}
export const WEAK_WORDS = [
  "fast", "quick", "quickly", "easy", "easily", "simple", "intuitive", "user-friendly", "user friendly", "flexible", "robust", "scalable",
  "seamless", "seamlessly", "modern", "adequate", "appropriate", "as needed", "if necessary", "and/or", "etc", "such as", "e.g.",
  "similar to", "tbd", "some", "many", "few", "several", "should be able to", "support", "handle", "optimize", "minimal", "efficient",
  "better", "faster", "real-time", "real time", "properly", "correctly", "normal", "reasonable", "secure",
];
export const DEFAULT_LEXICON: Lexicon = { vague: WEAK_WORDS, banned: ["seamless", "cutting-edge", "state-of-the-art", "world-class", "game-changing", "effortless", "guaranteed", "best-in-class", "leverage", "AI-powered"] };
const lexRe = (words: string[]) => new RegExp(`(^|[^a-z])(${[...new Set(words.map((w) => w.toLowerCase().replace(/\.$/, "")))].map((w) => w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})(?=[^a-z]|$)`, "gi");
const reCache = new Map<string, RegExp>();
function cachedRe(words: string[]): RegExp {
  const k = words.join("\u0001");
  let r = reCache.get(k);
  if (!r) {
    r = lexRe(words);
    reCache.set(k, r);
  }
  return r;
}
const LIMIT_RE = /\d|\b(limit|maximum|minimum|max|min|threshold|up to|at least|at most|within|overdue|expires?|deadline)\b/i;

export interface LintFinding {
  rule: "weak_word" | "banned_phrase" | "not_singular" | "missing_negative" | "missing_boundary" | "nfr_not_numeric" | "orphan_story" | "module_without_story" | "persona_unknown" | "duplicate_title";
  blockId: string;
  severity: "blocking" | "major" | "minor";
  message: string;
}

export function weakWordHits(text: string, words: string[] = WEAK_WORDS): string[] {
  return [...text.matchAll(cachedRe(words))].map((m) => m[2].toLowerCase());
}

export function storyCoverage(s: UserStoryBlock): { happy: boolean; negative: boolean; boundaryNeeded: boolean; boundary: boolean } {
  const complete = s.acceptanceCriteria.filter((c) => c.given.trim() && c.when.trim() && c.then.trim());
  const text = [s.iWant, s.soThat, ...complete.map((c) => `${c.given} ${c.when} ${c.then}`)].join(" ");
  return {
    happy: complete.some((c) => c.kind === "happy"),
    negative: complete.some((c) => c.kind === "negative"),
    boundaryNeeded: LIMIT_RE.test(text),
    boundary: complete.some((c) => c.kind === "boundary"),
  };
}

/** Module sections = level-2 headings with role "module" (assembler output). Returns blockId → module heading id. */
export function moduleOf(blocks: readonly Block[]): Map<string, string | null> {
  const map = new Map<string, string | null>();
  let current: string | null = null;
  for (const b of blocks) {
    if (b.type === "heading" && b.level <= 2) current = b.role === "module" ? b.id : null;
    map.set(b.id, current);
  }
  return map;
}

export function lintSpec(blocks: readonly Block[], lexicon: Lexicon = DEFAULT_LEXICON): LintFinding[] {
  const out: LintFinding[] = [];
  const active = blocks.filter((b) => !isRequirementLike(b) || b.status !== "withdrawn");
  const mod = moduleOf(active);
  const stakeholderText = stakeholdersText(active);
  const titles = new Map<string, string>();
  for (const b of active) {
    const banned = weakWordHits(blockText(b), lexicon.banned);
    if (banned.length) out.push({ rule: "banned_phrase", blockId: b.id, severity: "major", message: `House voice: remove ${[...new Set(banned)].join(", ")}` });
    if (isRequirementLike(b)) {
      const hits = weakWordHits(blockText(b), lexicon.vague);
      if (hits.length) out.push({ rule: "weak_word", blockId: b.id, severity: "minor", message: `Vague wording: ${[...new Set(hits)].join(", ")}` });
      const key = `${mod.get(b.id) ?? ""}|${b.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
      if (titles.has(key)) out.push({ rule: "duplicate_title", blockId: b.id, severity: "major", message: `Same title as another item in this module: "${b.title}"` });
      titles.set(key, b.id);
    }
    if (b.type === "requirement") {
      const shalls = (b.statement.match(/\bshall\b/gi) ?? []).length;
      if (shalls !== 1 || /\band\/or\b/i.test(b.statement)) {
        out.push({ rule: "not_singular", blockId: b.id, severity: "major", message: shalls === 0 ? 'Statement has no "shall".' : 'Statement should state exactly one behaviour (one "shall", no "and/or").' });
      }
    }
    if (b.type === "user_story") {
      const c = storyCoverage(b);
      if (!c.negative) out.push({ rule: "missing_negative", blockId: b.id, severity: "major", message: "No negative-path acceptance criterion." });
      if (c.boundaryNeeded && !c.boundary) out.push({ rule: "missing_boundary", blockId: b.id, severity: "minor", message: "Mentions a limit or number but has no boundary criterion." });
      if (!mod.get(b.id)) out.push({ rule: "orphan_story", blockId: b.id, severity: "major", message: "Story is not inside a module section." });
      const persona = b.asA.toLowerCase().replace(/^(an?|the)\s+/, "").trim();
      if (persona && !stakeholderText.includes(persona)) out.push({ rule: "persona_unknown", blockId: b.id, severity: "minor", message: `Persona "${b.asA}" is not defined in Stakeholders and personas.` });
    }
    if (b.type === "nfr" && !/\d/.test(b.threshold)) out.push({ rule: "nfr_not_numeric", blockId: b.id, severity: "major", message: "Threshold has no number." });
  }
  for (const h of active) {
    if (h.type !== "heading" || h.role !== "module" || h.classification === "keep") continue;
    const hasStory = active.some((b) => b.type === "user_story" && mod.get(b.id) === h.id);
    if (!hasStory) out.push({ rule: "module_without_story", blockId: h.id, severity: "blocking", message: `Module "${h.text}" has no user stories.` });
  }
  return out;
}

function stakeholdersText(blocks: readonly Block[]): string {
  const parts: string[] = [];
  let inSection = false;
  for (const b of blocks) {
    if (b.type === "heading" && b.level === 1) inSection = /stakeholder|persona/i.test(b.text);
    if (inSection || b.type === "glossary_term") parts.push(blockText(b));
  }
  return parts.join("\n").toLowerCase();
}

// ------------------------------------------------------------------ stage S: score over spec blocks

export interface BlindFinding {
  id: string;
  moduleCode: string;
  blockId: string | null;
  severity: "blocking" | "major" | "minor";
  status: "open" | "resolved" | "dismissed";
}

export interface ConflictFinding {
  blockIds: string[];
  status: "open" | "resolved" | "dismissed";
}

export interface SpecScoreInput {
  blocks: readonly Block[];
  /** module heading block id → module code (generation keeps this mapping). */
  moduleCodes: ReadonlyMap<string, string>;
  blind: BlindFinding[];
  conflicts: ConflictFinding[];
  lexicon?: Lexicon;
}

export function scoreSpec({ blocks, moduleCodes, blind, conflicts, lexicon }: SpecScoreInput): ProjectScore {
  const active = blocks.filter((b) => !isRequirementLike(b) || b.status !== "withdrawn");
  const mod = moduleOf(active);
  const top = new Map<string, string>(); // blockId → level-1 section role/text
  let cur = "general";
  for (const b of active) {
    if (b.type === "heading" && b.level === 1) cur = b.role !== "none" ? b.role : "general";
    top.set(b.id, cur);
  }
  const areaOf = (b: Block): string => {
    const m = mod.get(b.id);
    if (m) return moduleCodes.get(m) ?? m;
    if (b.type === "open_question" && b.area.trim()) return b.area.trim();
    const t = top.get(b.id) ?? "general";
    return t === "out_of_scope" ? "scope" : t === "glossary" || t === "assumptions" || t === "risks" || t === "open_questions" ? "scope" : t;
  };
  const byArea = new Map<string, Block[]>();
  for (const b of active) byArea.set(areaOf(b), [...(byArea.get(areaOf(b)) ?? []), b]);
  const lint = lintSpec(active, lexicon);
  const undefinedByBlock = new Map<string, number>();
  for (const [, ids] of undefinedAcronyms(active)) for (const id of ids) undefinedByBlock.set(id, (undefinedByBlock.get(id) ?? 0) + 1);

  const out: AreaScore[] = [];
  for (const [area, items] of [...byArea.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const ids = new Set(items.map((b) => b.id));
    const qs: RegisterQuestion[] = items
      .filter((b): b is Extract<Block, { type: "open_question" }> => b.type === "open_question")
      .map((b) => ({ id: b.id, area, blocking: b.blocking, status: b.status, defaultAssumption: b.status === "assumed" ? "assumed" : "", resolves: [] }));
    const stories = items.filter((b): b is UserStoryBlock => b.type === "user_story");
    const uncovered = stories.filter((s) => {
      const c = storyCoverage(s);
      return !c.happy || !c.negative || (c.boundaryNeeded && !c.boundary);
    }).length;
    const nfrs = items.filter((b) => b.type === "nfr");
    const unmeasurable = nfrs.filter((b) => b.type === "nfr" && (!b.metric.trim() || !/\d/.test(b.threshold) || !b.condition.trim() || !b.method.trim())).length;
    const assumptions = items.filter((b) => b.type === "assumption");
    const unack = assumptions.filter((b) => b.type === "assumption" && !b.acknowledged).length;
    const words = items.reduce((s, b) => s + blockText(b).split(/\s+/).filter(Boolean).length, 0);
    const weak = lint.filter((f) => f.rule === "weak_word" && ids.has(f.blockId)).length;
    const reqLike = items.filter(isRequirementLike);
    const untraced = reqLike.filter((b) => !b.provenance.sourceRef && b.provenance.kind !== "standard_practice" && !(b.provenance.note ?? "").trim()).length +
      lint.filter((f) => (f.rule === "orphan_story" || f.rule === "module_without_story") && ids.has(f.blockId)).length;
    const undefinedTerms = items.reduce((s, b) => s + (undefinedByBlock.get(b.id) ?? 0), 0);
    const openBlind = blind.filter((f) => f.status === "open" && (f.moduleCode === area || (f.blockId !== null && ids.has(f.blockId))));
    const openConflicts = conflicts.filter((c) => c.status === "open" && c.blockIds.some((id) => ids.has(id))).length;

    out.push(
      scoreArea(area, [
        questionMetric(qs),
        { metric: "conflicts", inputs: { conflicts: openConflicts }, penalty: openConflicts / 2 },
        stories.length ? { metric: "ac_coverage", inputs: { uncovered, stories: stories.length }, penalty: uncovered / stories.length } : null,
        nfrs.length ? { metric: "nfr_measurable", inputs: { unmeasurable, nfrs: nfrs.length }, penalty: unmeasurable / nfrs.length } : null,
        reqLike.length || area === "scope" ? { metric: "undefined_terms", inputs: { undefinedTerms }, penalty: undefinedTerms / 5 } : null,
        assumptions.length ? { metric: "assumptions", inputs: { unacknowledged: unack, assumptions: assumptions.length }, penalty: unack / assumptions.length } : null,
        words >= 50 ? { metric: "vague_wording", inputs: { hits: weak, words }, penalty: ((weak / words) * 1000) / 10 } : null,
        reqLike.length ? { metric: "traceability", inputs: { untraced, items: reqLike.length }, penalty: untraced / reqLike.length } : null,
        moduleCodes.size && [...moduleCodes.values()].includes(area)
          ? {
              metric: "blind_reader",
              inputs: { blocking: openBlind.filter((f) => f.severity === "blocking").length, major: openBlind.filter((f) => f.severity === "major").length },
              penalty: (2 * openBlind.filter((f) => f.severity === "blocking").length + openBlind.filter((f) => f.severity === "major").length) / 6,
            }
          : null,
      ]),
    );
  }
  return finish("spec", out, (a) => Math.max(1, (byArea.get(a) ?? []).filter(isRequirementLike).length));
}

function finish(stage: ProjectScore["stage"], areas: AreaScore[], weightOf: (area: string) => number): ProjectScore {
  const wsum = areas.reduce((s, a) => s + weightOf(a.area), 0) || 1;
  const overall = Math.round(areas.reduce((s, a) => s + a.ambiguity * weightOf(a.area), 0) / wsum);
  const worst = [...areas].sort((a, b) => b.ambiguity - a.ambiguity)[0] ?? null;
  return { stage, overall, worstArea: worst?.area ?? null, areas, allAreasWithinThreshold: areas.every((a) => a.ambiguity <= AREA_READY_THRESHOLD) };
}

// ------------------------------------------------------------------ the 8 baseline gates + blind-reader check

export type ExtendedGateId =
  | "open_questions"
  | "requirement_quality"
  | "acceptance_criteria"
  | "nfr_measurable"
  | "glossary_actors"
  | "traceability"
  | "assumptions"
  | "out_of_scope"
  | "blind_reader";

export interface ExtendedGateResult extends Omit<GateResult, "id"> {
  id: ExtendedGateId;
  /** Gate 1-8 = baseline gates; blind_reader = the SPEC-12 pre-baseline check. */
  number: number;
  enforcedBySpecs: boolean;
}

/** Fingerprint of a module section (its H2 and everything under it). Store it with each blind-reader pass. */
export function moduleSectionHash(blocks: readonly Block[], headingId: string): string {
  const start = blocks.findIndex((b) => b.id === headingId);
  if (start < 0) return "";
  let end = start + 1;
  while (end < blocks.length && !(blocks[end].type === "heading" && (blocks[end] as Extract<Block, { type: "heading" }>).level <= 2)) end += 1;
  return textFingerprint(JSON.stringify(blocks.slice(start, end)));
}

/**
 * `blindPasses`: module code → moduleSectionHash recorded when its blind-reader pass ran
 * (persist on the review run). When omitted, a module counts as reviewed if it has any finding.
 */
export function evaluateExtendedGates(
  blocks: readonly Block[],
  blind: BlindFinding[],
  moduleCodes: ReadonlyMap<string, string>,
  lexicon: Lexicon = DEFAULT_LEXICON,
  blindPasses?: ReadonlyMap<string, string>,
): { passed: boolean; failing: number; gates: ExtendedGateResult[] } {
  const base = evaluateGates(blocks);
  const g = (id: string) => base.gates.find((x) => x.id === id)!;
  const lint = lintSpec(blocks, lexicon);
  const label = (id: string) => {
    const b = blocks.find((x) => x.id === id);
    return b && isRequirementLike(b) ? `${b.reqKey ?? "New"} ${b.title}` : b ? blockText(b).slice(0, 80) : id;
  };
  const issues = (rules: LintFinding["rule"][]): GateIssue[] => lint.filter((f) => rules.includes(f.rule)).map((f) => ({ blockId: f.blockId, label: `${label(f.blockId)}: ${f.message}` }));

  const reqQuality = [...g("requirements_complete").issues, ...issues(["not_singular", "duplicate_title"])];
  const ac = [...g("acceptance_criteria").issues, ...issues(["missing_negative", "missing_boundary"])];
  const nfrGate = g("nfr_measurable").issues;
  // The SPECS gate already reports a threshold without a number; keep one issue per block.
  const nfr = [...nfrGate, ...issues(["nfr_not_numeric"]).filter((i) => !nfrGate.some((x) => x.blockId === i.blockId))];
  for (const b of blocks) if (b.type === "nfr" && b.status !== "withdrawn" && !b.condition.trim()) nfr.push({ blockId: b.id, label: `${label(b.id)}: missing condition` });
  const glossary = [...g("glossary").issues, ...issues(["persona_unknown"])];
  const trace: GateIssue[] = [...issues(["orphan_story", "module_without_story"])];
  for (const b of blocks) {
    if (!isRequirementLike(b) || b.status === "withdrawn") continue;
    const p = b.provenance;
    if (p.kind === "client_stated" && (!p.quote?.trim() || !p.sourceRef?.trim())) trace.push({ blockId: b.id, label: `${label(b.id)}: client-stated without quote and source` });
    if ((p.kind === "inferred" || p.kind === "assumption") && !p.sourceRef?.trim() && !p.note?.trim()) trace.push({ blockId: b.id, label: `${label(b.id)}: says what it is inferred from` });
  }
  const openBlind = blind.filter((f) => f.status === "open" && f.severity === "blocking");
  const reviewedModules = new Set(blind.map((f) => f.moduleCode));
  const stale = (headingId: string, code: string) =>
    blindPasses ? blindPasses.get(code) !== moduleSectionHash(blocks, headingId) : !reviewedModules.has(code);
  const blindIssues: GateIssue[] = [
    ...openBlind.map((f) => ({ blockId: f.blockId, label: `Blind reader (${f.moduleCode}): unresolved blocking guess` })),
    ...[...moduleCodes.entries()]
      .filter(([headingId, code]) => stale(headingId, code))
      .map(([headingId, code]) => ({ blockId: headingId, label: blindPasses?.has(code) ? `Module ${code} changed since its blind-reader pass` : `Module ${code} has not had a blind-reader pass` })),
  ];

  const mk = (number: number, id: ExtendedGateId, title: string, rule: string, list: GateIssue[], enforcedBySpecs: boolean): ExtendedGateResult => ({ number, id, title, rule, issues: list, passed: list.length === 0, enforcedBySpecs });
  const gates: ExtendedGateResult[] = [
    mk(1, "open_questions", g("open_questions").title, g("open_questions").rule, g("open_questions").issues, true),
    mk(2, "requirement_quality", "Requirements are complete, singular and keyed", "Every requirement has a title, one EARS statement with exactly one “shall”, and a permanent key; no duplicate titles in a module. Vague words are flagged for review, never auto-failed.", reqQuality, false),
    mk(3, "acceptance_criteria", "Every story has happy, negative and boundary criteria", "Each story has a complete happy and negative Given/When/Then criterion, plus a boundary one when it mentions a limit or number.", ac, false),
    mk(4, "nfr_measurable", "Non-functional requirements are measurable", "Each NFR states a metric, a numeric threshold, the condition and a verification method.", nfr, false),
    mk(5, "glossary_actors", "Glossary and personas cover the spec", "Every acronym is defined, every glossary entry has a definition, and every story persona is described in Stakeholders and personas.", glossary, false),
    mk(6, "traceability", "Everything traces to a source and a module", "Client-stated items carry a verified quote and source; other items say what they rest on; every story sits in a module and every non-Keep module has a story.", trace, false),
    mk(7, "assumptions", g("assumptions").title, g("assumptions").rule, g("assumptions").issues, true),
    mk(8, "out_of_scope", g("out_of_scope").title, g("out_of_scope").rule, g("out_of_scope").issues, true),
    mk(9, "blind_reader", "Blind-reader pass is clean", "Every module had a blind-reader pass since its last change, and no blocking guess is unresolved (answer it, turn it into an open question, or dismiss it with a reason).", blindIssues, false),
  ];
  const failing = gates.filter((x) => !x.passed).length;
  return { passed: failing === 0, failing, gates };
}


// ------------------------------------------------------------------ clarifying-question selection (ENG-07)

export const QUESTION_ROUND = { maxPerRound: 7, maxPerArea: 3, similarity: 0.6 } as const;

export interface CandidateQuestion {
  topicKey: string;
  area: string;
  text: string;
  blocking: boolean;
  defaultAssumption: string;
  resolves: string[];
  ambiguityReduction: number;
  clientEffort: number;
}

export interface RankedQuestion<Q extends CandidateQuestion> {
  question: Q;
  priorityScore: number;
  selected: boolean;
  dropReason: "duplicate_topic" | "similar_text" | "area_cap" | "round_cap" | "missing_default" | null;
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9$]{3,}/g) ?? []);
export function jaccard(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter += 1;
  return inter / (A.size + B.size - inter);
}

/**
 * priorityScore = (blocking ? 100 : 0) + 10 x ambiguityReduction + 5 x min(resolves, 4)
 *                 - 3 x clientEffort + areaAmbiguity / 10
 * Then: drop topics already in the register (same topicKey or text Jaccard >= 0.6), drop
 * non-blocking questions without a default, cap 3 per area and 7 per round, blocking first.
 */
export function rankQuestions<Q extends CandidateQuestion>(
  candidates: Q[],
  register: { topicKey: string; text: string }[],
  areaAmbiguity: ReadonlyMap<string, number>,
): RankedQuestion<Q>[] {
  const clampInt = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));
  const ranked = candidates.map((q) => ({
    question: q,
    priorityScore:
      (q.blocking ? 100 : 0) +
      10 * clampInt(q.ambiguityReduction, 1, 3) +
      5 * Math.min(q.resolves.length, 4) -
      3 * clampInt(q.clientEffort, 1, 3) +
      (areaAmbiguity.get(q.area) ?? 0) / 10,
    selected: false,
    dropReason: null as RankedQuestion<Q>["dropReason"],
  }));
  ranked.sort((a, b) => b.priorityScore - a.priorityScore || a.question.topicKey.localeCompare(b.question.topicKey));
  const perArea = new Map<string, number>();
  const taken: { topicKey: string; text: string }[] = [...register];
  let count = 0;
  for (const r of ranked) {
    const q = r.question;
    if (taken.some((t) => t.topicKey === q.topicKey)) r.dropReason = "duplicate_topic";
    else if (taken.some((t) => jaccard(t.text, q.text) >= QUESTION_ROUND.similarity)) r.dropReason = "similar_text";
    else if (!q.blocking && !q.defaultAssumption.trim()) r.dropReason = "missing_default";
    else if ((perArea.get(q.area) ?? 0) >= QUESTION_ROUND.maxPerArea) r.dropReason = "area_cap";
    else if (count >= QUESTION_ROUND.maxPerRound) r.dropReason = "round_cap";
    if (r.dropReason) continue;
    r.selected = true;
    count += 1;
    perArea.set(q.area, (perArea.get(q.area) ?? 0) + 1);
    taken.push({ topicKey: q.topicKey, text: q.text });
  }
  return ranked;
}

/**
 * SPEC-12 findings: deterministic lint + model passes mapped back to block ids. Pure.
 *
 * The model only ever sees short anchors ([B031]); anchors that do not map to a real block
 * are dropped (a finding that points nowhere cannot be acted on). Blind-reader guesses from
 * the developer and estimator personas are merged when they point at the same block and ask
 * a similar question (token Jaccard >= 0.5): one finding, both personas, higher severity.
 */
import type { Block } from "@/modules/specs/model/blocks";
import { DEFAULT_LEXICON, lintSpec, jaccard, type Lexicon, type LintFinding } from "./scoring";
import type { BlindReaderOutput, ConsistencyOutput } from "./schemas";
import { FIXED_TEXT } from "./assemble";

export type Severity = "blocking" | "major" | "minor";
const RANK: Record<Severity, number> = { blocking: 3, major: 2, minor: 1 };
export const maxSeverity = (a: Severity, b: Severity): Severity => (RANK[a] >= RANK[b] ? a : b);

export interface FindingDraft {
  origin: "lint" | "consistency" | "blind_reader";
  kind: string;
  severity: Severity;
  blockIds: string[];
  moduleCode: string | null;
  description: string;
  suggestedFix: string;
  questionForClient: string;
  wouldAssume: string;
  personas: string[];
}

const anchorKey = (a: string) => a.replace(/[[\]\s]/g, "").toUpperCase();

export function mapAnchors(anchors: readonly string[], anchorToId: ReadonlyMap<string, string>): string[] {
  const ids = anchors.map((a) => anchorToId.get(anchorKey(a))).filter((x): x is string => Boolean(x));
  return [...new Set(ids)];
}

export function consistencyFindings(out: ConsistencyOutput, anchorToId: ReadonlyMap<string, string>, moduleOfBlock: ReadonlyMap<string, string | null>): FindingDraft[] {
  const res: FindingDraft[] = [];
  for (const f of out.findings) {
    const blockIds = mapAnchors(f.anchors, anchorToId);
    if (blockIds.length === 0) continue;
    res.push({
      origin: "consistency",
      kind: f.kind,
      severity: f.severity,
      blockIds,
      moduleCode: moduleOfBlock.get(blockIds[0]) ?? null,
      description: f.description,
      suggestedFix: f.suggestedFix,
      questionForClient: f.questionForClient,
      wouldAssume: "",
      personas: [],
    });
  }
  return res;
}

/** Merge the developer and estimator passes for one module. */
export function blindReaderFindings(moduleCode: string, outputs: { persona: string; output: BlindReaderOutput }[], anchorToId: ReadonlyMap<string, string>): FindingDraft[] {
  const merged: (FindingDraft & { question: string })[] = [];
  for (const { persona, output } of outputs) {
    for (const g of output.guesses) {
      const blockIds = mapAnchors([g.anchor], anchorToId);
      if (blockIds.length === 0) continue;
      const same = merged.find((m) => m.blockIds[0] === blockIds[0] && jaccard(m.question, g.question) >= 0.5);
      if (same) {
        if (!same.personas.includes(persona)) same.personas.push(persona);
        same.severity = maxSeverity(same.severity, g.severity);
        continue;
      }
      merged.push({
        origin: "blind_reader",
        kind: g.category,
        severity: g.severity,
        blockIds,
        moduleCode,
        description: g.question,
        question: g.question,
        suggestedFix: "",
        questionForClient: "",
        wouldAssume: g.wouldAssume,
        personas: [persona],
      });
    }
  }
  return merged.map(({ question: _q, ...f }) => f);
}

const LINT_KIND: Record<LintFinding["rule"], string> = {
  weak_word: "vague_wording",
  banned_phrase: "voice",
  not_singular: "not_singular",
  missing_negative: "missing_negative_path",
  missing_boundary: "missing_boundary",
  nfr_not_numeric: "unmeasurable",
  orphan_story: "orphan_story",
  module_without_story: "missing_requirement",
  persona_unknown: "undefined_term",
  duplicate_title: "duplicate",
};

/** the company's own commercial terms never belong in a spec (pricing lives only in the pricing store). */
const COMMERCIAL_RE = /\b(investment|deposit|retainer|down ?payment|instal?ments?|payment (schedule|terms)|milestone payment|fixed[- ]price|free of charge|hourly rate|our fees?)\b/i;

export function commercialHit(text: string): string | null {
  const m = COMMERCIAL_RE.exec(text);
  return m ? m[0] : null;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The house's fixed texts (never generated) say where commercial terms live, e.g. "It does not set prices, payment terms…". */
const FIXED_TEXTS = new Set(Object.values(FIXED_TEXT).map(squash));

/** Deterministic findings (no tokens spent): structure lint and house voice (kit lint with the DOC-STYLE lexicon) plus commercial wording. */
export function deterministicFindings(blocks: readonly Block[], moduleOfBlock: ReadonlyMap<string, string | null>, textOf: (b: Block) => string, lexicon: Lexicon = DEFAULT_LEXICON): FindingDraft[] {
  const out: FindingDraft[] = lintSpec(blocks, lexicon).map((f) => ({
    origin: "lint" as const,
    kind: LINT_KIND[f.rule],
    severity: f.severity,
    blockIds: [f.blockId],
    moduleCode: moduleOfBlock.get(f.blockId) ?? null,
    description: f.message,
    suggestedFix: "",
    questionForClient: "",
    wouldAssume: "",
    personas: [],
  }));
  for (const b of blocks) {
    const t = textOf(b);
    if (!t || FIXED_TEXTS.has(squash(t))) continue;
    const c = commercialHit(t);
    if (c) {
      out.push({ origin: "lint", kind: "commercial_language", severity: "major", blockIds: [b.id], moduleCode: moduleOfBlock.get(b.id) ?? null, description: `Commercial wording in the specification: "${c}". Prices and payment terms live only in the proposal's pricing store.`, suggestedFix: "Remove the commercial wording; refer to the agreement instead.", questionForClient: "", wouldAssume: "", personas: [] });
    }
  }
  return out;
}

/** "[B012] rule: message" lines for the consistency prompt's <already_found>. */
export function renderAlreadyFound(found: readonly FindingDraft[], idToAnchor: ReadonlyMap<string, string>): string {
  return found
    .map((f) => {
      const a = f.blockIds.map((id) => idToAnchor.get(id)).filter(Boolean)[0];
      return a ? `[${a}] ${f.kind}: ${f.description}` : null;
    })
    .filter(Boolean)
    .join("\n");
}

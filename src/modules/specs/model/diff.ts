/**
 * Structural diff between two spec bodies (SPEC-07, PITFALLS G4). CLIENT-SAFE and pure.
 *
 *  1. Blocks are aligned by their immutable blockId (added / removed / modified / moved).
 *     "Moved" uses a longest-increasing-subsequence over shared blocks, so one block moving
 *     does not mark every other block as moved.
 *  2. Inside modified blocks, fields are compared after text normalization (unicode, smart
 *     quotes, whitespace), then word-level diffs are produced per changed field.
 *  3. Acceptance criteria are aligned by their own ids.
 *
 * The same function powers the visual diff page, change-request "what changed" lists and
 * drift-log statistics, so what humans see and what is recorded cannot disagree.
 */
import { diffWords } from "diff";
import {
  CLASSIFICATION_LABEL,
  HEADING_ROLE_LABEL,
  PRIORITY_LABEL,
  PROVENANCE_LABEL,
  inlineToText,
  isRequirementLike,
  type AcceptanceCriterion,
  type Block,
} from "./blocks";
import { normalizeText } from "./text";

export type WordOp = "eq" | "ins" | "del";
export interface WordPart {
  text: string;
  op: WordOp;
}

export interface FieldChange {
  field: string;
  label: string;
  before: string;
  after: string;
  parts: WordPart[];
}

export interface AcChange {
  id: string;
  kind: "added" | "removed" | "modified";
  before?: AcceptanceCriterion;
  after?: AcceptanceCriterion;
  fields: FieldChange[];
}

export type EntryKind = "added" | "removed" | "modified" | "unchanged";

export interface DiffEntry {
  blockId: string;
  kind: EntryKind;
  /** True when the block's position relative to the other shared blocks changed. */
  moved: boolean;
  before: Block | null;
  after: Block | null;
  fields: FieldChange[];
  acceptance: AcChange[];
  reqKey: string | null;
}

export interface DiffStats {
  added: number;
  removed: number;
  modified: number;
  moved: number;
  unchanged: number;
}

export interface RequirementChange {
  blockId: string;
  reqKey: string | null;
  title: string;
  change: "added" | "removed" | "modified" | "withdrawn" | "reinstated";
}

export interface DocDiff {
  entries: DiffEntry[];
  stats: DiffStats;
  requirementChanges: RequirementChange[];
  identical: boolean;
}

/** Comparable fields per block, label → value (display order). */
export function comparableFields(b: Block): { field: string; label: string; value: string }[] {
  const f = (field: string, label: string, value: string) => ({ field, label, value });
  const common = (x: Block) =>
    isRequirementLike(x)
      ? [
          f("title", "Title", x.title),
          f("priority", "Priority", PRIORITY_LABEL[x.priority]),
          f("status", "Status", x.status === "withdrawn" ? "Withdrawn" : "Active"),
          f("classification", "Approach", x.classification ? CLASSIFICATION_LABEL[x.classification] : "—"),
          f("provenance", "Provenance", PROVENANCE_LABEL[x.provenance.kind]),
          f("quote", "Source quote", x.provenance.quote ?? ""),
          f("sourceRef", "Source", x.provenance.sourceRef ?? ""),
          f("traces", "Traces to", x.traces.join(", ")),
        ]
      : [];
  switch (b.type) {
    case "heading":
      return [
        f("text", "Heading", b.text),
        f("level", "Level", `H${b.level}`),
        f("role", "Section type", HEADING_ROLE_LABEL[b.role]),
        f("classification", "Approach", b.classification ? CLASSIFICATION_LABEL[b.classification] : "—"),
      ];
    case "paragraph":
      return [f("content", "Text", inlineToText(b.content))];
    case "callout":
      return [f("content", "Text", inlineToText(b.content)), f("tone", "Tone", b.tone)];
    case "list":
      return [f("items", "Items", b.items.map((i) => inlineToText(i)).join("\n")), f("style", "Style", b.style)];
    case "table":
      return [f("caption", "Caption", b.caption), f("rows", "Rows", b.rows.map((r) => r.join(" | ")).join("\n"))];
    case "requirement":
      return [...common(b), f("statement", "Statement", b.statement), f("rationale", "Rationale", b.rationale)];
    case "user_story":
      return [...common(b), f("asA", "As a", b.asA), f("iWant", "I want", b.iWant), f("soThat", "So that", b.soThat)];
    case "nfr":
      return [
        ...common(b),
        f("category", "Category", b.category),
        f("statement", "Statement", b.statement),
        f("metric", "Metric", b.metric),
        f("threshold", "Threshold", b.threshold),
        f("condition", "Condition", b.condition),
        f("method", "Method", b.method),
      ];
    case "glossary_term":
      return [f("term", "Term", b.term), f("definition", "Definition", b.definition)];
    case "assumption":
      return [f("text", "Assumption", b.text), f("owner", "Owner", b.owner), f("validateBy", "Validate by", b.validateBy), f("acknowledged", "Acknowledged", b.acknowledged ? "Yes" : "No")];
    case "risk":
      return [f("text", "Risk", b.text), f("likelihood", "Likelihood", b.likelihood), f("impact", "Impact", b.impact), f("mitigation", "Mitigation", b.mitigation), f("owner", "Owner", b.owner)];
    case "open_question":
      return [
        f("text", "Question", b.text),
        f("blocking", "Blocking", b.blocking ? "Yes" : "No"),
        f("status", "Status", b.status),
        f("answer", "Answer", b.answer),
        f("owner", "Owner", b.owner),
        f("area", "Area", b.area),
      ];
    case "image":
      return [f("fileId", "Image", b.fileId ?? ""), f("alt", "Alt text", b.alt), f("caption", "Caption", b.caption)];
    case "diagram":
      return [f("source", "Diagram source", b.source), f("caption", "Caption", b.caption)];
    case "pricing_ref":
      return [f("optionId", "Pricing reference", b.optionId), f("label", "Label", b.label)];
    case "page_break":
      return [];
  }
}

export function wordDiff(before: string, after: string): WordPart[] {
  const changes = diffWords(before, after);
  return changes.map((c) => ({ text: c.value, op: c.added ? "ins" : c.removed ? "del" : "eq" }));
}

function compareFieldLists(
  a: { field: string; label: string; value: string }[],
  b: { field: string; label: string; value: string }[],
): FieldChange[] {
  const out: FieldChange[] = [];
  const bBy = new Map(b.map((x) => [x.field, x]));
  const seen = new Set<string>();
  for (const x of a) {
    seen.add(x.field);
    const y = bBy.get(x.field);
    const after = y?.value ?? "";
    if (normalizeText(x.value) !== normalizeText(after)) {
      out.push({ field: x.field, label: x.label, before: x.value, after, parts: wordDiff(x.value, after) });
    }
  }
  for (const y of b) {
    if (seen.has(y.field) || !y.value) continue;
    out.push({ field: y.field, label: y.label, before: "", after: y.value, parts: wordDiff("", y.value) });
  }
  return out;
}

function acFields(ac: AcceptanceCriterion) {
  return [
    { field: "kind", label: "Path", value: ac.kind },
    { field: "given", label: "Given", value: ac.given },
    { field: "when", label: "When", value: ac.when },
    { field: "then", label: "Then", value: ac.then },
  ];
}

function diffAcceptance(a: Block, b: Block): AcChange[] {
  if (a.type !== "user_story" || b.type !== "user_story") return [];
  const out: AcChange[] = [];
  const bBy = new Map(b.acceptanceCriteria.map((c) => [c.id, c]));
  const aIds = new Set(a.acceptanceCriteria.map((c) => c.id));
  for (const ca of a.acceptanceCriteria) {
    const cb = bBy.get(ca.id);
    if (!cb) {
      out.push({ id: ca.id, kind: "removed", before: ca, fields: [] });
      continue;
    }
    const fields = compareFieldLists(acFields(ca), acFields(cb));
    if (fields.length) out.push({ id: ca.id, kind: "modified", before: ca, after: cb, fields });
  }
  for (const cb of b.acceptanceCriteria) if (!aIds.has(cb.id)) out.push({ id: cb.id, kind: "added", after: cb, fields: [] });
  return out;
}

/** Indices (into `seq`) forming a longest strictly increasing subsequence. O(n log n). */
export function longestIncreasingSubsequence(seq: readonly number[]): Set<number> {
  const tails: number[] = [];
  const prev = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const keep = new Set<number>();
  let k = tails.length ? tails[tails.length - 1] : -1;
  while (k >= 0) {
    keep.add(k);
    k = prev[k];
  }
  return keep;
}

export function diffBlocks(aBlocks: readonly Block[], bBlocks: readonly Block[]): DocDiff {
  const aIndex = new Map(aBlocks.map((b, i) => [b.id, i]));
  const bIds = new Set(bBlocks.map((b) => b.id));

  // moved detection over shared blocks, in b order
  const shared = bBlocks.filter((b) => aIndex.has(b.id));
  const lis = longestIncreasingSubsequence(shared.map((b) => aIndex.get(b.id)!));
  const movedIds = new Set(shared.filter((_, i) => !lis.has(i)).map((b) => b.id));

  // removed blocks anchored after their nearest preceding surviving block
  const removedAfter = new Map<string | null, Block[]>();
  let anchor: string | null = null;
  for (const a of aBlocks) {
    if (bIds.has(a.id)) {
      anchor = a.id;
      continue;
    }
    const list = removedAfter.get(anchor) ?? [];
    list.push(a);
    removedAfter.set(anchor, list);
  }

  const entries: DiffEntry[] = [];
  const pushRemoved = (key: string | null) => {
    for (const r of removedAfter.get(key) ?? []) {
      entries.push({ blockId: r.id, kind: "removed", moved: false, before: r, after: null, fields: [], acceptance: [], reqKey: isRequirementLike(r) ? r.reqKey : null });
    }
  };
  pushRemoved(null);
  for (const b of bBlocks) {
    const ai = aIndex.get(b.id);
    if (ai === undefined) {
      entries.push({ blockId: b.id, kind: "added", moved: false, before: null, after: b, fields: [], acceptance: [], reqKey: isRequirementLike(b) ? b.reqKey : null });
    } else {
      const a = aBlocks[ai];
      const typeChanged = a.type !== b.type;
      const fields = typeChanged
        ? [{ field: "type", label: "Block type", before: a.type, after: b.type, parts: wordDiff(a.type, b.type) }, ...compareFieldLists(comparableFields(a), comparableFields(b))]
        : compareFieldLists(comparableFields(a), comparableFields(b));
      const acceptance = diffAcceptance(a, b);
      const modified = fields.length > 0 || acceptance.length > 0;
      entries.push({
        blockId: b.id,
        kind: modified ? "modified" : "unchanged",
        moved: movedIds.has(b.id),
        before: a,
        after: b,
        fields,
        acceptance,
        reqKey: isRequirementLike(b) ? b.reqKey : isRequirementLike(a) ? a.reqKey : null,
      });
    }
    pushRemoved(b.id);
  }

  const stats: DiffStats = { added: 0, removed: 0, modified: 0, moved: 0, unchanged: 0 };
  for (const e of entries) {
    stats[e.kind] += 1;
    if (e.moved) stats.moved += 1;
  }

  const requirementChanges: RequirementChange[] = [];
  for (const e of entries) {
    const blk = e.after ?? e.before;
    if (!blk || !isRequirementLike(blk) || e.kind === "unchanged") continue;
    let change: RequirementChange["change"] = e.kind;
    const a = e.before;
    const b = e.after;
    if (e.kind === "modified" && a && b && isRequirementLike(a) && isRequirementLike(b) && a.status !== b.status) {
      change = b.status === "withdrawn" ? "withdrawn" : "reinstated";
    }
    requirementChanges.push({ blockId: e.blockId, reqKey: e.reqKey, title: blk.title, change });
  }

  return { entries, stats, requirementChanges, identical: stats.added + stats.removed + stats.modified + stats.moved === 0 };
}

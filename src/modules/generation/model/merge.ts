/**
 * SPEC-05: merging an AI section rewrite into the current draft WITHOUT ever overwriting a
 * human edit silently. CLIENT-SAFE and pure.
 *
 * Two hash checks protect people's work:
 *  1. Staleness: the section must be byte-for-byte what it was when the rewrite was asked
 *     for (`baseHashes`). If anyone edited it since, the suggestion is stale and must be
 *     re-run against the new text.
 *  2. Human edits: the engine remembers the fingerprint of every block it wrote
 *     (`engineHashes`). A block whose current fingerprint differs, or that the engine never
 *     wrote, was edited or added by a person. The merge keeps the person's version unless
 *     the reviewer explicitly ticks that block to take the engine's version.
 */
import { isRequirementLike, normalizeParents, type Block } from "@/modules/specs/model/blocks";
import { textFingerprint } from "@/modules/specs/model/text";
import { canonicalJson } from "@/modules/specs/model/canonical";
import { applyRewriteSuggestion, sectionRange, type ExtractedQuestion, type RewriteSuggestion } from "./assemble";

/** Key-order independent (stored jsonb reorders keys), so a block read back from the database matches what was written. */
export function blockFingerprint(b: Block): string {
  return textFingerprint(canonicalJson(b));
}

export function engineFingerprints(blocks: readonly Block[]): Record<string, string> {
  return Object.fromEntries(blocks.map((b) => [b.id, blockFingerprint(b)]));
}

/** Blocks a person changed or added (not identical to what the engine last wrote). */
export function humanEditedIds(blocks: readonly Block[], engineHashes: Readonly<Record<string, string>>): Set<string> {
  const out = new Set<string>();
  for (const b of blocks) {
    const h = engineHashes[b.id];
    if (!h || h !== blockFingerprint(b)) out.add(b.id);
  }
  return out;
}

export type ChangeKind = "added" | "removed" | "changed" | "unchanged" | "withdrawn";

export interface SuggestionChange {
  blockId: string;
  kind: ChangeKind;
  before: Block | null;
  after: Block | null;
  /** The current block was edited or added by a person. */
  humanEdited: boolean;
  /** Accepting would replace or remove a human edit: needs an explicit opt-in. */
  needsOptIn: boolean;
}

/** Per-block view of what accepting the suggestion would change. */
export function describeSuggestion(current: readonly Block[], proposed: readonly Block[], humanEdited: ReadonlySet<string>): SuggestionChange[] {
  const cur = new Map(current.map((b) => [b.id, b]));
  const prop = new Set(proposed.map((b) => b.id));
  const out: SuggestionChange[] = [];
  for (const p of proposed) {
    const c = cur.get(p.id) ?? null;
    const same = c !== null && blockFingerprint(c) === blockFingerprint(p);
    const withdrawn = c !== null && isRequirementLike(c) && isRequirementLike(p) && c.status !== "withdrawn" && p.status === "withdrawn";
    const kind: ChangeKind = !c ? "added" : same ? "unchanged" : withdrawn ? "withdrawn" : "changed";
    const human = c !== null && humanEdited.has(c.id);
    out.push({ blockId: p.id, kind, before: c, after: p, humanEdited: human, needsOptIn: human && kind !== "unchanged" });
  }
  for (const c of current) {
    if (prop.has(c.id)) continue;
    const human = humanEdited.has(c.id);
    out.push({ blockId: c.id, kind: "removed", before: c, after: null, humanEdited: human, needsOptIn: human });
  }
  return out;
}

/**
 * Merge proposed section blocks with the current ones. Protected (human-edited) blocks keep
 * their current content and position unless their id is in `overrides`.
 */
export function mergeSection(current: readonly Block[], proposed: readonly Block[], humanEdited: ReadonlySet<string>, overrides: ReadonlySet<string>): Block[] {
  const cur = new Map(current.map((b) => [b.id, b]));
  const protectedIds = new Set([...humanEdited].filter((id) => cur.has(id) && !overrides.has(id)));
  const merged: Block[] = proposed.map((p) => (protectedIds.has(p.id) ? cur.get(p.id)! : p));
  const present = new Set(merged.map((b) => b.id));
  // Protected blocks the proposal dropped are put back after their nearest kept predecessor.
  current.forEach((c, i) => {
    if (present.has(c.id) || !protectedIds.has(c.id)) return;
    let at = -1;
    for (let j = i - 1; j >= 0; j--) {
      const pos = merged.findIndex((m) => m.id === current[j].id);
      if (pos >= 0) {
        at = pos;
        break;
      }
    }
    merged.splice(at + 1, 0, c);
    present.add(c.id);
  });
  // The section heading always stays first.
  const headId = current[0]?.id;
  const hi = merged.findIndex((b) => b.id === headId);
  if (hi > 0) merged.unshift(...merged.splice(hi, 1));
  return merged;
}

export type ApplyResult =
  | { ok: true; blocks: Block[]; applied: string[]; kept: string[]; newQuestions: (ExtractedQuestion & { blockId: string })[] }
  | { ok: false; reason: "stale" | "missing_section" };

/**
 * Accept a suggestion against the CURRENT draft. The kit's `applyRewriteSuggestion` refuses a
 * stale section and appends the rewrite's side items (glossary, assumptions, risks, open
 * questions) to their central sections; before that, human-edited blocks are protected:
 * they keep their current content unless the reviewer ticked them (`overrides`).
 */
export function applySuggestion(draft: readonly Block[], s: RewriteSuggestion, engineHashes: Readonly<Record<string, string>>, overrides: ReadonlySet<string> = new Set()): ApplyResult {
  let range: { start: number; end: number };
  try {
    range = sectionRange(draft, s.headingId);
  } catch {
    return { ok: false, reason: "missing_section" };
  }
  const current = draft.slice(range.start, range.end);
  const human = humanEditedIds(current, engineHashes);
  const merged = mergeSection(current, s.proposed, human, overrides);
  const res = applyRewriteSuggestion(draft, { ...s, proposed: merged });
  if (!res.ok) return { ok: false, reason: "stale" };
  const kept = [...human].filter((id) => !overrides.has(id) && merged.some((b) => b.id === id) && !s.proposed.some((p) => p.id === id && blockFingerprint(p) === blockFingerprint(current.find((c) => c.id === id)!)));
  const keptSet = new Set(kept);
  const applied = merged.filter((b) => !keptSet.has(b.id)).map((b) => b.id);
  return { ok: true, blocks: normalizeParents(res.blocks), applied, kept, newQuestions: res.newQuestions };
}

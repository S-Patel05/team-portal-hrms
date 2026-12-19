/**
 * Requirement key reconciliation (SPEC-02, PITFALLS G3). CLIENT-SAFE and pure; the
 * database side (monotonic counters + permanent registry) lives in the service.
 *
 * Rules:
 *  - Keys are allocated by the server only. A key sent by a client (or a model) for a block
 *    the registry does not know is DISCARDED and a fresh key is allocated.
 *  - Once a block has a key, that block keeps it forever; a client cannot change it.
 *  - Keys are never reused: counters only increment, and the registry keeps every key ever
 *    issued even after the block is withdrawn or deleted from a draft.
 */
import { REQ_KIND_PREFIX, isRequirementLike, type Block, type ReqKind } from "./blocks";

export interface KeyNeed {
  blockId: string;
  kind: ReqKind;
}

/** `registry`: blockId → key per kind, as issued by the server. */
export type KeyRegistry = ReadonlyMap<string, Partial<Record<ReqKind, string>>>;

export function formatReqKey(kind: ReqKind, docCode: string, n: number): string {
  return `${REQ_KIND_PREFIX[kind]}-${docCode}-${String(n).padStart(3, "0")}`;
}

export function parseReqKey(key: string): { prefix: string; code: string; n: number } | null {
  const m = /^(REQ|US|NFR)-([A-Z0-9]{2,10})-(\d{3,})$/.exec(key);
  return m ? { prefix: m[1], code: m[2], n: Number(m[3]) } : null;
}

/**
 * Force registry keys onto known blocks, clear untrusted keys on unknown blocks, and list
 * the blocks that need a new key (in document order, so numbering follows reading order).
 */
export function reconcileKeys(blocks: readonly Block[], registry: KeyRegistry): { blocks: Block[]; needs: KeyNeed[] } {
  const needs: KeyNeed[] = [];
  const out = blocks.map((b) => {
    if (!isRequirementLike(b)) return b;
    const kind = b.type as ReqKind;
    const known = registry.get(b.id)?.[kind];
    if (known) return b.reqKey === known ? b : { ...b, reqKey: known };
    needs.push({ blockId: b.id, kind });
    return b.reqKey === null ? b : { ...b, reqKey: null };
  });
  return { blocks: out, needs };
}

/** Apply server-allocated keys (blockId → key). */
export function applyKeys(blocks: readonly Block[], allocated: ReadonlyMap<string, string>): Block[] {
  if (allocated.size === 0) return [...blocks];
  return blocks.map((b) => {
    if (!isRequirementLike(b)) return b;
    const key = allocated.get(b.id);
    return key ? { ...b, reqKey: key } : b;
  });
}

/** Derive a 2–10 char uppercase document code from a project/document name ("TableTop v2 Restaurant System" → "TABL"). */
export function deriveDocCode(name: string): string {
  const raw = name
    .replace(/[^A-Za-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const first = raw[0] ?? "";
  // an acronym-like first word ("TableTop v2 …") is the natural code
  if (first.length >= 2 && first.length <= 6 && first === first.toUpperCase() && /^[A-Z]/.test(first)) return first;
  const words = raw.filter((w) => !/^(the|and|of|for|a|an|v\d+)$/i.test(w));
  const initials = words.map((w) => w[0].toUpperCase()).join("").slice(0, 6);
  if (initials.length >= 2) return initials;
  return (first.toUpperCase() + "DOC").slice(0, 4);
}

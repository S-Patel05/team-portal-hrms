/**
 * ENG-05 helpers: trace every understanding item to its evidence and check the quotes
 * mechanically against the ORIGINAL source text (never the digest alone). Pure.
 */
import { verifyQuote, type EvidenceEntry } from "./quotes";
import type { Understanding } from "./schemas";

export interface ItemCheck {
  itemId: string;
  total: number;
  verified: number;
  failures: { evidenceId: string; reason: string }[];
}

type WithEvidence = { id: string; evidence: { evidenceId: string; quote: string }[] };

export function evidenceItems(u: Understanding): WithEvidence[] {
  return [...u.goals, ...u.actors, ...u.currentSystems, ...u.modules, ...u.dataEntities, ...u.integrations, ...u.constraints];
}

/**
 * Verify each evidence reference. Verified quotes are replaced with the exact original span;
 * references to unknown evidence ids are removed (and reported), so the stored understanding
 * only ever cites evidence that exists.
 */
export function verifyUnderstanding(u: Understanding, index: ReadonlyMap<string, EvidenceEntry>): { understanding: Understanding; checks: ItemCheck[] } {
  const checks: ItemCheck[] = [];
  const fix = <T extends WithEvidence>(item: T): T => {
    const check: ItemCheck = { itemId: item.id, total: item.evidence.length, verified: 0, failures: [] };
    const evidence = item.evidence.flatMap((ref) => {
      const entry = index.get(ref.evidenceId.trim());
      if (!entry) {
        check.failures.push({ evidenceId: ref.evidenceId, reason: "Evidence id does not exist." });
        return [];
      }
      const res = verifyQuote(ref.quote, entry.original, { allowShort: entry.kind === "answer" });
      if (res.status === "failed" || !res.canonicalQuote) {
        check.failures.push({ evidenceId: ref.evidenceId, reason: res.reason ?? "Quote not found in the source." });
        return [ref];
      }
      check.verified += 1;
      return [{ evidenceId: entry.id, quote: res.canonicalQuote }];
    });
    check.total = item.evidence.length;
    checks.push(check);
    return { ...item, evidence };
  };
  return {
    understanding: {
      ...u,
      goals: u.goals.map(fix),
      actors: u.actors.map(fix),
      currentSystems: u.currentSystems.map(fix),
      modules: dedupeModules(u.modules).map(fix),
      dataEntities: u.dataEntities.map(fix),
      integrations: u.integrations.map(fix),
      constraints: u.constraints.map(fix),
    },
    checks,
  };
}

/** Module codes: 2-6 uppercase letters/digits, unique (the model is asked for this; code enforces it). */
export function normalizeModuleCode(code: string, name: string, taken: Set<string>): string {
  let c = code.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (c.length < 2) c = name.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4) || "MOD";
  let out = c;
  let n = 2;
  while (taken.has(out)) out = `${c.slice(0, 5)}${n++}`;
  taken.add(out);
  return out;
}

function dedupeModules<T extends { code: string; name: string }>(mods: T[]): T[] {
  const taken = new Set<string>();
  return mods.map((m) => ({ ...m, code: normalizeModuleCode(m.code, m.name, taken) }));
}

/** itemId → has at least one verified evidence reference (what the score's traceability metric uses). */
export function evidenceOkMap(checks: readonly ItemCheck[]): Map<string, boolean> {
  return new Map(checks.map((c) => [c.itemId, c.total > 0 && c.verified > 0]));
}

/**
 * Canonical JSON (sorted keys, no undefined) so identical content always hashes the same
 * regardless of key order (PITFALLS G4). CLIENT-SAFE and pure.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v === undefined) continue;
      out[key] = sortKeys(v);
    }
    return out;
  }
  if (typeof value === "string") return value.normalize("NFC");
  return value;
}

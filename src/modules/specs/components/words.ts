/**
 * Plain words for the specification surfaces (DIRECTION-V3 §10 vocabulary). The stored labels stay as
 * they are ("v3", "Baseline 2"); the screen says "version 3" and "Agreed version (version 3)". Client-safe.
 */

/** "v3" or "Baseline 2 · v3" → "version 3"; "Working draft" → "the draft"; anything else is returned unchanged. */
export function versionWord(label: string | null | undefined, capital = false): string {
  if (!label || /^working draft$/i.test(label.trim())) return capital ? "The draft" : "the draft";
  // "v3", and composite labels such as "Baseline 2 · v3"
  const m = /(?:^|·\s*)v(\d+)\s*$/i.exec(label.trim());
  if (!m) return label;
  return `${capital ? "Version" : "version"} ${m[1]}`;
}

/** "Baseline 2" → "agreement 2"; used only where two agreements must be told apart. */
export function agreementWord(label: string | null | undefined): string {
  if (!label) return "";
  const m = /^Baseline (\d+)$/i.exec(label.trim());
  return m ? `agreement ${m[1]}` : label;
}

/** Version label for pickers: "Version 3 · agreed", "Version 2 · replaced by a later agreement". */
export function versionOptionLabel(v: { label: string; baselineNo?: number | null; state?: string; note?: string | null }): string {
  const parts = [versionWord(v.label, true)];
  if (v.state === "baselined") parts.push("agreed");
  else if (v.state === "superseded") parts.push(v.baselineNo ? "agreed earlier, now replaced" : "replaced");
  if (v.note) parts.push(v.note);
  return parts.join(" · ");
}

/** "1 review", "2 reviews". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** One-line definitions for the terms left on the spec pages (Q15: each remaining term gets a line). */
export const SPEC_TERMS = {
  agreed: "The agreed version is the one the client signed off. It changes only through an approved change request.",
  changeRequest: "A change request asks to change the agreed version. Once approved, the edited draft becomes the next agreed version.",
  provenance: "Each requirement says where it came from: the client said it, we inferred it, we assumed it, or it is standard practice.",
  approach: "Keep, Connect, Automate or Build: how we plan to meet each requirement.",
  readiness: "Checks the draft must pass before a manager can mark it as agreed.",
} as const;

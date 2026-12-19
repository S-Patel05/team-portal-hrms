/**
 * Version and baseline labels, one wording everywhere (UI, exports, proposals, AI context).
 * Pure and client-safe.
 *
 *   baselineVersionLabel(2, "v3")  → "Baseline 2 · v3"
 *
 * Older records stored "Baseline 2 (v3)", which reads as "(Baseline 2 (v3))" once a sentence
 * wraps it in parentheses. `cleanBaselineLabel` rewrites that legacy form (and the reversed
 * "v3 (Baseline 2)") to the clean one, so stored labels display the same as new ones.
 */

/** "Baseline 2 · v3" from a baseline number (or its stored label, e.g. "Baseline 2") and a version label. */
export function baselineVersionLabel(baseline: number | string, versionLabel: string): string {
  const b = typeof baseline === "number" ? `Baseline ${baseline}` : baseline.trim();
  const v = versionLabel.trim();
  return v ? `${b} · ${v}` : b;
}

/** A version label with its baseline, when it has one: "Baseline 2 · v3", else "v3". */
export function versionWithBaseline(versionLabel: string, baselineNo: number | null | undefined): string {
  return baselineNo ? baselineVersionLabel(baselineNo, versionLabel) : versionLabel;
}

const LEGACY_BASELINE_FIRST = /^\s*(Baseline \d+)\s*\(\s*([^()]+?)\s*\)\s*$/;
const LEGACY_VERSION_FIRST = /^\s*([^()]+?)\s*\(\s*(Baseline \d+)\s*\)\s*$/;

/** Normalise a stored label to the clean "Baseline N · vX" form; anything else is returned trimmed. */
export function cleanBaselineLabel(label: string): string {
  const a = LEGACY_BASELINE_FIRST.exec(label);
  if (a) return baselineVersionLabel(a[1], a[2]);
  const b = LEGACY_VERSION_FIRST.exec(label);
  if (b && !/^Baseline \d+$/.test(b[1])) return baselineVersionLabel(b[2], b[1]);
  return label.trim();
}

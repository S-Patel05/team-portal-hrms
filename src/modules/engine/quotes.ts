/**
 * Mechanical quote verification, shared by ENGINE and GENERATION (GENERATION-KIT §16 ask 5).
 * Pure, no I/O, no server-only: GENERATION's client-safe model and the browser use it too.
 *
 * Outcomes (first match wins):
 *   exact     normalized quote is a substring of the normalized original
 *   elided    quote split on "..." / "…": every fragment (>= 3 words) found in order within 600 chars
 *   fuzzy     >= 6 tokens and a source window with token similarity >= 0.9 (typo/punctuation drift)
 *   failed    anything else
 * Always check against the ORIGINAL text (a source's extracted text, or an answer), never against
 * another model output.
 *
 * The ENGINE reader calls `checkDigestQuotes` right after a digest validates, so an unverifiable
 * reader quote is flagged at read time for every consumer (it is kept, marked "failed").
 */

// ------------------------------------------------------------------ normalization with offset map

const FOLD: Record<string, string> = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
  "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
  "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "−": "-",
};

/** Normalize for matching and keep a map from each normalized char back to its original index. */
export function normalizeWithMap(input: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < input.length; i++) {
    let ch = input[i].normalize("NFKC");
    if (/[\u200B-\u200D\uFEFF\u00AD]/.test(ch)) continue;
    ch = FOLD[ch] ?? ch;
    if (ch === "…") ch = "...";
    if (/\s/.test(ch) || ch === "*" || ch === "_" || ch === "|") {
      if (lastSpace) continue;
      norm += " ";
      map.push(i);
      lastSpace = true;
      continue;
    }
    for (const c of ch.toLowerCase()) {
      norm += c;
      map.push(i);
    }
    lastSpace = false;
  }
  if (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}

export function normalizeQuote(q: string): string {
  return normalizeWithMap(q)
    .norm.replace(/^["'\s.,;:-]+|["'\s,;:-]+$/g, "")
    .trim();
}

const tokens = (s: string) => s.split(/[^\p{L}\p{N}$%@.]+/u).filter(Boolean);

// ------------------------------------------------------------------ verification

export type QuoteStatus = "exact" | "elided" | "fuzzy" | "failed";

export interface QuoteCheck {
  status: QuoteStatus;
  /** Exact original span to store as the quote (exact/elided/fuzzy). */
  canonicalQuote: string | null;
  reason: string | null;
  similarity: number;
}

function span(original: string, map: number[], start: number, endExclusive: number): string {
  const a = map[start];
  const b = map[Math.max(start, endExclusive - 1)];
  return original.slice(a, b + 1).replace(/\s+/g, " ").trim();
}

/** Similarity of two token lists: 2*LCS / (|a|+|b|). */
function lcsRatio(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const dp = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return (2 * dp[b.length]) / (a.length + b.length);
}

export function verifyQuote(quote: string, original: string, opts: { allowShort?: boolean } = {}): QuoteCheck {
  const q = normalizeQuote(quote);
  if (!original.trim()) return { status: "failed", canonicalQuote: null, reason: "The cited source has no text layer to verify against.", similarity: 0 };
  const qTokens = tokens(q);
  if (!opts.allowShort && (qTokens.length < 4 && q.length < 20)) {
    return { status: "failed", canonicalQuote: null, reason: "Quote is too short to verify (min 4 words or 20 characters).", similarity: 0 };
  }
  const { norm, map } = normalizeWithMap(original);

  // 1. exact
  const at = norm.indexOf(q);
  if (q && at >= 0) return { status: "exact", canonicalQuote: span(original, map, at, at + q.length), reason: null, similarity: 1 };

  // 2. elided ("..." or "…" between fragments)
  const frags = q.split(/\s*\.\.\.\s*/).map((f) => f.trim()).filter(Boolean);
  if (frags.length > 1 && frags.every((f) => tokens(f).length >= 3)) {
    let cursor = 0;
    let first = -1;
    let ok = true;
    for (const f of frags) {
      const i = norm.indexOf(f, cursor);
      if (i < 0 || (first >= 0 && i - cursor > 600)) {
        ok = false;
        break;
      }
      if (first < 0) first = i;
      cursor = i + f.length;
    }
    if (ok && first >= 0) return { status: "elided", canonicalQuote: span(original, map, first, cursor), reason: null, similarity: 1 };
  }

  // 3. fuzzy: anchor on the quote's rarest tokens, score windows around each occurrence
  if (qTokens.length >= 6) {
    const srcTokens: { t: string; start: number; end: number }[] = [];
    const re = /[\p{L}\p{N}$%@.]+/gu;
    for (let m = re.exec(norm); m; m = re.exec(norm)) srcTokens.push({ t: m[0], start: m.index, end: m.index + m[0].length });
    const freq = new Map<string, number>();
    for (const s of srcTokens) freq.set(s.t, (freq.get(s.t) ?? 0) + 1);
    const anchors = [...new Set(qTokens)].filter((t) => freq.has(t)).sort((a, b) => (freq.get(a)! - freq.get(b)!)).slice(0, 3);
    let best = { score: 0, from: 0, to: 0 };
    const tried = new Set<number>();
    for (const anchor of anchors) {
      const offsetInQuote = qTokens.indexOf(anchor);
      srcTokens.forEach((s, idx) => {
        if (s.t !== anchor) return;
        const startIdx = Math.max(0, idx - offsetInQuote - 2);
        if (tried.has(startIdx)) return;
        tried.add(startIdx);
        for (const len of [qTokens.length - 1, qTokens.length, qTokens.length + 1, qTokens.length + 2]) {
          for (const shift of [0, 1, 2, 3, 4]) {
            const from = startIdx + shift;
            const to = Math.min(srcTokens.length, from + len);
            if (to <= from) continue;
            const score = lcsRatio(qTokens, srcTokens.slice(from, to).map((x) => x.t));
            if (score > best.score) best = { score, from, to };
          }
        }
      });
    }
    if (best.score >= 0.9) {
      const a = srcTokens[best.from].start;
      const b = srcTokens[best.to - 1].end;
      return { status: "fuzzy", canonicalQuote: span(original, map, a, b), reason: null, similarity: Number(best.score.toFixed(3)) };
    }
    return { status: "failed", canonicalQuote: null, reason: `Quote not found in the cited source (best match ${Math.round(best.score * 100)}%).`, similarity: best.score };
  }
  return { status: "failed", canonicalQuote: null, reason: "Quote not found in the cited source.", similarity: 0 };
}

// ------------------------------------------------------------------ reader digests

/** The quote status of each digest fact against its source text (reader hallucination check). */
export function verifyFactQuotes(text: string, facts: readonly { quote: string }[]): QuoteStatus[] {
  return facts.map((f) => verifyQuote(f.quote, text, { allowShort: true }).status);
}

/** A reader fact with the result of checking its quote against the source text. */
export type CheckedFact<F> = F & { quoteCheck: QuoteStatus };

/**
 * Digest facts from a source with no reliable text layer (scanned PDF, image, unmapped fonts):
 * there is nothing to check the quote against, so it is "unverifiable" rather than "failed".
 */
export function markDigestQuotesUnverifiable<D extends { facts: { quote: string }[] }>(digest: D): Omit<D, "facts"> & { facts: (D["facts"][number] & { quoteCheck: "unverifiable" })[] } {
  return { ...digest, facts: digest.facts.map((f) => ({ ...f, quoteCheck: "unverifiable" as const })) };
}

/** Stamp every digest fact with `quoteCheck` (exact/elided/fuzzy/failed). Facts are kept, never dropped. */
export function checkDigestQuotes<D extends { facts: { quote: string }[] }>(digest: D, text: string): Omit<D, "facts"> & { facts: CheckedFact<D["facts"][number]>[] } {
  const statuses = verifyFactQuotes(text, digest.facts);
  return { ...digest, facts: digest.facts.map((f, i) => ({ ...f, quoteCheck: statuses[i] })) };
}

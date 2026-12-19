/**
 * House-voice wording repair (GENERATION-KIT §6 and §7.5): a section or Blueprint whose text uses a
 * banned phrase ("seamless", "cutting-edge", ...) or the company commercial wording ("deposit",
 * "fixed price", ...) gets ONE bounded repair call before it is saved; only what survives the
 * repair becomes a SPEC-12 lint finding. Pure.
 *
 * Verbatim client quotes, evidence ids, anchors, local ids and Mermaid source are never linted or
 * rewritten: a quote must stay word for word (the quote check depends on it) even when the client
 * said "seamless".
 */
import { weakWordHits } from "./scoring";
import { commercialHit } from "./findings";
import type { Lexicon } from "./scoring";

/** Keys whose string values are copied, not written (never linted, never reworded). */
const VERBATIM_KEYS = new Set(["quote", "evidenceId", "anchor", "localId", "sectionKey", "satisfies", "mermaid", "topicKey", "code", "evidenceIds", "resolves"]);

function walkStrings(value: unknown, visit: (s: string) => string, key = ""): unknown {
  if (typeof value === "string") return VERBATIM_KEYS.has(key) ? value : visit(value);
  if (Array.isArray(value)) return value.map((v) => walkStrings(v, visit, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walkStrings(v, visit, k)]));
  return value;
}

/** Banned phrases and commercial wording found in a model output (unique, lower case, in order of appearance). */
export function wordingHits(value: unknown, lexicon: Lexicon): string[] {
  const hits: string[] = [];
  walkStrings(value, (s) => {
    hits.push(...weakWordHits(s, lexicon.banned));
    const c = commercialHit(s);
    if (c) hits.push(c.toLowerCase());
    return s;
  });
  return [...new Set(hits)];
}

/** The repair turn: same schema, same content, only the listed wording changes. */
export function repairInstruction(hits: readonly string[]): string {
  return [
    `Your answer above uses wording the house style does not allow: ${hits.map((h) => `"${h}"`).join(", ")}.`,
    "Return the same answer in the same structure with only that wording replaced by plain, specific words.",
    "Commercial terms (prices, deposits, payment terms, fees) never belong here: remove them rather than rephrase them.",
    "Keep every quote, evidence id, anchor and local id exactly as it was. Change nothing else.",
  ].join("\n");
}

/** Plain replacements the simulated engine uses for its repair (AI_PROVIDER=fake parity). */
const PLAIN: Record<string, string> = {
  seamless: "reliable",
  "payment terms": "commercial terms",
  "payment schedule": "commercial terms",
  seamlessly: "reliably",
  "cutting-edge": "current",
  "state-of-the-art": "current",
  "world-class": "dependable",
  effortless: "simple",
  "beautifully simple": "simple",
  guarantee: "aim for",
  guaranteed: "expected",
  leverage: "use",
  intelligent: "rule-based",
  smart: "rule-based",
  "best-in-class": "dependable",
  "next-generation": "new",
  revolutionize: "improve",
  revolutionise: "improve",
  supercharge: "speed up",
  unlock: "allow",
};

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Deterministic stand-in for the model's repair (fake provider only): replace each hit with a plain
 * word, or drop it, and tidy the spacing. Quotes and ids are untouched (VERBATIM_KEYS).
 */
export function plainWording<T>(value: T, hits: readonly string[]): T {
  const patterns = hits.map((h) => ({ re: new RegExp(`\\b${escapeRe(h)}\\b`, "gi"), to: PLAIN[h.toLowerCase()] ?? "" }));
  return walkStrings(value, (s) => {
    let out = s;
    for (const p of patterns) out = out.replace(p.re, p.to);
    return out === s ? s : out.replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
  }) as T;
}

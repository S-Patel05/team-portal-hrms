/**
 * GENERATION KIT: evidence index + mechanical quote verification (SPEC-02, PITFALLS F7).
 *
 * Copy to `src/modules/generation/model/quotes.ts`. Pure, no I/O.
 *
 * The writer never sees raw client text (quarantine, ENG-09): it sees an EVIDENCE INDEX built
 * from reader digests (E###) and recorded answers (A###). Every `client_stated` item must cite
 * one evidence id + a verbatim quote. This module checks that quote against the ORIGINAL text
 * (the source's `extractedText`, or the answer text), never against the digest quote alone,
 * because digest quotes are themselves model output.
 *
 * Outcomes (in this order, first match wins):
 *   exact     normalized quote is a substring of the normalized original
 *   elided    quote split on "..." / "…": every fragment (>= 3 words) found in order within 600 chars
 *   fuzzy     >= 6 tokens and a source window with token similarity >= 0.9 (typo/punctuation drift)
 *   failed    anything else, a missing evidence id, a team note, or an evidence id from another source
 * exact/elided/fuzzy → keep `client_stated`, and REPLACE the quote with the exact original span.
 * failed → downgrade to `inferred` with a note; the item is listed in the step's verification report.
 */

import { normalizeQuote, normalizeWithMap, verifyFactQuotes, verifyQuote, type QuoteCheck, type QuoteStatus } from "@/modules/engine/quotes";

// ------------------------------------------------------------------ evidence index

export interface EvidenceSource {
  sourceId: string;
  title: string;
  /** Original extracted text of the source (engine_sources.extracted_text). "" if none (scanned PDF without OCR). */
  text: string;
  facts: { kind: string; statement: string; quote: string; locator: string }[];
}

export interface EvidenceAnswer {
  questionId: string;
  question: string;
  answer: string;
  /** Who answered: a client contact can back client_stated; a team member cannot. */
  answeredBy: { kind: "client" | "team"; name: string };
  channel: string;
}

export interface EvidenceEntry {
  id: string; // E001 / A001
  kind: "source_fact" | "answer";
  sourceRef: string; // stored on the block: src:<sourceId>#<locator> | ans:<questionId>
  title: string;
  locator: string;
  statement: string;
  quote: string;
  /** Text the quote is verified against. */
  original: string;
  clientVoice: boolean;
}

/** Deterministic: sources sorted by id, facts in digest order, answers sorted by question id. Same input → same ids → same prompt bytes (cache). */
export function buildEvidenceIndex(sources: EvidenceSource[], answers: EvidenceAnswer[]): EvidenceEntry[] {
  const out: EvidenceEntry[] = [];
  let e = 0;
  for (const s of [...sources].sort((a, b) => a.sourceId.localeCompare(b.sourceId))) {
    for (const f of s.facts) {
      e += 1;
      out.push({
        id: `E${String(e).padStart(3, "0")}`,
        kind: "source_fact",
        sourceRef: `src:${s.sourceId}#${f.locator}`.slice(0, 500),
        title: s.title,
        locator: f.locator,
        statement: f.statement,
        quote: f.quote,
        original: s.text,
        clientVoice: true,
      });
    }
  }
  let a = 0;
  for (const ans of [...answers].sort((x, y) => x.questionId.localeCompare(y.questionId))) {
    if (!ans.answer.trim()) continue;
    a += 1;
    out.push({
      id: `A${String(a).padStart(3, "0")}`,
      kind: "answer",
      sourceRef: `ans:${ans.questionId}`,
      title: `Answer to: ${ans.question}`.slice(0, 200),
      locator: `${ans.channel}, ${ans.answeredBy.name}`,
      statement: ans.answer,
      quote: ans.answer,
      original: ans.answer,
      clientVoice: ans.answeredBy.kind === "client",
    });
  }
  return out;
}

/** Prompt rendering of the index (data only; wrapped in untrusted delimiters by the caller). Stable key order. */
export function renderEvidenceIndex(index: EvidenceEntry[]): string {
  return JSON.stringify(
    index.map((x) => ({ id: x.id, from: x.title, at: x.locator, voice: x.clientVoice ? "client" : "team", statement: x.statement, quote: x.quote })),
    null,
    1,
  );
}

// ------------------------------------------------------------------ quote verification (shared with ENGINE)

// Moved to the engine so the quarantined reader flags unverifiable quotes at read time for
// every consumer (GENERATION-KIT §16 ask 5). Re-exported here so the kit's API is unchanged.
export { normalizeQuote, normalizeWithMap, verifyQuote, type QuoteCheck, type QuoteStatus };

// ------------------------------------------------------------------ provenance resolution

export interface ModelProvenance {
  kind: "client_stated" | "inferred" | "assumption" | "standard_practice";
  evidenceId: string;
  quote: string;
  note: string;
}

/** The spec block provenance shape (specs/model/blocks.ts provenanceSchema). */
export interface BlockProvenance {
  kind: "client_stated" | "inferred" | "assumption" | "standard_practice";
  quote?: string;
  sourceRef?: string;
  note?: string;
}

export interface ProvenanceVerification {
  provenance: BlockProvenance;
  status: QuoteStatus | "not_applicable";
  downgraded: boolean;
  reason: string | null;
}

/** Turn model provenance into block provenance. client_stated survives ONLY with a verified quote from a client-voice evidence entry. */
export function resolveProvenance(p: ModelProvenance, index: ReadonlyMap<string, EvidenceEntry>): ProvenanceVerification {
  if (p.kind !== "client_stated") {
    const entry = p.evidenceId ? index.get(p.evidenceId) : undefined;
    return {
      provenance: { kind: p.kind, note: p.note || undefined, sourceRef: entry?.sourceRef },
      status: "not_applicable",
      downgraded: false,
      reason: null,
    };
  }
  const downgrade = (reason: string): ProvenanceVerification => ({
    provenance: {
      kind: "inferred",
      sourceRef: index.get(p.evidenceId)?.sourceRef,
      note: `Downgraded from client-stated: ${reason}${p.quote ? ` Model quote: "${p.quote.slice(0, 300)}"` : ""}`.slice(0, 2000),
    },
    status: "failed",
    downgraded: true,
    reason,
  });
  const entry = index.get(p.evidenceId);
  if (!entry) return downgrade(`evidence id "${p.evidenceId}" does not exist.`);
  if (!entry.clientVoice) return downgrade("the evidence is a team note, not the client's words.");
  const check = verifyQuote(p.quote, entry.original, { allowShort: entry.kind === "answer" });
  if (check.status === "failed" || !check.canonicalQuote) return downgrade(check.reason ?? "quote not found.");
  return {
    provenance: { kind: "client_stated", quote: check.canonicalQuote, sourceRef: entry.sourceRef, note: p.note || undefined },
    status: check.status,
    downgraded: false,
    reason: null,
  };
}

/** Verify digest facts against their source text at read time (flags reader hallucinations before anything else uses them). */
export function verifyDigestFacts(source: EvidenceSource): { locator: string; status: QuoteStatus }[] {
  const statuses = verifyFactQuotes(source.text, source.facts);
  return source.facts.map((f, i) => ({ locator: f.locator, status: statuses[i] }));
}

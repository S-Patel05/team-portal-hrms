/**
 * Wave-2 integration asks (pure): GENERATION-KIT §16 ask 3 (acronym gate), ask 5 (shared
 * quote verification in the engine), the Blueprint system prompt carrying no person's name
 * (BUILD-CONTRACT §9/§10), and the legal-name matcher used by client-facing canaries.
 */
import { describe, expect, it } from "vitest";
import { undefinedAcronyms } from "@/modules/specs/model/gates";
import type { Block } from "@/modules/specs/model/blocks";
import { checkDigestQuotes, verifyFactQuotes, verifyQuote as engineVerifyQuote } from "@/modules/engine/quotes";
import { verifyDigestFacts, verifyQuote as generationVerifyQuote } from "@/modules/generation/model/quotes";
import { BLUEPRINT_SYSTEM } from "@/modules/generation/prompts/kit-text";
import { GEN_PROMPT_VERSIONS } from "@/modules/generation/model/schemas";
import { findLegalNames } from "@/modules/org/legal-name";

function requirement(id: string, statement: string): Block {
  return {
    id,
    type: "requirement",
    parentId: null,
    reqKey: `REQ-BWY-${id}`,
    title: "Reminder service",
    statement,
    priority: "must",
    status: "proposed",
    provenance: { kind: "inferred", note: "test" },
    classification: "build",
  } as unknown as Block;
}

describe("glossary gate (ask 3)", () => {
  it("treats tokens with a digit after the first letter as codes, not acronyms", () => {
    const blocks = [requirement("1", "When slip B14 or bay REM2 is booked, the system shall send the KDS ticket.")];
    const missing = undefinedAcronyms(blocks);
    expect(missing.has("B14")).toBe(false);
    expect(missing.has("REM2")).toBe(false);
    expect(missing.has("KDS")).toBe(true);
  });
});

describe("quote verification is shared by ENGINE and GENERATION (ask 5)", () => {
  const text = "Captains can approve extra work up to $1,000 without calling the owner. Above that, the yacht manager decides.";

  it("generation re-exports the engine's verifier", () => {
    expect(generationVerifyQuote).toBe(engineVerifyQuote);
    expect(engineVerifyQuote("approve extra work up to $1,000 without calling the owner", text).status).toBe("exact");
  });

  it("stamps every reader fact with its quote check and keeps unverifiable facts", () => {
    const digest = {
      summary: "s",
      documentType: "Email",
      facts: [
        { kind: "constraint", statement: "Approval limit", quote: "Captains can approve extra work up to $1,000", locator: "p1" },
        { kind: "goal", statement: "Invented", quote: "The owner wants a mobile app for guests in every cabin", locator: "p2" },
      ],
      openQuestions: [],
      suspiciousInstructions: [],
    };
    const checked = checkDigestQuotes(digest, text);
    expect(checked.facts.map((f) => f.quoteCheck)).toEqual(["exact", "failed"]);
    expect(checked.facts).toHaveLength(2);
    expect(checked.summary).toBe("s");
    expect(verifyFactQuotes(text, digest.facts)).toEqual(["exact", "failed"]);
    expect(verifyDigestFacts({ sourceId: "S1", title: "t", text, facts: digest.facts }).map((f) => f.status)).toEqual(["exact", "failed"]);
  });
});

describe("Blueprint system prompt (A11)", () => {
  it("names no person: system texts are byte-stable and never carry names", () => {
    expect(BLUEPRINT_SYSTEM).not.toMatch(/Morgan|Hale/);
    expect(BLUEPRINT_SYSTEM).toContain("30-minute Build Blueprint session with the company");
    expect(GEN_PROMPT_VERSIONS.blueprint).toBe("gen-blueprint-v2");
  });
});

describe("legal-name matcher for client-facing canaries (§9)", () => {
  const needles = ["Rohan Mehta", "Mehta Rohan", "Diego Santos"];

  it("finds whole names case-insensitively across line breaks", () => {
    expect(findLegalNames("Prepared by ROHAN MEHTA, Example Co", needles)).toEqual(["Rohan Mehta"]);
    expect(findLegalNames("Approved for baseline by Diego\nSantos · 3 Nov", needles)).toEqual(["Diego Santos"]);
    expect(findLegalNames("Mehta  Rohan", needles)).toEqual(["Mehta Rohan"]);
  });

  it("ignores work names, single parts and names inside longer words", () => {
    expect(findLegalNames("Prepared by Ravi M and Sam T", needles)).toEqual([]);
    expect(findLegalNames("Diego reviewed it; Santos Road branch", needles)).toEqual([]);
    expect(findLegalNames("XRohan Mehtaz", needles)).toEqual([]);
  });
});

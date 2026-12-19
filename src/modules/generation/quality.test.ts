/**
 * Generation quality rules added with the engine-specs pass (pure, no database, no AI):
 *  - section schemas split into module / narrative families inside the structured-output limits
 *  - house-voice wording hits and the simulated repair (verbatim quotes untouched)
 *  - simulated engine quirks: no assumption or open question for an answered question; month
 *    names, names and acronyms keep their capitals
 *  - step idempotency keys
 */
import { describe, expect, it } from "vitest";
import {
  AI_SECTION_KEYS,
  ModuleSectionSchema,
  NarrativeSectionSchema,
  fillSectionDraft,
  outputFormat,
  parseStepOutput,
  schemaComplexity,
  sectionFamily,
  type GenStepKind,
  type SectionDraft,
} from "./model/schemas";
import { buildEvidenceIndex, type EvidenceSource } from "./model/quotes";
import { heuristicOutline, heuristicSection, heuristicUnderstanding, isSettled, lowerCommon, lowerFirst, type HeuristicProject } from "./model/heuristics";
import { plainWording, repairInstruction, wordingHits } from "./model/wording";
import { HOUSE_LEXICON } from "./model/lexicon";
import { BLUEWATER_FIXTURES } from "./fixtures/bluewater";
import { stepIdempotencyKey, type StepKeyParts } from "./server/step-cache";
import { conformToSchema } from "@/modules/ai/providers/fake";

describe("structured output schemas stay inside the API limits", () => {
  const kinds: GenStepKind[] = ["understanding", "questions", "blueprint", "outline", "consistency", "blindReader"];
  const all = [
    ...kinds.map((k) => [k, outputFormat(k).schema] as const),
    ["module section", outputFormat("section", { sectionKey: "module:WO" }).schema] as const,
    ["narrative section", outputFormat("section", { sectionKey: "scope" }).schema] as const,
  ];

  it("has no optional or union-typed parameters (limits: 24 and 16 per request)", () => {
    for (const [name, schema] of all) {
      const c = schemaComplexity(schema);
      expect(c.optional, name).toBe(0);
      expect(c.unions, name).toBe(0);
    }
  });

  it("keeps every grammar well below the size of the old single section schema", () => {
    const full = schemaComplexity(outputFormat("section").schema);
    for (const [name, schema] of all) {
      const c = schemaComplexity(schema);
      expect(c.properties, name).toBeLessThanOrEqual(85);
      expect(c.enums, name).toBeLessThanOrEqual(14);
      expect(c.depth, name).toBeLessThanOrEqual(5);
      expect(c.properties, name).toBeLessThan(full.properties);
    }
  });

  it("splits sections into a module family and a narrative family, one format per family", () => {
    expect(sectionFamily("module:WO")).toBe("module");
    expect(sectionFamily("glossary")).toBe("narrative");
    expect(outputFormat("section", { sectionKey: "module:WO" })).toEqual(outputFormat("rewrite", { sectionKey: "module:REM" }));
    expect(outputFormat("section", { sectionKey: "scope" })).toEqual(outputFormat("section", { sectionKey: "nfr" }));
    expect(outputFormat("section", { sectionKey: "scope" }).name).not.toBe(outputFormat("section", { sectionKey: "module:WO" }).name);
    const mod = Object.keys(ModuleSectionSchema.shape);
    const nar = Object.keys(NarrativeSectionSchema.shape);
    expect(mod).toContain("stories");
    expect(mod).not.toContain("nfrs");
    expect(nar).toContain("nfrs");
    expect(nar).not.toContain("stories");
  });

  it("widens a family draft back to the full section draft", () => {
    const keys = Object.keys(BLUEWATER_FIXTURES).filter((k) => k.startsWith("section:"));
    expect(keys).toEqual(expect.arrayContaining(["section:scope", "section:module:WO"]));
    expect(AI_SECTION_KEYS.length).toBeGreaterThan(10);
    for (const key of keys) {
      const sectionKey = key.slice(8);
      const d = parseStepOutput("section", { text: JSON.stringify(BLUEWATER_FIXTURES[key]), stopReason: "end" }, { sectionKey });
      if (sectionFamily(sectionKey) === "module") expect(d.stories.length, key).toBeGreaterThan(0);
      for (const field of ["paragraphs", "tables", "requirements", "stories", "nfrs", "useCases", "edgeCases", "glossary", "assumptions", "risks", "openQuestions", "outOfScope"] as const) expect(Array.isArray(d[field]), `${key}.${field}`).toBe(true);
      expect(d.acceptance).toBeDefined();
    }
    const filled: SectionDraft = fillSectionDraft({ sectionKey: "scope", classification: "none" });
    expect(filled.stories).toEqual([]);
    expect(filled.acceptance).toEqual({ milestone: "", conditions: [] });
  });

  it("the fake provider shapes JSON like constrained decoding (undeclared keys dropped)", () => {
    const schema = outputFormat("section", { sectionKey: "scope" }).schema;
    const shaped = conformToSchema({ sectionKey: "scope", stories: [{ title: "x" }], nfrs: [], extra: 1 }, schema) as Record<string, unknown>;
    expect(shaped).not.toHaveProperty("stories");
    expect(shaped).not.toHaveProperty("extra");
    expect(shaped).toHaveProperty("nfrs");
  });
});

describe("house-voice wording repair", () => {
  it("finds banned and commercial wording but never in verbatim quotes or ids", () => {
    const draft = {
      paragraphs: [{ anchor: "", text: "Data flows seamlessly between the dock and the office.", tone: "plain" }],
      requirements: [{ title: "Deposit taken", statement: "When a deposit is paid, the system shall record it.", provenance: { kind: "client_stated", evidenceId: "E001", quote: "a seamless handover, please", note: "" } }],
    };
    expect(wordingHits(draft, HOUSE_LEXICON)).toEqual(["seamlessly", "deposit"]);
    expect(wordingHits({ provenance: { quote: "seamless" } }, HOUSE_LEXICON)).toEqual([]);
  });

  it("the simulated repair rewords the phrases and leaves quotes exactly as they were", () => {
    const draft = { text: "Data flows seamlessly. It is a smart, cutting-edge app.", provenance: { quote: "a seamless handover" } };
    const hits = wordingHits(draft, HOUSE_LEXICON);
    const fixed = plainWording(draft, hits);
    expect(wordingHits(fixed, HOUSE_LEXICON)).toEqual([]);
    expect(fixed.text).toBe("Data flows reliably. It is a rule-based, current app.");
    expect(fixed.provenance.quote).toBe("a seamless handover");
  });

  it("asks for the same answer with only the listed wording changed", () => {
    const t = repairInstruction(["seamlessly", "deposit"]);
    expect(t).toContain('"seamlessly"');
    expect(t).toMatch(/same structure/);
    expect(t).toMatch(/Keep every quote/);
  });

  it("the Bluewater planted phrase is a repair candidate", () => {
    expect(wordingHits(BLUEWATER_FIXTURES["section:system_overview"], HOUSE_LEXICON)).toContain("seamlessly");
  });
});

describe("simulated engine quirks (FakeProvider heuristics)", () => {
  it("keeps month and weekday names, names and acronyms capitalised", () => {
    expect(lowerFirst("November is the busy month.")).toBe("November is the busy month.");
    expect(lowerFirst("Morgan Hale ran the session.")).toBe("Morgan Hale ran the session.");
    expect(lowerFirst("QBO holds the invoices.")).toBe("QBO holds the invoices.");
    expect(lowerFirst("HubSpot holds the deals.")).toBe("HubSpot holds the deals.");
    expect(lowerFirst("The office types every job.")).toBe("the office types every job.");
    expect(lowerCommon("Office Manager")).toBe("office manager");
    expect(lowerCommon("Monday Dispatcher")).toBe("Monday dispatcher");
    expect(lowerCommon("QBO Clerk")).toBe("QBO clerk");
  });

  const facts = [
    "We must keep QuickBooks for invoicing. I don't want to change that.",
    "In March the office re-types every work order by hand.",
    "Technicians need to update work orders from their phones on the dock.",
  ];
  const src: EvidenceSource = { sourceId: "s1", title: "Call", text: facts.join("\n"), facts: facts.map((f, i) => ({ kind: "requirement", statement: f, quote: f, locator: `line ${i + 1}` })) };
  const index = buildEvidenceIndex([src], []);
  const open = ["Who approves extra work over the limit?", "How many technicians work on Saturday?"];
  const base: HeuristicProject = { project: { name: "Fleet care", code: "FLT", summary: "March is the start of the season for every boat." }, client: { name: "Coral Key Marine" }, sources: [{ id: "s1", title: "Call", digest: { summary: "A call.", openQuestions: open } }], understanding: null, state: null, questions: [] };

  it("never writes an assumption or an open question for a question the client already answered", () => {
    const before = heuristicUnderstanding(base, index);
    expect(before.unknowns.some((u) => /approves extra work/.test(u.gap))).toBe(true);
    const answered: HeuristicProject = {
      ...base,
      questions: [{ status: "answered", text: "Who approves extra work over the limit?", answer: "Luis, above 500 dollars.", area: "scope", topicKey: "approves_extra_work_over_limit" }],
    };
    expect(isSettled(before.unknowns.find((u) => /approves extra work/.test(u.gap))!.gap, answered.questions)).toBe(true);
    const after = heuristicUnderstanding(answered, index);
    expect(after.unknowns.some((u) => /approves extra work/.test(u.gap))).toBe(false);
    expect(after.unknowns.some((u) => /Saturday/.test(u.gap))).toBe(true);
    // even when the understanding still lists the gap, sections do not assume or ask about it again
    const withU: HeuristicProject = { ...answered, understanding: { data: before }, state: { confirmedModules: before.modules.map((m) => ({ code: m.code, name: m.name, classification: m.classification, purpose: m.purpose })) } };
    const outline = heuristicOutline(withU);
    const acd = heuristicSection(withU, outline, "acd");
    expect(acd.assumptions.some((a) => /approves extra work/.test(a.text))).toBe(false);
    for (const m of outline.modules) expect(heuristicSection(withU, outline, `module:${m.code}`).openQuestions.some((q) => /approves extra work/.test(q.text))).toBe(false);
  });

  it("a dismissed question is settled too; an open one is not", () => {
    const q = (status: string) => [{ status, text: "Who approves extra work?", answer: "", area: "scope", topicKey: "x" }];
    expect(isSettled("Who approves extra work?", q("dismissed"))).toBe(true);
    expect(isSettled("Who approves extra work?", q("open"))).toBe(false);
  });
});

describe("step idempotency key (inputs hash + prompt version + model)", () => {
  const parts: StepKeyParts = {
    stepKind: "section",
    promptVersion: "gen-section-v2+base-v1",
    schema: outputFormat("section", { sectionKey: "scope" }),
    provider: "anthropic",
    model: "claude-opus-5-5",
    effort: "high",
    system: [{ text: "base", cache: "1h" }, { text: "dossier", cache: "5m" }],
    messages: [{ role: "user", content: "Write scope" }],
  };
  it("is stable for the same request and changes with any input, prompt, schema, model or effort", () => {
    const k = stepIdempotencyKey(parts);
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(stepIdempotencyKey({ ...parts, system: [...parts.system] })).toBe(k);
    expect(stepIdempotencyKey({ ...parts, messages: [{ role: "user", content: "Write scope." }] })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, promptVersion: "gen-section-v3+base-v1" })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, schema: outputFormat("section", { sectionKey: "module:WO" }) })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, model: "claude-sonnet-5-5" })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, effort: "medium" })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, provider: "fake" })).not.toBe(k);
    expect(stepIdempotencyKey({ ...parts, system: [{ text: "base", cache: "1h" }, { text: "dossier v2", cache: "5m" }] })).not.toBe(k);
  });
});

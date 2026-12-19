/**
 * The proposal CLIENT DOCUMENT builder (PROP-01/02 → DOC-02/04) and the pricing canary needle
 * formats (PROP-04, DOC-STYLE C3). Pure: no database.
 */
import { describe, expect, it } from "vitest";
import { parseBody } from "@/modules/specs/model/blocks";
import { renderClientView, scanForPrices, toPlainText } from "@/modules/specs/model/export";
import { DEFAULT_TERMS, defaultScopeFor, findPriceText, scopeGroups, scopeItems, TIER_PRESETS, type Narrative } from "@/modules/proposals/model";
import { PROPOSAL_DOC_SECTIONS, PROPOSAL_SECTION_KEYS, WHY_US, formatValidUntil, proposalDocumentBlocks, proposalFactsOf, type ProposalDocInput } from "@/modules/proposals/document";
import docOutlines from "@/modules/generation/doc-outlines.json";
import { pricingNeedleStrings } from "@/modules/exports/model";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";

const blocks = restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref");
const groups = scopeGroups(blocks);
const items = scopeItems(groups);

function input(overrides: Partial<ProposalDocInput> = {}): ProposalDocInput {
  const narrative: Narrative = {
    summary: "You asked for one system.\n\nWe set out three options.",
    understanding: "Orders are typed twice today.",
    solutions: { basic: "POS and stock replaces the till.", pro: "Adds the books.", max: "Everything." },
    timeline: "Every option follows the same stages.",
    assumptions: ["Network access is ready before Build.", "One decision-maker answers within two days."],
    terms: DEFAULT_TERMS,
  };
  const tiers = (["basic", "pro", "max"] as const).map((key, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    key,
    name: ["POS and stock", "POS, stock and books", "Full Restaurant System"][i],
    tagline: TIER_PRESETS[key].tagline,
    summary: TIER_PRESETS[key].summary,
    phases: TIER_PRESETS[key].phases,
    deliverables: TIER_PRESETS[key].deliverables,
    scopeBlockIds: defaultScopeFor(key, items),
    effortTenths: [450, 700, 990][i],
  }));
  return {
    clientName: "Saffron House",
    projectName: "TableTop v2 Restaurant System",
    specTitle: "TableTop v2 SRS",
    baselineLabel: "Baseline 2 · v3",
    validUntil: "2026-12-24",
    recommendedTierId: tiers[1].id,
    tiers,
    groups,
    narrative,
    ...overrides,
  };
}

describe("proposal client document blocks", () => {
  it("is a valid, deterministic SPECS body with no requirements or pricing placeholders", () => {
    const a = proposalDocumentBlocks(input());
    const b = proposalDocumentBlocks(input());
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(() => parseBody({ blocks: a })).not.toThrow();
    expect(a.some((x) => x.type === "pricing_ref" || x.type === "requirement" || x.type === "user_story" || x.type === "nfr")).toBe(false);
    expect(new Set(a.map((x) => x.id)).size).toBe(a.length);
  });

  it("follows the A3 outline: summary, options, delivery, acceptance, risks, later, why, next steps, mapping", () => {
    const headings = proposalDocumentBlocks(input())
      .filter((x) => x.type === "heading" && x.level === 1)
      .map((x) => (x.type === "heading" ? x.text : ""));
    expect(headings).toEqual([
      PROPOSAL_DOC_SECTIONS.summary,
      PROPOSAL_DOC_SECTIONS.situation,
      PROPOSAL_DOC_SECTIONS.approach,
      PROPOSAL_DOC_SECTIONS.glance,
      "POS and stock",
      "POS, stock and books",
      "Full Restaurant System",
      PROPOSAL_DOC_SECTIONS.delivery,
      PROPOSAL_DOC_SECTIONS.acceptance,
      PROPOSAL_DOC_SECTIONS.risks,
      PROPOSAL_DOC_SECTIONS.later,
      PROPOSAL_DOC_SECTIONS.why,
      PROPOSAL_DOC_SECTIONS.nextSteps,
      PROPOSAL_DOC_SECTIONS.mapping,
    ]);
  });

  it("emits every section doc-outlines.json marks required for a proposal body, in outline order", () => {
    const outline = (docOutlines as unknown as { docTypes: { proposal: { sections: { key: string; required: unknown; frontMatter?: boolean; source: string }[] } } }).docTypes.proposal.sections;
    // Body sections code writes; the cover, control table, contents, acceptance block and terms are the export
    // frame's, and commercial terms are the pricing module's (priced copies only).
    const frameOwned = new Set(["cover", "document_control", "toc", "acceptance_signature", "terms", "commercial"]);
    const required = outline.filter((s) => s.required === true && !frameOwned.has(s.key)).map((s) => s.key);
    const emitted = proposalDocumentBlocks(input())
      .filter((b) => b.type === "heading" && b.level === 1)
      .map((b) => {
        const prefix = b.id.replace(/^prp-/, "").replace(/-\d+$/, "");
        return /^opt\d+$/.test(prefix) ? "option_detail" : PROPOSAL_SECTION_KEYS[prefix];
      });
    for (const key of required) expect(emitted, `required proposal section ${key}`).toContain(key);
    // and in the outline's order
    const order = outline.map((s) => s.key);
    const positions = [...new Set(emitted)].map((k) => order.indexOf(k));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("states what the options are based on, the top risks and the deferred scope; Why us is the fixed text", () => {
    const risks = [
      { text: "Supplier price lists arrive late.", mitigation: "Agree a cut-off date.", likelihood: "high" as const, impact: "high" as const },
      { text: "Low-impact typo risk.", mitigation: "", likelihood: "low" as const, impact: "low" as const },
      { text: "Branch network is unreliable.", mitigation: "Offline mode for the till.", likelihood: "medium" as const, impact: "high" as const },
      { text: "Staff turnover during Introduce.", mitigation: "Train two people per branch.", likelihood: "medium" as const, impact: "medium" as const },
    ];
    const blocks = proposalDocumentBlocks(input({ specDocumentNumber: "DOC-SRS-TABL", specContentHash: "a".repeat(60) + "b1c2", risks }));
    const text = toPlainText(renderClientView({ documentId: "d", title: "P", projectName: "P", versionLabel: "v1", state: "baselined", contentHash: "h", blocks }));
    expect(text).toContain("TableTop v2 SRS (DOC-SRS-TABL Baseline 2 · v3, content hash aaaaaaaaaaaaaaaa…b1c2)");
    // top three by likelihood x impact; the low one is left to the specification's register
    expect(text).toContain("Supplier price lists arrive late.");
    expect(text).toContain("Branch network is unreliable.");
    expect(text).toContain("Staff turnover during Introduce.");
    expect(text).not.toContain("Low-impact typo risk.");
    expect(text).toContain("Network access is ready before Build.");
    expect(text).toContain(WHY_US.points[3]);
    expect(text).toContain(WHY_US.lead);
    expect(text).toContain("grows into POS, stock and books without rework");
    for (const stage of ["Understand", "Scope", "Build", "Test", "Introduce", "Support"]) expect(text).toContain(stage);
    expect(findPriceText(text)).toBeNull();
    // the fixed texts never need a price warning before sharing (free-text scanner used by share links)
    expect(scanForPrices(blocks)).toEqual([]);
    // the frame reads the facts back from the issued blocks
    const facts = proposalFactsOf(blocks);
    expect(facts.options).toEqual([
      { name: "POS and stock", recommended: false },
      { name: "POS, stock and books", recommended: true },
      { name: "Full Restaurant System", recommended: false },
    ]);
    expect(facts.basedOn).toEqual({ title: "TableTop v2 SRS", documentNumber: "DOC-SRS-TABL", versionLabel: "Baseline 2 · v3", contentHash: "aaaaaaaaaaaaaaaa…b1c2" });
    expect(facts.validUntil).toBe("24 December 2026");
    // a version issued without the spec number still yields what it has
    expect(proposalFactsOf(proposalDocumentBlocks(input({ validUntil: null }))).basedOn).toEqual({ title: "TableTop v2 SRS", documentNumber: null, versionLabel: "Baseline 2 · v3", contentHash: null });
    expect(proposalFactsOf(proposalDocumentBlocks(input({ validUntil: null }))).validUntil).toBeNull();
  });

  it("the options matrix carries the recommendation callout (DOC-STYLE A3 options_at_a_glance)", () => {
    const blocks = proposalDocumentBlocks(input());
    const glance = blocks.filter((b) => b.id.startsWith("prp-glance-"));
    expect(glance.some((b) => b.type === "callout" && b.content[0].text === "Recommended.")).toBe(true);
    const none = proposalDocumentBlocks(input({ recommendedTierId: null })).filter((b) => b.id.startsWith("prp-glance-"));
    expect(none.some((b) => b.type === "callout" && b.content[0].text === "How to choose.")).toBe(true);
  });

  it("client copy: option names only, recommendation, validity once, no effort and no internal codes", () => {
    const view = renderClientView({ documentId: "d", title: "Proposal", projectName: "P", versionLabel: "v1", state: "baselined", contentHash: "h", blocks: proposalDocumentBlocks(input()) });
    const text = toPlainText(view);
    expect(text).toContain("We recommend POS, stock and books");
    expect(text).toContain("Includes everything in POS and stock, plus the following.");
    expect(text.match(/valid until/gi)).toHaveLength(1);
    expect(text).toContain(`valid until ${formatValidUntil("2026-12-24")}`);
    // effort is a review aid: internal block, dropped from client copies
    expect(text).not.toMatch(/person-day/i);
    // internal option codes never print (DOC-STYLE A3)
    expect(text).not.toMatch(/\b(Basic|Pro|Max)\b/);
    expect(JSON.stringify(view.blocks)).not.toMatch(/"(basic|pro|max)"/);
    // no money anywhere (requirement titles may name domain concepts such as payments)
    expect(findPriceText(text)).toBeNull();
    expect(text).not.toMatch(/\$\s?\d|USD\s?\d|PKR\s?\d/);
  });

  it("internal copies keep the effort table", () => {
    const all = proposalDocumentBlocks(input());
    const effort = all.find((x) => x.type === "table" && x.visibility === "internal");
    expect(effort && effort.type === "table" ? effort.rows[1].join(" ") : "").toMatch(/45 person-days/);
  });

  it("without a recommendation or validity date the document says neither", () => {
    const text = toPlainText(
      renderClientView({ documentId: "d", title: "P", projectName: "P", versionLabel: "v1", state: "baselined", contentHash: "h", blocks: proposalDocumentBlocks(input({ recommendedTierId: null, validUntil: null })) }),
    );
    expect(text).not.toMatch(/recommend/i);
    expect(text).not.toMatch(/valid until/i);
  });
});

describe("pricing canary needles (DOC-STYLE C3)", () => {
  it("always includes currency and two-decimal forms; bare grouped numbers only when distinctive", () => {
    const n = pricingNeedleStrings([{ minor: 280_000, currency: "USD" }]);
    expect(n).toEqual(expect.arrayContaining(["2,800.00", "2800.00", "$2,800", "USD 2,800", "$2,800.00"]));
    expect(n).not.toContain("2,800");
    expect(n).not.toContain("2800");
    const d = pricingNeedleStrings([{ minor: 4_432_000, currency: "USD" }]);
    expect(d).toEqual(expect.arrayContaining(["44,320", "44320.00", "$44,320"]));
    // ungrouped integers and raw minor units collide with Word/PDF internals (w:h="15840" twips)
    expect(d).not.toContain("44320");
    expect(d).not.toContain("4432000");
    expect(pricingNeedleStrings([{ minor: 1_584_000, currency: "USD" }])).not.toContain("15840");
    const pkr = pricingNeedleStrings([{ minor: 75_000_000, currency: "PKR" }]);
    expect(pkr).toEqual(expect.arrayContaining(["PKR 750,000", "Rs. 750,000", "750,000.00"]));
  });
  it("covers discounts by absolute value and non-integer milestone percentages", () => {
    const n = pricingNeedleStrings([{ minor: -250_000, currency: "USD" }], [3333, 5000]);
    expect(n).toContain("2,500.00");
    expect(n).toContain("33.33%");
    expect(n).not.toContain("50%");
  });
  it("never emits needles with fewer than three digits", () => {
    expect(pricingNeedleStrings([{ minor: 500, currency: "USD" }]).every((s) => s.replace(/[^\d]/g, "").length >= 3)).toBe(true);
  });
});

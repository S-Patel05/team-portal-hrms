import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import {
  comparisonRows,
  comparisonText,
  defaultScopeFor,
  findPriceText,
  parseDaysToTenths,
  personDays,
  reconcileScope,
  scanNarrativeForPrices,
  scopeGroups,
  scopeItems,
  suggestedOverhead,
  tierEffort,
  timelineWeeks,
  emptyNarrative,
  narrativeEquals,
  redactFlaggedNarrative,
  PRICE_WITHHELD,
  optionNameIssue,
  DEFAULT_TERMS,
  DEMO_OPTION_NAME_MAX_CHARS,
  demoSwitcherLabel,
  TIER_PRESETS,
} from "@/modules/proposals/model";
import { draftContextText, draftInstruction, fakeDraft, solutionsByTierKey, type ProposalDraftInput } from "@/modules/proposals/ai-context";
import { FULL_BP, lineAmount, milestoneAmounts, parseMajor, parsePercent, tierTotal, validateSheet, minorToMajorInput } from "@/modules/pricing/lib/calc";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { findPricingLeak } from "../helpers/pricing-canary";

const blocks = restaurantSpecV1().blocks;

describe("scope groups and default tiers", () => {
  const groups = scopeGroups(blocks);
  const items = scopeItems(groups);

  it("groups active requirements under their module, skipping withdrawn and won't-have items", () => {
    expect(groups.some((g) => g.isModule && /Point of sale/.test(g.title))).toBe(true);
    expect(items.length).toBeGreaterThan(10);
    expect(items.every((i) => i.priority !== "wont")).toBe(true);
    expect(new Set(items.map((i) => i.blockId)).size).toBe(items.length);
  });

  it("builds nested default scopes by priority (Basic ⊆ Pro ⊆ Max)", () => {
    const b = new Set(defaultScopeFor("basic", items));
    const p = new Set(defaultScopeFor("pro", items));
    const m = new Set(defaultScopeFor("max", items));
    expect([...b].every((x) => p.has(x)) && [...p].every((x) => m.has(x))).toBe(true);
    expect(b.size).toBeGreaterThan(0);
    expect(m.size).toBe(items.length);
  });

  it("drops scope that no longer exists after a re-pin", () => {
    const r = reconcileScope([items[0].blockId, "gone"], items);
    expect(r).toEqual({ kept: [items[0].blockId], dropped: ["gone"] });
  });

  it("computes coverage for the comparison table without any money", () => {
    const tiers = [
      { id: "a", key: "basic", name: "Basic", scopeBlockIds: defaultScopeFor("basic", items), weeks: 13, effortTenths: 450, deliverables: [] },
      { id: "b", key: "max", name: "Max", scopeBlockIds: defaultScopeFor("max", items), weeks: 26, effortTenths: 900, deliverables: [] },
    ];
    const rows = comparisonRows(groups, tiers);
    expect(rows.every((r) => r.cells[1].coverage === "full")).toBe(true);
    const text = comparisonText(groups, tiers);
    expect(text).toContain("| Timeline | 13 weeks | 26 weeks |");
    expect(text).not.toMatch(/\$|USD|price/i);
  });
});

describe("effort and timeline (not pricing)", () => {
  it("sums in-scope estimates in tenths of a day and counts the unestimated", () => {
    const est = new Map([
      ["a", 25],
      ["b", 30],
    ]);
    expect(tierEffort(["a", "b", "c"], est, 10)).toEqual({ requirementsTenths: 55, overheadTenths: 10, totalTenths: 65, estimated: 2, unestimated: 1 });
    expect(personDays(65)).toBe("6.5 person-days");
    expect(personDays(10)).toBe("1 person-day");
    expect(parseDaysToTenths("2.5")).toBe(25);
    expect(parseDaysToTenths("-1")).toBeNull();
    expect(suggestedOverhead(1000, 15)).toBe(150);
    expect(timelineWeeks([{ weeks: 2 }, { weeks: 3 }])).toBe(5);
  });
});

describe("free-text price scanner", () => {
  it.each(["The Pro option costs $45,000.", "Total USD 12000 payable", "about 40k budget for this", "billed at 120 per hour", "Fee: 5000", "Rs. 250,000 per month"])("flags %s", (s) => {
    expect(findPriceText(s)).not.toBeNull();
  });
  it.each(["Delivered in 13 weeks with 2 weeks of support.", "P95 ≤ 10 s on 8 concurrent users", "A 5% service charge applies to dine-in orders", "Fees are invoiced according to the payment schedule."])("does not flag %s", (s) => {
    expect(findPriceText(s)).toBeNull();
  });
  it("scans every narrative section and keeps the default terms clean", () => {
    const n = emptyNarrative(["basic"]);
    expect(scanNarrativeForPrices(n)).toEqual([]);
    expect(findPriceText(DEFAULT_TERMS)).toBeNull();
    const flagged = scanNarrativeForPrices({ ...n, solutions: { basic: "Basic is $9,000." } }, { basic: "Basic" });
    expect(flagged[0].section).toBe("Solution: Basic");
  });
});

describe("AI context builder", () => {
  const input: ProposalDraftInput = {
    proposalTitle: "TableTop v2: options",
    reference: "SH-TABL-P1",
    projectName: "TableTop v2 Restaurant System",
    projectCode: "SH-TABL",
    projectType: "New build",
    clientName: "Saffron House",
    clientIndustry: "Restaurants",
    specTitle: "TableTop v2 SRS",
    baselineLabel: "Baseline 2 · v3",
    specText: "# TABL\n\nREQ-TABL-001 Dine-in orders",
    comparisonText: "| Area | POS and stock |",
    tiers: [{ key: "basic", promptKey: "option-1", name: "POS and stock", tagline: "Core", summary: "Musts only.", weeks: 13, phases: [{ name: "Build", weeks: 13 }], deliverables: ["POS"], effortTenths: 950, scopeText: "- REQ-TABL-001 Dine-in orders [Must]" }],
  };
  it("is deterministic, carries options and spec, and never effort, prices or internal keys", () => {
    const view = asAudienceView("internal", input);
    const text = draftContextText(view);
    expect(text).toBe(draftContextText(view));
    expect(text).toContain('<version key="option-1">');
    expect(text).toContain("REQ-TABL-001");
    expect(text).not.toContain("95"); // effort in person-days is not sent
    // internal codes never reach the model (DOC-STYLE A3)
    expect(text + draftInstruction(view)).not.toMatch(/key="basic"|"basic" =/);
    expect(findPricingLeak(text)).toBeNull();
    const draft = fakeDraft(view);
    expect(draft.solutions.map((s) => s.tierKey)).toEqual(["option-1"]);
    expect(solutionsByTierKey(view, draft.solutions)).toEqual({ basic: draft.solutions[0].text });
    expect(findPriceText(JSON.stringify(draft))).toBeNull();
  });
});

describe("client-facing version names (user decision 2026-11-24: professional, never forced)", () => {
  it.each(["Basic", "Pro", "Max", "Gold", "Max reporting", "Pro plan", "Large", "Essential", "Enterprise"])("accepts %s (no word is refused)", (name) => {
    expect(optionNameIssue(name)).toBeNull();
  });
  it.each(["POS and stock", "POS, stock and books", "Full Restaurant System", "Connect + Automate", "Professional services"])("accepts %s", (name) => {
    expect(optionNameIssue(name)).toBeNull();
  });
  it("40 characters is the only length rule; demo switchers shorten longer names for display", () => {
    expect(optionNameIssue("One two three four five")).toBeNull();
    expect(optionNameIssue("x".repeat(41))).toMatch(/40 characters/);
    expect(optionNameIssue("Restaurant operations suite")).toBeNull();
    expect(demoSwitcherLabel("Restaurant operations suite")).toBe("Restaurant operatio…");
    expect(demoSwitcherLabel("Restaurant operations suite").length).toBeLessThanOrEqual(DEMO_OPTION_NAME_MAX_CHARS);
    expect(demoSwitcherLabel("Full platform")).toBe("Full platform");
    expect(optionNameIssue("   ")).toMatch(/Name the version/);
  });
  it("presets are valid, demo-ready outcome names", () => {
    for (const p of Object.values(TIER_PRESETS)) {
      expect(optionNameIssue(p.name, { maxChars: DEMO_OPTION_NAME_MAX_CHARS })).toBeNull();
      expect(p.deliverables.join(" ")).not.toMatch(/everything in/i);
    }
  });
  it("default project terms carry no commercial wording", () => {
    expect(DEFAULT_TERMS).not.toMatch(/fee|invoice|payment|price|no extra charge|valid until/i);
  });
});

describe("pricing arithmetic (exact minor units)", () => {
  it("rounds quantity × unit half-up and makes discounts negative", () => {
    expect(lineAmount({ kind: "fee", quantityHundredths: 4250, unitMinor: 36_001 })).toBe(1_530_043);
    expect(lineAmount({ kind: "discount", quantityHundredths: 100, unitMinor: 50_000 })).toBe(-50_000);
    expect(tierTotal([{ kind: "fee", quantityHundredths: 150, unitMinor: 333 }])).toBe(500); // 499.5 → 500
  });
  it("allocates milestones exactly, so they always sum to the total", () => {
    const parts = milestoneAmounts(100_001, "USD", [3333, 3333, 3334]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(100_001);
  });
  it("validates sheets: lines, labels, 100% milestones, no net-negative totals", () => {
    const ok = validateSheet({ currency: "USD", lines: [{ kind: "fee", label: "Build", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: 10_000 }], milestones: [{ label: "All", trigger: "", percentBp: FULL_BP }] });
    expect(ok).toEqual([]);
    const bad = validateSheet({
      // Any supported ISO currency is allowed (company settings pick the default); unknown codes are not.
      currency: "XYZ",
      lines: [{ kind: "discount", label: "", description: "", quantityHundredths: 100, unit: "fixed", unitMinor: 10_000 }],
      milestones: [{ label: "Half", trigger: "", percentBp: 5000 }],
    });
    expect(bad.map((i) => i.field)).toEqual(expect.arrayContaining(["currency", "lines.0.label", "milestones"]));
  });
  it("parses money and percent input without floats", () => {
    expect(parseMajor("12,500.5")).toBe(1_250_050);
    expect(parseMajor("-500")).toBe(-50_000);
    expect(parseMajor("1.234")).toBeNull();
    expect(minorToMajorInput(1_250_050)).toBe("12500.50");
    expect(parsePercent("33.33")).toBe(3333);
    expect(parsePercent("0")).toBeNull();
  });
});

describe("narrative helpers (editor dirty flag, PROP-05 reviewer redaction)", () => {
  const base = { ...emptyNarrative(["basic", "pro"]), summary: "One system.", solutions: { basic: "Till.", pro: "Till and books." }, assumptions: ["Network ready."] };

  it("compares field by field: a jsonb round trip that reorders keys is not an unsaved change", () => {
    // what Postgres jsonb hands back: a different object key order throughout
    const fromDb = JSON.parse(JSON.stringify({ terms: base.terms, summary: base.summary, timeline: base.timeline, solutions: { pro: "Till and books.", basic: "Till." }, assumptions: base.assumptions, understanding: base.understanding }));
    expect(JSON.stringify(fromDb)).not.toBe(JSON.stringify(base));
    expect(narrativeEquals(base, fromDb, ["basic", "pro"])).toBe(true);
    expect(narrativeEquals(base, { ...fromDb, summary: "Changed." }, ["basic", "pro"])).toBe(false);
    expect(narrativeEquals(base, { ...fromDb, solutions: { basic: "Till.", pro: "" } }, ["basic", "pro"])).toBe(false);
    expect(narrativeEquals(base, { ...fromDb, assumptions: ["Network ready.", "  "] }, ["basic", "pro"])).toBe(true);
  });

  it("withholds every flagged passage from a price-free copy and keeps the rest", () => {
    const priced = { ...base, summary: "The Pro tier costs $42,000.", solutions: { basic: "Till.", pro: "Books for USD 12,500." } };
    expect(scanNarrativeForPrices(priced).length).toBe(2);
    const red = redactFlaggedNarrative(priced);
    expect(red.summary).toBe(PRICE_WITHHELD);
    expect(red.solutions.pro).toBe(PRICE_WITHHELD);
    expect(red.solutions.basic).toBe("Till.");
    expect(JSON.stringify(red)).not.toMatch(/42,000|12,500/);
    expect(scanNarrativeForPrices(red)).toEqual([]);
  });
});

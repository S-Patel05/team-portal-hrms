import { describe, expect, it } from "vitest";
import { fakeActor } from "../../../../tests/helpers/actor";
import { expectNoPricingLeak, PRICE_CANARY_TEXT } from "../../../../tests/helpers/pricing-canary";
import { normalizeParents, outlineOf, parseBody, specBodySchema, type Block } from "./blocks";
import { canonicalJson } from "./canonical";
import { diffBlocks, longestIncreasingSubsequence } from "./diff";
import { classificationSummary, renderAudienceView, renderClientView, scanForPrices, toPlainText, traceabilityMatrix } from "./export";
import { evaluateGates, undefinedAcronyms } from "./gates";
import { applyKeys, deriveDocCode, formatReqKey, reconcileKeys } from "./keys";
import { blockText, textFingerprint } from "./text";
import { blocksToDoc, docToBlocks } from "../editor/convert";
import { restaurantSpecV1 } from "../seed-content";

const id = (n: number) => `blk-${String(n).padStart(6, "0")}`;
const h = (n: number, text: string, level: 1 | 2 | 3 = 1, role: "none" | "out_of_scope" = "none"): Block => ({
  id: id(n),
  parentId: null,
  visibility: "all",
  type: "heading",
  level,
  text,
  role,
  classification: null,
});
const p = (n: number, text: string): Block => ({ id: id(n), parentId: null, visibility: "all", type: "paragraph", content: [{ text }] });
const req = (n: number, title: string, extra: Partial<Extract<Block, { type: "requirement" }>> = {}): Block => ({
  id: id(n),
  parentId: null,
  visibility: "all",
  type: "requirement",
  reqKey: null,
  title,
  statement: `${title} statement`,
  rationale: "",
  priority: "must",
  status: "active",
  classification: "build",
  provenance: { kind: "inferred" },
  traces: [],
  ...extra,
});

function completeSpec(): Block[] {
  return normalizeParents([
    h(1, "Scope"),
    p(2, "What we build."),
    h(3, "Out of scope", 1, "out_of_scope"),
    { id: id(4), parentId: null, visibility: "all", type: "list", style: "bullet", items: [[{ text: "Mobile apps" }]] },
    h(5, "Glossary"),
    { id: id(6), parentId: null, visibility: "all", type: "glossary_term", term: "Point of sale (POS)", definition: "The ordering app." },
    h(7, "POS"),
    req(8, "Split bills", { reqKey: "REQ-TABL-001", statement: "The POS splits bills." }),
    {
      id: id(9),
      parentId: null,
      visibility: "all",
      type: "user_story",
      reqKey: "US-TABL-001",
      title: "Split",
      asA: "cashier",
      iWant: "to split",
      soThat: "groups pay",
      acceptanceCriteria: [{ id: id(90), kind: "happy", given: "an order", when: "I split by 2", then: "two bills" }],
      priority: "must",
      status: "active",
      classification: null,
      provenance: { kind: "client_stated", quote: "Groups split bills", sourceRef: "Call 1" },
      traces: ["REQ-TABL-001"],
    },
    {
      id: id(10),
      parentId: null,
      visibility: "all",
      type: "nfr",
      reqKey: "NFR-TABL-001",
      title: "Fast",
      category: "performance",
      statement: "Fast enough",
      metric: "P95 latency",
      threshold: "≤ 120 ms",
      condition: "LAN",
      method: "k6",
      priority: "must",
      status: "active",
      classification: null,
      provenance: { kind: "standard_practice" },
      traces: [],
    },
    { id: id(11), parentId: null, visibility: "all", type: "assumption", text: "One branch", owner: "", validateBy: "", acknowledged: true },
  ]);
}

describe("block schema (SPEC-02, PITFALLS F7)", () => {
  it("requires a verbatim quote and source for client-stated provenance", () => {
    const bad = req(1, "X", { provenance: { kind: "client_stated" } });
    const r = specBodySchema.safeParse({ blocks: [bad] });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toMatch(/verbatim quote/);
    const ok = req(1, "X", { provenance: { kind: "client_stated", quote: "we need X", sourceRef: "Call" } });
    expect(specBodySchema.safeParse({ blocks: [ok] }).success).toBe(true);
  });

  it("rejects duplicate block ids, javascript: links and invented key formats", () => {
    expect(specBodySchema.safeParse({ blocks: [p(1, "a"), p(1, "b")] }).success).toBe(false);
    const link: Block = { id: id(2), parentId: null, visibility: "all", type: "paragraph", content: [{ text: "x", href: "javascript:alert(1)" }] };
    expect(specBodySchema.safeParse({ blocks: [link] }).success).toBe(false);
    expect(specBodySchema.safeParse({ blocks: [req(3, "X", { reqKey: "REQ-1.2.3" })] }).success).toBe(false);
  });

  it("derives parents from heading levels", () => {
    const blocks = parseBody({ blocks: [h(1, "A"), p(2, "a"), h(3, "A.1", 2), p(4, "b"), h(5, "B"), p(6, "c")] }).blocks;
    expect(blocks.map((b) => b.parentId)).toEqual([null, id(1), id(1), id(3), null, id(5)]);
    expect(outlineOf(blocks).map((o) => o.number)).toEqual(["1", "1.1", "2"]);
  });
});

describe("requirement keys (SPEC-02, PITFALLS G3)", () => {
  it("discards client-supplied keys for unknown blocks and forces registered keys", () => {
    const blocks = [req(1, "A", { reqKey: "REQ-TABL-999" }), req(2, "B", { reqKey: "REQ-TABL-001" })];
    const registry = new Map([[id(2), { requirement: "REQ-TABL-007" }]]);
    const { blocks: out, needs } = reconcileKeys(blocks, registry);
    expect(needs).toEqual([{ blockId: id(1), kind: "requirement" }]);
    expect((out[0] as { reqKey: string | null }).reqKey).toBeNull();
    expect((out[1] as { reqKey: string | null }).reqKey).toBe("REQ-TABL-007");
    const applied = applyKeys(out, new Map([[id(1), "REQ-TABL-008"]]));
    expect((applied[0] as { reqKey: string | null }).reqKey).toBe("REQ-TABL-008");
  });

  it("formats keys and derives document codes", () => {
    expect(formatReqKey("user_story", "TABL", 7)).toBe("US-TABL-007");
    expect(formatReqKey("nfr", "HPM", 1234)).toBe("NFR-HPM-1234");
    expect(deriveDocCode("TABL v2 Restaurant System")).toBe("TABL");
    expect(deriveDocCode("Harbor Point Marine")).toBe("HPM");
  });
});

describe("completeness gates (SPEC-08)", () => {
  it("pass for a complete spec", () => {
    const r = evaluateGates(completeSpec());
    expect(r.gates.filter((g) => !g.passed).map((g) => g.id)).toEqual([]);
    expect(r.passed).toBe(true);
  });

  it("fail with the specific reason for each gap", () => {
    const blocks: Block[] = completeSpec().map((b): Block => {
      if (b.type === "user_story") return { ...b, acceptanceCriteria: [] };
      if (b.type === "nfr") return { ...b, threshold: "" };
      if (b.type === "assumption") return { ...b, acknowledged: false };
      if (b.type === "list") return { ...b, items: [] };
      return b;
    });
    blocks.push({ id: id(20), parentId: null, visibility: "all", type: "open_question", text: "Rate?", area: "", owner: "", blocking: true, status: "open", answer: "", whyItMatters: "" });
    blocks.push(req(21, "Uses KDS", { reqKey: "REQ-TABL-002", statement: "Tickets go to the KDS" }));
    blocks.push(req(22, "Unsaved"));
    const r = evaluateGates(normalizeParents(blocks));
    const failing = Object.fromEntries(r.gates.filter((g) => !g.passed).map((g) => [g.id, g.issues.map((i) => i.label).join(" | ")]));
    expect(Object.keys(failing).sort()).toEqual(["acceptance_criteria", "assumptions", "glossary", "nfr_measurable", "open_questions", "out_of_scope", "requirements_complete"].sort());
    expect(failing.glossary).toMatch(/"KDS" is used but not defined/);
    expect(failing.nfr_measurable).toMatch(/missing threshold/);
    expect(failing.requirements_complete).toMatch(/allocate a permanent key/);
  });

  it("does not count an NFR as measurable when its threshold has no number (every document kind)", () => {
    const vague = completeSpec().map((b): Block => (b.type === "nfr" ? { ...b, metric: "speed", threshold: "fast", method: "eyeball" } : b));
    const r = evaluateGates(vague);
    const gate = r.gates.find((g) => g.id === "nfr_measurable")!;
    expect(gate.passed).toBe(false);
    expect(gate.issues.map((i) => i.label).join(" ")).toMatch(/threshold has no number/);
    expect(r.passed).toBe(false);
    const measurable = completeSpec().map((b): Block => (b.type === "nfr" ? { ...b, threshold: "p95 under 300 ms" } : b));
    expect(evaluateGates(measurable).gates.find((g) => g.id === "nfr_measurable")!.passed).toBe(true);
  });

  it("treats parenthesised acronyms in glossary terms as defined and ignores withdrawn items", () => {
    const blocks = completeSpec();
    blocks.push(req(30, "POS prints", { reqKey: "REQ-TABL-009", statement: "The POS prints" }));
    blocks.push(req(31, "Old", { reqKey: "REQ-TABL-010", statement: "Uses the XYZ thing", status: "withdrawn" }));
    expect(undefinedAcronyms(blocks).size).toBe(0);
  });
});

describe("structural diff (SPEC-07, PITFALLS G4)", () => {
  it("aligns by block id and reports added, removed, modified and word-level changes", () => {
    const a = [h(1, "A"), p(2, "The cat sat"), req(3, "R", { reqKey: "REQ-TABL-001" }), p(4, "gone")];
    const b = [h(1, "A"), p(2, "The black cat sat"), req(3, "R", { reqKey: "REQ-TABL-001", status: "withdrawn" }), p(5, "new")];
    const d = diffBlocks(a, b);
    expect(d.stats).toMatchObject({ added: 1, removed: 1, modified: 2, unchanged: 1, moved: 0 });
    const para = d.entries.find((e) => e.blockId === id(2))!;
    expect(para.fields[0].parts.filter((x) => x.op === "ins").map((x) => x.text.trim())).toEqual(["black"]);
    expect(d.requirementChanges).toEqual([{ blockId: id(3), reqKey: "REQ-TABL-001", title: "R", change: "withdrawn" }]);
    // removed block is placed where it used to be (after block 3)
    expect(d.entries.map((e) => e.blockId)).toEqual([id(1), id(2), id(3), id(4), id(5)]);
  });

  it("ignores whitespace and smart-quote noise", () => {
    const d = diffBlocks([p(1, "It’s  here")], [p(1, "It's here")]);
    expect(d.identical).toBe(true);
  });

  it("marks only the block that actually moved", () => {
    const a = [p(1, "a"), p(2, "b"), p(3, "c"), p(4, "d")];
    const b = [p(1, "a"), p(3, "c"), p(4, "d"), p(2, "b")];
    const d = diffBlocks(a, b);
    expect(d.entries.filter((e) => e.moved).map((e) => e.blockId)).toEqual([id(2)]);
    expect([...longestIncreasingSubsequence([0, 2, 3, 1])].sort()).toEqual([0, 1, 2]);
  });

  it("diffs acceptance criteria by their own id", () => {
    const base = completeSpec();
    const story = base.find((x) => x.type === "user_story")!;
    const changed = base.map((x) =>
      x.id === story.id && x.type === "user_story"
        ? { ...x, acceptanceCriteria: [{ ...x.acceptanceCriteria[0], then: "two equal bills" }, { id: id(91), kind: "negative" as const, given: "g", when: "w", then: "t" }] }
        : x,
    );
    const e = diffBlocks(base, changed).entries.find((x) => x.blockId === story.id)!;
    expect(e.acceptance.map((a) => a.kind).sort()).toEqual(["added", "modified"]);
  });
});

describe("audience views and exports (pricing seam)", () => {
  const withPricing = () => [...completeSpec(), { id: id(40), parentId: null, visibility: "all" as const, type: "pricing_ref" as const, optionId: PRICE_CANARY_TEXT, label: "Price" }];
  const doc = () => ({ documentId: "d", title: "T", projectName: "P", versionLabel: "v1", state: "saved", contentHash: null, blocks: withPricing() });

  it("strips pricing_ref for actors without pricing.view (derived from the actor, not a flag)", () => {
    const employee = renderAudienceView(doc(), fakeActor("employee"));
    const admin = renderAudienceView(doc(), fakeActor("admin"));
    const manager = renderAudienceView(doc(), fakeActor("manager"));
    expectNoPricingLeak(employee, "employee view");
    expectNoPricingLeak(admin, "admin view (no pricing grant)");
    expect(JSON.stringify(manager)).toContain(PRICE_CANARY_TEXT);
    expect((employee as { audience?: string }).audience).toBe("internal");
    expect((manager as { audience?: string }).audience).toBe("manager");
    expectNoPricingLeak(toPlainText(employee), "plain text");
  });

  it("client view drops internal blocks and their children", () => {
    const blocks = normalizeParents([h(1, "Internal notes"), p(2, "secret"), h(3, "Public"), p(4, "hello")]).map((b) => (b.id === id(1) ? { ...b, visibility: "internal" as const } : b));
    const view = renderClientView({ ...doc(), blocks });
    expect(view.blocks.map((b) => b.id)).toEqual([id(3), id(4)]);
  });

  it("builds a traceability matrix with resolved and reverse links", () => {
    const rows = traceabilityMatrix({ blocks: completeSpec() });
    const r = rows.find((x) => x.reqKey === "REQ-TABL-001")!;
    expect(r.tracedBy).toEqual(["US-TABL-001"]);
    const s = rows.find((x) => x.reqKey === "US-TABL-001")!;
    expect(s.traces).toEqual([{ key: "REQ-TABL-001", resolved: true }]);
    expect(s.acceptanceCriteria).toBe(1);
    expect(s.module).toBe("POS");
  });

  it("summarizes Keep / Connect / Automate / Build (SPEC-13)", () => {
    const blocks = completeSpec().map((b) => (b.type === "heading" && b.text === "POS" ? { ...b, classification: "build" as const } : b));
    const s = classificationSummary(blocks);
    expect(s.rows.find((r) => r.classification === "build")).toMatchObject({ modules: ["POS"], requirements: 3 });
  });

  it("flags prices typed into prose", () => {
    expect(scanForPrices([p(1, "The budget is $40,000 for phase one")])).toHaveLength(1);
    expect(scanForPrices([p(1, "Card payments stay on the terminals")])).toHaveLength(0);
  });
});

describe("editor mapping (SPEC-04)", () => {
  it("round-trips the sample spec through the Tiptap document losslessly", () => {
    const { blocks } = restaurantSpecV1();
    const parsed = parseBody({ blocks }).blocks.filter((b) => !(b.type === "paragraph" && b.content.length === 0));
    const back = docToBlocks(blocksToDoc(parsed));
    expect(canonicalJson(back)).toBe(canonicalJson(parsed));
  });

  it("re-mints duplicate ids from copy-paste and keeps marks and safe links", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "paragraph", attrs: { blockId: id(1) }, content: [{ type: "text", text: "Bold", marks: [{ type: "bold" }] }, { type: "text", text: " link", marks: [{ type: "link", attrs: { href: "javascript:x" } }] }] },
        { type: "paragraph", attrs: { blockId: id(1) }, content: [{ type: "text", text: "copy" }] },
      ],
    };
    const out = docToBlocks(doc);
    expect(new Set(out.map((b) => b.id)).size).toBe(2);
    expect(out[0]).toMatchObject({ type: "paragraph", content: [{ text: "Bold", marks: ["bold"] }, { text: " link" }] });
    expect(JSON.stringify(out)).not.toContain("javascript");
  });
});

describe("text helpers", () => {
  it("fingerprints are stable across whitespace changes and differ on content", () => {
    expect(textFingerprint("a  b")).toBe(textFingerprint("a b"));
    expect(textFingerprint("a b")).not.toBe(textFingerprint("a c"));
    expect(blockText(req(1, "Title"))).toContain("Title statement");
  });
});

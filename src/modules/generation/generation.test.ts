/**
 * GENERATION pure tests: the whole pipeline over the Bluewater fixtures with the real model
 * code and the real SPECS model (no database, no AI), plus the rules that must never break:
 * the published score formula, mechanical quote verification, server-side ID allocation, and
 * suggestion merging that never overwrites a human edit.
 */
import { describe, expect, it } from "vitest";
import { isRequirementLike, parseBody, type Block } from "@/modules/specs/model/blocks";
import { applyKeys, formatReqKey, reconcileKeys } from "@/modules/specs/model/keys";
import { diffBlocks } from "@/modules/specs/model/diff";
import { heuristicDigest } from "@/modules/engine/quarantine";
import { AI_SECTION_KEYS, HOUSE_OUTLINE, outputFormat, parseStepOutput, toOutputSchema, type BlueprintOutput, type OutlineOutput, type QuestionsOutput, type SectionDraft, type Understanding } from "./model/schemas";
import { buildEvidenceIndex, resolveProvenance, verifyDigestFacts, verifyQuote, type EvidenceAnswer, type EvidenceEntry, type EvidenceSource } from "./model/quotes";
import { METRICS, evaluateExtendedGates, rankQuestions, scoreArea, scoreUnderstanding, type RegisterQuestion } from "./model/scoring";
import { assembleDocument, blueprintBlocks, blueprintBudget, buildRewriteSuggestion, fillTraces, rangeHashes, renderWithAnchors, sectionRange, FIXED_TEXT, type RegisterRow } from "./model/assemble";
import { evidenceOkMap, verifyUnderstanding } from "./model/understanding";
import { applySuggestion, blockFingerprint, describeSuggestion, engineFingerprints, humanEditedIds, mergeSection } from "./model/merge";
import { blindReaderFindings, consistencyFindings, deterministicFindings } from "./model/findings";
import { estimateRun, judgeEstimate } from "./model/estimate";
import { HOUSE_LEXICON } from "./model/lexicon";
import { heuristicBlindReader, heuristicBlueprint, heuristicOutline, heuristicQuestions, heuristicRewrite, heuristicSection, heuristicUnderstanding, type HeuristicProject } from "./model/heuristics";
import { BLUEWATER_DIGESTS, BLUEWATER_FIXTURES, BLUEWATER_PROJECT } from "./fixtures/bluewater";
import { BLUEWATER_SOURCE_TEXT } from "./fixtures/bluewater/sources";
import { blockText } from "@/modules/specs/model/text";
import expectedRanking from "./fixtures/bluewater/expected/question-ranking.json";
import { GEN_BASE_SYSTEM } from "./prompts/base";

const P = BLUEWATER_PROJECT;
const fx = <T>(key: string) => BLUEWATER_FIXTURES[key] as T;
const parse = <K extends Parameters<typeof parseStepOutput>[0]>(kind: K, key: string) => parseStepOutput(kind, { text: JSON.stringify(fx(key)), stopReason: "end" });

const sources: EvidenceSource[] = P.sources.map((s) => ({ sourceId: s.id, title: s.title, text: BLUEWATER_SOURCE_TEXT[s.file], facts: (BLUEWATER_DIGESTS[s.id] as { facts: EvidenceSource["facts"] }).facts }));
const index0 = buildEvidenceIndex(sources, []);
const understanding = parse("understanding", "understanding") as Understanding;
const verified = verifyUnderstanding(understanding, new Map(index0.map((e) => [e.id, e])));

function round1() {
  const q = parse("questions", "questions") as QuestionsOutput;
  const before = scoreUnderstanding({ understanding: verified.understanding, register: [], evidenceOk: evidenceOkMap(verified.checks) });
  const ranked = rankQuestions(q.questions, [], new Map(before.areas.map((a) => [a.area, a.ambiguity])));
  const selected = ranked.filter((r) => r.selected).map((r) => r.question);
  const answers = new Map(P.answers.map((a) => [a.topicKey, a]));
  const register = selected.map((x, i) => {
    const a = answers.get(x.topicKey);
    return { id: `Q-${String(i + 1).padStart(2, "0")}`, ...x, status: (a ? "answered" : "open") as RegisterQuestion["status"], answer: a?.answer ?? "", answeredBy: a?.answeredBy ?? null, channel: a?.channel ?? "" };
  });
  return { before, ranked, register };
}

function generated() {
  const { register } = round1();
  const answers: EvidenceAnswer[] = register.filter((r) => r.answer).map((r) => ({ questionId: r.id, question: r.text, answer: r.answer, answeredBy: r.answeredBy as EvidenceAnswer["answeredBy"], channel: r.channel }));
  const index = buildEvidenceIndex(sources, answers);
  const evidence = new Map<string, EvidenceEntry>(index.map((e) => [e.id, e]));
  const outline = parse("outline", "outline") as OutlineOutput;
  const drafts = new Map<string, SectionDraft>();
  for (const k of [...AI_SECTION_KEYS, ...outline.modules.map((m) => `module:${m.code}`)]) {
    const raw = BLUEWATER_FIXTURES[`section:${k}`];
    if (raw) drafts.set(k, parseStepOutput("section", { text: JSON.stringify(raw), stopReason: "end" }));
  }
  const rows: RegisterRow[] = register.map((r) => ({ id: r.id, specBlockId: null, area: r.area, text: r.text, blocking: r.blocking, status: r.status, answer: r.answer, answeredBy: r.answeredBy?.name ?? "", defaultAssumption: r.defaultAssumption, whyItMatters: r.whyItMatters }));
  const doc = assembleDocument({ outline, drafts, evidence, register: rows, audienceNames: "Bluewater Yacht Services and the company" });
  const parsed = parseBody({ blocks: doc.blocks }).blocks;
  const { blocks: reconciled, needs } = reconcileKeys(parsed, new Map());
  const n = { requirement: 1, user_story: 1, nfr: 1 };
  const allocated = new Map(needs.map((x) => [x.blockId, formatReqKey(x.kind, outline.docCode, n[x.kind]++)]));
  const blocks = parseBody({ blocks: fillTraces(applyKeys(reconciled, allocated), doc.traceLinks) }).blocks;
  return { doc, blocks, evidence, outline };
}

describe("schemas and prompts", () => {
  it("every output format is a flat JSON schema the API accepts", () => {
    for (const k of ["understanding", "questions", "blueprint", "outline", "section", "consistency", "blindReader", "rewrite"] as const) {
      const s = JSON.stringify(outputFormat(k).schema);
      expect(s).not.toMatch(/"(anyOf|oneOf|\$ref|minLength|maxLength|minimum|maximum)"/);
    }
    expect(() => toOutputSchema(parseBody as never)).toThrow();
  });

  it("the base system prompt carries no volatile data and includes the house style contract", () => {
    expect(GEN_BASE_SYSTEM).toContain("House style contract");
    expect(GEN_BASE_SYSTEM).not.toMatch(/\d{4}-\d{2}-\d{2}|BWY|Bluewater/);
  });

  it("parseStepOutput refuses refusals and truncated output before parsing", () => {
    expect(() => parseStepOutput("outline", { text: "{}", stopReason: "refusal" })).toThrow(/declined/);
    expect(() => parseStepOutput("outline", { text: "{", stopReason: "max_tokens" })).toThrow(/output room/);
    expect(() => parseStepOutput("outline", { text: "not json", stopReason: "end" })).toThrow(/malformed/);
  });
});

describe("quarantine and evidence (ENG-05, ENG-09)", () => {
  it("reader quotes verify against the original source text", () => {
    for (const s of sources) expect(verifyDigestFacts(s).every((v) => v.status !== "failed")).toBe(true);
  });

  it("the planted prompt injection is captured as data, not followed", () => {
    const email = sources.find((s) => s.title.startsWith("Email"))!;
    expect(heuristicDigest(email.title, email.text).suspiciousInstructions.length).toBeGreaterThan(0);
    expect(JSON.stringify(understanding)).not.toMatch(/rate card/i);
  });

  it("evidence ids are deterministic and answers are A### entries in question order", () => {
    const a = buildEvidenceIndex([...sources].reverse(), []);
    expect(a.map((e) => e.id)).toEqual(index0.map((e) => e.id));
    expect(index0[0].id).toBe("E001");
    const withAnswers = buildEvidenceIndex(sources, [
      { questionId: "Q-02", question: "b", answer: "second", answeredBy: { kind: "client", name: "Dana" }, channel: "Call" },
      { questionId: "Q-01", question: "a", answer: "first", answeredBy: { kind: "team", name: "Morgan" }, channel: "Note" },
    ]);
    const ans = withAnswers.filter((e) => e.kind === "answer");
    expect(ans.map((e) => [e.id, e.statement, e.clientVoice])).toEqual([
      ["A001", "first", false],
      ["A002", "second", true],
    ]);
  });

  it("every understanding item is traced; too-short quotes fail the check", () => {
    const failed = verified.checks.filter((c) => c.verified < c.total);
    expect(verified.checks.length).toBeGreaterThan(20);
    expect(failed.map((c) => c.itemId)).toContain("D2");
    expect(understanding.modules.map((m) => m.code)).toEqual(["VES", "WO", "TECH", "QBO", "REM"]);
  });
});

describe("quote verification (SPEC-02)", () => {
  const text = BLUEWATER_SOURCE_TEXT["sources/S1-discovery-call.txt"];
  it("exact, elided, fuzzy and failed", () => {
    expect(verifyQuote("I just want to stop typing everything twice", text).status).toBe("exact");
    expect(verifyQuote("We have 14 technicians ... The techs fill in a paper job sheet", text).status).toBe("elided");
    const fuzzy = verifyQuote("They all use their own phones, iPhone and Andriod, so it has to work on both", text);
    expect(fuzzy.status).toBe("fuzzy");
    expect(fuzzy.canonicalQuote).toContain("Android");
    expect(verifyQuote("Every invoice must be approved by the CEO before sending", text).status).toBe("failed");
    expect(verifyQuote("QuickBooks", text).status).toBe("failed"); // too short to verify
  });

  it("client_stated survives only with a client-voice entry and a matching quote", () => {
    const idx = new Map(buildEvidenceIndex(sources, [{ questionId: "Q-01", question: "q", answer: "Yes, captains approve up to $1,000.", answeredBy: { kind: "team", name: "Morgan" }, channel: "Note" }]).map((e) => [e.id, e]));
    const fact = index0.find((e) => e.quote.split(/\s+/).length >= 6)!;
    const ok = resolveProvenance({ kind: "client_stated", evidenceId: fact.id, quote: fact.quote, note: "" }, idx);
    expect(ok.provenance.kind).toBe("client_stated");
    expect(ok.provenance.sourceRef).toMatch(/^src:/);
    const team = [...idx.values()].find((e) => e.kind === "answer")!;
    expect(resolveProvenance({ kind: "client_stated", evidenceId: team.id, quote: team.quote, note: "" }, idx).downgraded).toBe(true);
    expect(resolveProvenance({ kind: "client_stated", evidenceId: "E999", quote: "anything at all here", note: "" }, idx).provenance.kind).toBe("inferred");
  });
});

describe("ambiguity score (ENG-06)", () => {
  it("is computed by the published formula from structured inputs", () => {
    const a = scoreArea("WO", [{ metric: "open_questions", inputs: { blocking: 1, nonBlocking: 0 }, penalty: 3 / 6 }, { metric: "conflicts", inputs: { conflicts: 0 }, penalty: 0 }]);
    expect(a.ambiguity).toBe(Math.round((100 * (METRICS.open_questions.weight * 0.5)) / (METRICS.open_questions.weight + METRICS.conflicts.weight)));
    expect(a.rows.every((r) => r.formula.length > 0)).toBe(true);
  });

  it("matches the kit's golden values and drops when questions are answered", () => {
    const { before, register } = round1();
    expect(before.overall).toBe(9);
    expect(before.worstArea).toBe("WO");
    const after = scoreUnderstanding({ understanding: verified.understanding, register, evidenceOk: evidenceOkMap(verified.checks) });
    expect(after.overall).toBeLessThan(before.overall);
    expect(after.areas.find((x) => x.area === "WO")!.ambiguity).toBe(0);
  });
});

describe("clarifying questions (ENG-07)", () => {
  it("ranks in code: blocking first, at most 7 per round, 3 per area, no repeated topics", () => {
    const { ranked } = round1();
    expect(ranked.map((r) => ({ topicKey: r.question.topicKey, selected: r.selected }))).toEqual(expectedRanking.map((r) => ({ topicKey: r.topicKey, selected: r.selected })));
    const again = rankQuestions(ranked.map((r) => r.question), ranked.filter((r) => r.selected).map((r) => r.question), new Map());
    expect(again.filter((r) => r.selected).every((r) => !ranked.find((x) => x.selected && x.question.topicKey === r.question.topicKey))).toBe(true);
  });
});

describe("blueprint (ENG-10)", () => {
  it("fits one page and carries the fixed disclaimer", () => {
    const bp = parse("blueprint", "blueprint") as BlueprintOutput;
    const budget = blueprintBudget(bp);
    expect(budget.total).toBeGreaterThanOrEqual(250);
    expect(budget.total).toBeLessThanOrEqual(450);
    const blocks = parseBody({ blocks: blueprintBlocks(bp) }).blocks;
    expect(blocks.some((b) => b.type === "callout" && blockText(b) === FIXED_TEXT.blueprintDisclaimer)).toBe(true);
    expect(blocks.some(isRequirementLike)).toBe(false);
  });
});

describe("specification generation (SPEC-01, SPEC-02, SPEC-13)", () => {
  const g = generated();

  it("has every house-outline section with its heading role", () => {
    const h1 = g.blocks.filter((b): b is Extract<Block, { type: "heading" }> => b.type === "heading" && b.level === 1);
    for (const s of HOUSE_OUTLINE) {
      if (s.optional && g.outline.sections.find((x) => x.key === s.key)?.include === false) continue;
      const h = h1.find((x) => x.text === s.title);
      expect(h, s.title).toBeTruthy();
      expect(h!.role).toBe(s.role);
    }
  });

  it("verifies quotes mechanically: exact, elided, fuzzy and two downgrades", () => {
    const n = (s: string) => g.doc.verification.filter((v) => v.status === s).length;
    expect([n("exact"), n("elided"), n("fuzzy"), n("failed")]).toEqual([26, 1, 1, 2]);
    expect(g.doc.verification.filter((v) => v.downgraded).map((v) => v.item)).toEqual(["Yacht managers see their boats' jobs", "Before and after photos"]);
    for (const b of g.blocks) if (isRequirementLike(b) && b.provenance.kind === "client_stated") expect(b.provenance.quote && b.provenance.sourceRef).toBeTruthy();
  });

  it("allocates permanent keys on the server and traces every story", () => {
    const req = g.blocks.filter(isRequirementLike);
    expect(req).toHaveLength(57);
    expect(new Set(req.map((b) => b.reqKey)).size).toBe(57);
    expect(req.every((b) => /^(REQ|US|NFR)-BWY-\d{3}$/.test(b.reqKey!))).toBe(true);
    expect(g.blocks.filter((b) => b.type === "user_story").every((b) => b.type === "user_story" && b.traces.length > 0)).toBe(true);
  });

  it("discards keys a model invents and never reuses an allocated key", () => {
    const forged = g.blocks.map((b) => (b.type === "requirement" ? { ...b, reqKey: "REQ-BWY-001" } : b));
    const registry = new Map(g.blocks.filter(isRequirementLike).slice(0, 3).map((b) => [b.id, { [b.type]: b.reqKey! }]));
    const { blocks, needs } = reconcileKeys(forged, registry);
    const firstThree = new Set(registry.keys());
    expect(blocks.filter((b) => isRequirementLike(b) && !firstThree.has(b.id)).every((b) => isRequirementLike(b) && b.reqKey === null)).toBe(true);
    expect(needs.length).toBe(54);
  });

  it("classifies every module and requirement (Keep / Connect / Automate / Build)", () => {
    const modules = g.blocks.filter((b) => b.type === "heading" && b.role === "module");
    expect(modules).toHaveLength(5);
    expect(modules.every((m) => m.type === "heading" && m.classification)).toBe(true);
  });
});

describe("consistency and blind reader (SPEC-12)", () => {
  const g = generated();
  const anchored = renderWithAnchors(g.blocks);
  it("deterministic lint finds the planted issues with the house lexicon", () => {
    const f = deterministicFindings(g.blocks, new Map(), blockText, HOUSE_LEXICON);
    const kinds = new Set(f.map((x) => x.kind));
    expect(kinds.has("voice")).toBe(true);
    expect(kinds.has("not_singular")).toBe(true);
  });
  it("never flags the house's fixed texts as commercial wording, but still flags real commercial terms", () => {
    const para = (text: string): Block => ({ id: `p-${text.length}`, parentId: null, visibility: "all", type: "paragraph", content: [{ text }] });
    const fixed = Object.values(FIXED_TEXT).map(para);
    expect(deterministicFindings(fixed, new Map(), blockText, HOUSE_LEXICON).filter((x) => x.kind === "commercial_language")).toEqual([]);
    const typed = deterministicFindings([para("A 50% deposit is due on signature and the payment terms are net 15.")], new Map(), blockText, HOUSE_LEXICON);
    expect(typed.some((x) => x.kind === "commercial_language")).toBe(true);
  });
  it("model findings resolve to real blocks and personas merge", () => {
    const cons = consistencyFindings(parse("consistency", "consistency") as never, anchored.anchorToId, new Map());
    expect(cons.length).toBeGreaterThan(0);
    expect(cons.every((f) => f.blockIds.length > 0)).toBe(true);
    const merged = blindReaderFindings("WO", [
      { persona: "developer", output: parse("blindReader", "blind:WO:developer") as never },
      { persona: "estimator", output: parse("blindReader", "blind:WO:estimator") as never },
    ], anchored.anchorToId);
    expect(merged.some((f) => f.personas.length === 2)).toBe(true);
    expect(merged.some((f) => f.severity === "blocking")).toBe(true);
  });
  it("gate 9 fails until every module had a blind-reader pass", () => {
    const codes = new Map([...g.doc.moduleHeadings]);
    const none = evaluateExtendedGates(g.blocks, [], codes, HOUSE_LEXICON, new Map());
    expect(none.gates.find((x) => x.id === "blind_reader")!.passed).toBe(false);
  });
});

describe("section rewrite as a suggestion (SPEC-05)", () => {
  const g = generated();
  const rem = [...g.doc.moduleHeadings].find(([, c]) => c === "REM")![0];
  const engine = engineFingerprints(g.blocks);
  const draft = parseStepOutput("rewrite", { text: JSON.stringify(fx("rewrite")), stopReason: "end" });
  const s = buildRewriteSuggestion(g.blocks, rem, draft, g.evidence);

  it("never silently removes a keyed requirement", () => {
    const res = applySuggestion(g.blocks, s, engine);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const d = diffBlocks(g.blocks, parseBody({ blocks: res.blocks }).blocks);
    expect(d.requirementChanges.every((c) => c.change !== "removed")).toBe(true);
    expect(res.kept).toEqual([]);
  });

  it("is refused as stale after a human edit in that section", () => {
    const { start } = sectionRange(g.blocks, rem);
    const para = g.blocks.slice(start).find((b) => b.type === "paragraph")!;
    const edited = g.blocks.map((b) => (b.id === para.id && b.type === "paragraph" ? { ...b, content: [{ text: "Edited by Luis after the suggestion." }] } : b));
    expect(applySuggestion(edited, s, engine)).toEqual({ ok: false, reason: "stale" });
  });

  it("keeps human-edited blocks unless the reviewer opts in", () => {
    const { start, end } = sectionRange(g.blocks, rem);
    const section = g.blocks.slice(start, end);
    const target = s.proposed.find((p) => section.some((c) => c.id === p.id) && blockFingerprint(p) !== blockFingerprint(section.find((c) => c.id === p.id)!))!;
    expect(target).toBeTruthy();
    // A person edited `target` before the rewrite was requested: the engine fingerprint no longer matches.
    const humanEngine = { ...engine, [target.id]: "deadbeef" };
    expect(humanEditedIds(section, humanEngine).has(target.id)).toBe(true);
    const changes = describeSuggestion(section, s.proposed, humanEditedIds(section, humanEngine));
    expect(changes.find((c) => c.blockId === target.id)!.needsOptIn).toBe(true);
    const kept = applySuggestion(g.blocks, s, humanEngine);
    expect(kept.ok && kept.blocks.find((b) => b.id === target.id)).toEqual(section.find((b) => b.id === target.id));
    const taken = applySuggestion(g.blocks, s, humanEngine, new Set([target.id]));
    expect(taken.ok && blockText(taken.blocks.find((b) => b.id === target.id)!)).toBe(blockText(target));
  });

  it("mergeSection puts back a protected block the proposal dropped, after its predecessor", () => {
    const mk = (id: string, text: string): Block => ({ id, parentId: null, visibility: "all", type: "paragraph", content: [{ text }] });
    const head: Block = { id: "head-0001", parentId: null, visibility: "all", type: "heading", level: 2, text: "M", role: "module", classification: null };
    const current = [head, mk("aaaa-0001", "one"), mk("bbbb-0002", "two by a person"), mk("cccc-0003", "three")];
    const proposed = [head, mk("aaaa-0001", "one, rewritten"), mk("cccc-0003", "three")];
    const merged = mergeSection(current, proposed, new Set(["bbbb-0002"]), new Set());
    expect(merged.map((b) => b.id)).toEqual(["head-0001", "aaaa-0001", "bbbb-0002", "cccc-0003"]);
    expect(mergeSection(current, proposed, new Set(["bbbb-0002"]), new Set(["bbbb-0002"])).map((b) => b.id)).toEqual(["head-0001", "aaaa-0001", "cccc-0003"]);
  });

  it("fingerprints ignore key order (jsonb round trips)", () => {
    const b = g.blocks.find(isRequirementLike)!;
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(b).reverse()))) as Block;
    expect(blockFingerprint(reordered)).toBe(blockFingerprint(b));
    expect(rangeHashes([b])[b.id]).toBeTruthy();
  });
});

describe("cost estimate (AIP-04)", () => {
  const price = { inputPerMTok: 4_000_000, outputPerMTok: 20_000_000, cacheReadPerMTok: 200_000, cacheWrite5mPerMTok: 5_000_000, cacheWrite1hPerMTok: 8_000_000 };
  it("reuses the cached prefix after the first call and blocks runs that cannot fit", () => {
    const call = { label: "s", prefixKey: "x", cachedPrefixTokens: 20_000, inputTokens: 500, expectedOutputTokens: 5_000, maxOutputTokens: 32_000, price };
    const e = estimateRun([call, call]);
    expect(e.rows[1].expectedMicros).toBeLessThan(e.rows[0].expectedMicros);
    expect(e.worstMicros).toBeGreaterThan(e.expectedMicros);
    expect(judgeEstimate(e, { perRunCapMicros: 15_000_000, monthlyBudgetMicros: 250_000_000, monthSpentMicros: 0 }).level).toBe("ok");
    expect(judgeEstimate(e, { perRunCapMicros: 100, monthlyBudgetMicros: 0, monthSpentMicros: 0 }).level).toBe("blocked");
    expect(judgeEstimate(e, { perRunCapMicros: 15_000_000, monthlyBudgetMicros: 1_000, monthSpentMicros: 900 }).level).toBe("blocked");
  });
});

describe("simulated engine for projects without fixtures", () => {
  const facts = [
    "We must keep QuickBooks for invoicing. I don't want to change that.",
    "Owners want a monthly report for their boat, typed up by hand today.",
    "Technicians need to update work orders from their phones on the dock.",
  ];
  const text = facts.join("\n");
  const src: EvidenceSource = { sourceId: "s1", title: "Call", text, facts: facts.map((f, i) => ({ kind: "requirement", statement: f, quote: f, locator: `line ${i + 1}` })) };
  const index = buildEvidenceIndex([src], []);
  const hp: HeuristicProject = { project: { name: "Fleet care", code: "FLT", summary: null }, client: { name: "Coral Key Marine" }, sources: [{ id: "s1", title: "Call", digest: { summary: "A call.", openQuestions: ["Who approves extra work?"] } }], understanding: null, state: null, questions: [] };
  const u = parseStepOutput("understanding", { text: JSON.stringify(heuristicUnderstanding(hp, index)), stopReason: "end" });
  it("produces schema-valid, evidence-grounded outputs for every step", () => {
    expect(verifyUnderstanding(u, new Map(index.map((e) => [e.id, e]))).checks.every((c) => c.verified === c.total)).toBe(true);
    expect(u.modules.some((m) => m.classification === "keep")).toBe(true);
    parseStepOutput("questions", { text: JSON.stringify(heuristicQuestions(u, [])), stopReason: "end" });
    const withU = { ...hp, understanding: { data: u }, state: { confirmedModules: u.modules.map((m) => ({ code: m.code, name: m.name, classification: m.classification, purpose: m.purpose })) } };
    parseStepOutput("blueprint", { text: JSON.stringify(heuristicBlueprint(withU)), stopReason: "end" });
    const outline = parseStepOutput("outline", { text: JSON.stringify(heuristicOutline(withU)), stopReason: "end" });
    for (const k of [...AI_SECTION_KEYS, ...outline.modules.map((m) => `module:${m.code}`)]) parseStepOutput("section", { text: JSON.stringify(heuristicSection(withU, outline, k)), stopReason: "end" });
    const heading: Block = { id: "head-0001", parentId: null, visibility: "all", type: "heading", level: 2, text: "M", role: "module", classification: "build" };
    parseStepOutput("blindReader", { text: JSON.stringify(heuristicBlindReader([heading], heading.id, "M", new Map(), "developer")), stopReason: "end" });
    const rw = parseStepOutput("rewrite", { text: JSON.stringify(heuristicRewrite([heading], "Add an audit rule.", "module:M")), stopReason: "end" });
    expect(rw.openQuestions[0].text).toContain("Add an audit rule.");
  });
});

/**
 * The CLIENT DOCUMENT of a Brief (user decision 2026-11-24: "Brief vs Proposal"). PURE and money-free.
 *
 * A Brief is the detailed requirements brief a client reviews and signs off: scope, modules, user stories with
 * acceptance criteria, quality requirements (NFRs), assumptions, out of scope, timeline, change control and
 * sign-off (the sign-off block itself is printed by the export frame). It is written by code from the pinned
 * baselined specification and the document's versions, with no sales narrative: no recommendation, no "why
 * the portal", no persuasion. Like a proposal it is issued as a spec document of kind "proposal" (the issue,
 * export, share and canary machinery is shared); its block ids start with `brf-` so the export frame can tell
 * it apart (`proposalFactsOf` → `docKind: "brief"`).
 *
 * Rules carried in code:
 *  - requirement-like spec blocks are re-written as tables, headings and lists (an issued client document never
 *    carries requirement blocks: their IDs belong to the specification); every requirement keeps its ID;
 *  - versions print by their names exactly as given; with one version there is no option comparison and no
 *    requirements-by-option appendix;
 *  - no price, rate or amount anywhere; whether commercial terms are added is decided at export time by the
 *    pricing module for priced copies only (and only when the document's setup includes pricing);
 *  - effort in person-days sits in an INTERNAL block that client copies drop;
 *  - block ids are deterministic, so issuing an unchanged brief yields the same content hash.
 */
import { CLASSIFICATION_HINT, CLASSIFICATION_LABEL, PRIORITY_LABEL, isRequirementLike, type Block, type Inline } from "@/modules/specs/model/blocks";
import { DELIVERY_PHASES, groupCoverage, personDays, timelineWeeks } from "./model";
import { deliveryStageText, noPricingSentence, specRef, type ProposalDocInput, type ProposalDocTier } from "./document";

export interface BriefDocInput extends ProposalDocInput {
  /** Client-visible blocks of the pinned specification (visibility "all", no pricing placeholders). */
  specBlocks: readonly Block[];
  /** Whether the document's setup includes pricing. Off: the brief says commercial terms follow separately. */
  includePricing: boolean;
}

/** Fixed section titles of a Brief (doc-outlines.json `docTypes.brief`), exported for tests and the outline check. */
export const BRIEF_DOC_SECTIONS = {
  purpose: "Purpose of this brief",
  background: "Background",
  scope: "Scope",
  glance: "Options at a glance",
  scopeGlance: "Scope at a glance",
  options: "Scope options",
  requirements: "Requirements",
  quality: "Quality requirements",
  assumptions: "Assumptions and dependencies",
  outOfScope: "Out of scope",
  timeline: "Timeline",
  changeControl: "Change control and acceptance",
  nextSteps: "Next steps",
  /** Appendix B (multiple versions only): the export frame prints it after the sign-off and the terms. */
  mapping: "Requirements by option",
} as const;

/** doc-outlines.json `docTypes.brief.sections[].key` of each H1 this builder writes, by block-id prefix. */
export const BRIEF_SECTION_KEYS: Record<string, string> = {
  purpose: "purpose",
  background: "background",
  scope: "scope",
  glance: "versions_at_a_glance",
  options: "version_detail",
  reqs: "requirements",
  quality: "quality_requirements",
  assumptions: "assumptions",
  out: "out_of_scope",
  timeline: "timeline",
  change: "change_control",
  next: "next_steps",
  mapping: "appendix_requirements",
};

/** Fixed brief text when the change-control section has no text of its own (the section is required). */
const DEFAULT_CHANGE_CONTROL =
  "Each requirement is accepted against its acceptance criteria and quality targets in this brief. Changes after sign-off are raised as change requests; each records what changes, why, and its effect on scope and timeline before it is carried out.";

const MAX_TABLE_ROWS = 299;

function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

function inlineText(content: readonly Inline[]): string {
  return content.map((i) => i.text).join("");
}

function sentence(text: string): string {
  const t = text.trim();
  return !t || /[.!?]$/.test(t) ? t : `${t}.`;
}

/** Fixed dependencies every brief states (DOC-STYLE A3b `assumptions`). */
export const BRIEF_DEPENDENCIES = [
  "Access to the systems and data named in the specification is granted before Build starts; a delay moves the timeline.",
  "One decision-maker answers questions within two business days.",
] as const;

const STOP = new Set(["the", "and", "that", "this", "with", "from", "your", "you", "are", "for", "who", "can", "into", "before", "after", "within", "named", "one"]);
function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/\s+/)
      .map((w) => w.replace(/^-+|-+$/g, "").replace(/s$/, ""))
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

/** True when `a` already states `fixed` (most of the fixed sentence's content words appear in it). */
export function sameIdea(a: string, fixed: string): boolean {
  const f = words(fixed);
  const w = words(a);
  if (!f.size) return false;
  let hit = 0;
  for (const x of f) if (w.has(x)) hit++;
  return hit / f.size >= 0.4;
}

export function briefDocumentBlocks(input: BriefDocInput): Block[] {
  const blocks: Block[] = [];
  const counters = new Map<string, number>();
  const id = (section: string) => {
    const n = counters.get(section) ?? 0;
    counters.set(section, n + 1);
    return `brf-${section}-${n}`;
  };
  const base = (section: string) => ({ id: id(section), parentId: null, visibility: "all" as const });
  const h = (section: string, level: 1 | 2 | 3, text: string) => blocks.push({ ...base(section), type: "heading", level, text: text.slice(0, 300), role: "none", classification: null });
  const p = (section: string, content: Inline[] | string) =>
    blocks.push({ ...base(section), type: "paragraph", content: typeof content === "string" ? [{ text: content.slice(0, 20_000) }] : content });
  const prose = (section: string, text: string) => {
    for (const para of paragraphsOf(text)) p(section, para);
  };
  const list = (section: string, items: readonly string[], style: "bullet" | "ordered" = "bullet") => {
    const clean = items.map((i) => i.trim()).filter(Boolean);
    if (clean.length) blocks.push({ ...base(section), type: "list", style, items: clean.slice(0, 300).map((i) => [{ text: i.slice(0, 4000) }]) });
  };
  const table = (section: string, header: string[], rows: string[][], caption = "", visibility: "all" | "internal" = "all") => {
    for (let start = 0; start < Math.max(rows.length, 1); start += MAX_TABLE_ROWS) {
      const chunk = rows.slice(start, start + MAX_TABLE_ROWS);
      blocks.push({
        ...base(section),
        visibility,
        type: "table",
        caption: (start === 0 ? caption : `${caption} (continued)`).slice(0, 300),
        headerRow: true,
        rows: [header, ...chunk].map((r) => r.slice(0, 20).map((c) => c.slice(0, 4000))),
      });
    }
  };

  const tiers = input.tiers;
  const single = tiers.length <= 1;
  const n = input.narrative;
  const scopeSets = tiers.map((t) => new Set(t.scopeBlockIds));
  const union = new Set(tiers.flatMap((t) => t.scopeBlockIds));
  const items = input.groups.flatMap((g) => g.items);
  const inScope = items.filter((i) => union.has(i.blockId));
  const deferred = items.filter((i) => !union.has(i.blockId));
  const byId = new Map(input.specBlocks.map((b) => [b.id, b]));
  const includedIn = (blockId: string) => tiers.filter((_, i) => scopeSets[i].has(blockId)).map((t) => t.name);
  const coverageText = (c: { coverage: string; included: number; total: number }) =>
    c.coverage === "full" ? "Included" : c.coverage === "partial" ? `Partly (${c.included} of ${c.total})` : "Not included";

  // 1. Purpose ---------------------------------------------------------------------------
  h("purpose", 1, BRIEF_DOC_SECTIONS.purpose);
  if (n.summary.trim()) prose("purpose", n.summary);
  else
    p(
      "purpose",
      `This brief sets out what will be built for ${input.clientName} in ${input.projectName}, how each requirement is accepted, and how changes are controlled after sign-off.`,
    );

  // 2. Background ------------------------------------------------------------------------
  if (n.understanding.trim()) {
    h("background", 1, BRIEF_DOC_SECTIONS.background);
    prose("background", n.understanding);
  }

  // 3. Scope: based on + areas with their approach ---------------------------------------
  h("scope", 1, BRIEF_DOC_SECTIONS.scope);
  p(
    "scope",
    `This brief is written from the baselined specification, ${input.specTitle} (${specRef(input)}), so every requirement, acceptance criterion and quality target below comes from one agreed source.`,
  );
  const areas = input.groups.filter((g) => g.items.some((i) => union.has(i.blockId)));
  if (areas.length) {
    table(
      "scope",
      ["Area", "Approach", "Requirements in scope"],
      areas.map((g) => {
        const c = groupCoverage(g, union);
        // The hint already starts with the approach ("Build something new…"), so it is printed alone.
        return [g.title, g.classification ? CLASSIFICATION_HINT[g.classification] : "Not classified", c.coverage === "full" ? `All ${c.total}` : `${c.included} of ${c.total}`];
      }),
      "Areas in scope",
    );
  }
  // One version: its scope summary sits here (several versions get their own section below).
  if (single && tiers[0]) {
    const text = (n.solutions[tiers[0].key] ?? "").trim() || tiers[0].summary.trim();
    if (text) prose("scope", text);
  }

  // 4. Versions at a glance ----------------------------------------------------------------
  h("glance", 1, single ? BRIEF_DOC_SECTIONS.scopeGlance : BRIEF_DOC_SECTIONS.glance);
  table(
    "glance",
    ["Area", ...tiers.map((t) => t.name)],
    [...input.groups.map((g) => [g.title, ...scopeSets.map((s) => coverageText(groupCoverage(g, s)))]), ["Delivery", ...tiers.map((t) => `${timelineWeeks(t.phases)} weeks`)]],
    single ? "Scope by area" : "Scope by area for each option",
  );
  table("glance", ["Effort (internal)", ...tiers.map((t) => t.name)], [["Person-days, including delivery overhead", ...tiers.map((t) => personDays(t.effortTenths))]], "Effort. Internal copies only.", "internal");

  // 5. Scope options (multiple only) ---------------------------------------------------------
  if (!single) {
    h("options", 1, BRIEF_DOC_SECTIONS.options);
    p("options", "Each option is complete on its own and is a view over the same specification. The requirements section below lists, for every requirement, the options that include it.");
    tiers.forEach((t, i) => {
      h("options", 2, t.name);
      if (t.tagline.trim()) p("options", [{ text: t.tagline.trim(), marks: ["italic"] }]);
      const prev = i > 0 ? tiers[i - 1] : null;
      const text = (n.solutions[t.key] ?? "").trim() || t.summary.trim();
      if (text) prose("options", text);
      if (prev && prev.scopeBlockIds.every((x) => scopeSets[i].has(x))) {
        // What this version adds over the previous one, by area with the requirement IDs (never a bare "plus the following").
        const prevSet = scopeSets[i - 1];
        const added = input.groups
          .map((g) => ({ g, ids: g.items.filter((it) => scopeSets[i].has(it.blockId) && !prevSet.has(it.blockId)).map((it) => it.reqKey ?? it.title) }))
          .filter((x) => x.ids.length > 0)
          .map(({ g, ids }) => `${g.title}: ${ids.slice(0, 12).join(", ")}${ids.length > 12 ? ` and ${ids.length - 12} more` : ""}`);
        if (added.length) {
          p("options", [{ text: `Includes everything in ${prev.name}, plus:`, marks: ["bold"] }]);
          list("options", added);
        } else {
          p("options", [{ text: `Includes everything in ${prev.name}.`, marks: ["bold"] }]);
        }
      }
      const notIn = input.groups
        .map((g) => ({ g, c: groupCoverage(g, scopeSets[i]) }))
        .filter((x) => x.c.coverage !== "full")
        .map(({ g, c }) => `${g.title}${c.coverage === "none" ? "" : ` (${c.total - c.included} of ${c.total} not included)`}`);
      if (notIn.length) {
        p("options", `Not included in ${t.name}:`);
        list("options", notIn);
      }
    });
  }

  // 6. Requirements by area: functional requirements and user stories with acceptance criteria -------------
  h("reqs", 1, BRIEF_DOC_SECTIONS.requirements);
  p(
    "reqs",
    "Every requirement keeps its permanent ID from the specification. Priority follows MoSCoW (Must, Should, Could). User stories list the acceptance criteria each delivery is accepted against.",
  );
  const functionalGroups = input.groups
    .map((g) => ({ g, items: g.items.filter((i) => union.has(i.blockId) && i.kind !== "nfr") }))
    .filter((x) => x.items.length > 0);
  if (!functionalGroups.length) p("reqs", "No functional requirements are in scope.");
  for (const { g, items: groupItems } of functionalGroups) {
    h("reqs", 2, g.title);
    if (g.classification) p("reqs", [{ text: "Approach: ", marks: ["bold"] }, { text: `${sentence(CLASSIFICATION_HINT[g.classification])} (${CLASSIFICATION_LABEL[g.classification]})` }]);
    table(
      "reqs",
      ["ID", "Requirement", "Priority", ...(single ? [] : ["Included in"])],
      groupItems.map((it) => {
        const b = byId.get(it.blockId);
        const text =
          b?.type === "requirement" ? `${it.title}: ${sentence(b.statement)}` : b?.type === "user_story" ? `${it.title}: as ${b.asA.trim()}, I want ${b.iWant.trim()}, so that ${b.soThat.trim()}.` : it.title;
        return [it.reqKey ?? "", text, PRIORITY_LABEL[it.priority], ...(single ? [] : [includedIn(it.blockId).join(", ")])];
      }),
      `${g.title}: requirements in scope`,
    );
    for (const it of groupItems) {
      const b = byId.get(it.blockId);
      if (b?.type !== "user_story" || b.acceptanceCriteria.length === 0) continue;
      h("reqs", 3, `${it.reqKey ? `${it.reqKey} ` : ""}${it.title}`);
      p("reqs", `As ${b.asA.trim()}, I want ${b.iWant.trim()}, so that ${b.soThat.trim()}.`);
      list(
        "reqs",
        b.acceptanceCriteria.map((ac) => `Given ${ac.given.trim()}, when ${ac.when.trim()}, then ${ac.then.trim()}`.replace(/\.+$/, "") + "."),
        "ordered",
      );
    }
  }

  // 7. Quality requirements (NFRs) -----------------------------------------------------------------------------
  const nfrs = inScope.filter((i) => i.kind === "nfr");
  h("quality", 1, BRIEF_DOC_SECTIONS.quality);
  if (nfrs.length) {
    table(
      "quality",
      ["ID", "Requirement", "Target", "How it is verified", ...(single ? [] : ["Included in"])],
      nfrs.map((it) => {
        const b = byId.get(it.blockId);
        if (b?.type !== "nfr") return [it.reqKey ?? "", it.title, "", "", ...(single ? [] : [includedIn(it.blockId).join(", ")])];
        const target = [b.metric.trim(), b.threshold.trim()].filter(Boolean).join(": ");
        return [
          it.reqKey ?? "",
          `${it.title}: ${sentence(b.statement)}`,
          `${target}${b.condition.trim() ? ` (${b.condition.trim()})` : ""}`,
          b.method.trim(),
          ...(single ? [] : [includedIn(it.blockId).join(", ")]),
        ];
      }),
      "Quality requirements in scope",
    );
  } else {
    p("quality", "No quality requirements are in scope beyond the acceptance criteria above.");
  }

  // 8. Assumptions and dependencies -------------------------------------------------------------------------
  h("assumptions", 1, BRIEF_DOC_SECTIONS.assumptions);
  const assumptionTexts: string[] = [];
  const seen = new Set<string>();
  const addAssumption = (t: string) => {
    const k = t.trim().toLowerCase();
    if (k && !seen.has(k)) {
      seen.add(k);
      assumptionTexts.push(t.trim());
    }
  };
  for (const b of input.specBlocks) if (b.type === "assumption") addAssumption(b.text);
  for (const a of n.assumptions) addAssumption(a);
  if (assumptionTexts.length) list("assumptions", assumptionTexts);
  else p("assumptions", "No assumptions beyond the dependencies below.");
  // The fixed dependencies, unless an assumption above already says the same thing.
  const dependencies = BRIEF_DEPENDENCIES.filter((d) => !assumptionTexts.some((a) => sameIdea(a, d)));
  if (dependencies.length) {
    p("assumptions", [{ text: "Dependencies", marks: ["bold"] }]);
    list("assumptions", dependencies);
  }

  // 9. Out of scope -----------------------------------------------------------------------------------------
  h("out", 1, BRIEF_DOC_SECTIONS.outOfScope);
  const outItems: string[] = [];
  let inOut = false;
  let outLevel = 1;
  for (const b of input.specBlocks) {
    if (b.type === "heading") {
      if (b.role === "out_of_scope") {
        inOut = true;
        outLevel = b.level;
        continue;
      }
      if (inOut && b.level <= outLevel) inOut = false;
    }
    if (!inOut) continue;
    if (b.type === "list") outItems.push(...b.items.map(inlineText));
    else if (b.type === "paragraph") outItems.push(inlineText(b.content));
  }
  const deferredByArea = input.groups
    .map((g) => ({ g, missing: g.items.filter((i) => !union.has(i.blockId)) }))
    .filter((x) => x.missing.length)
    .map(({ g, missing }) => {
      const keys = missing.map((i) => i.reqKey ?? i.title);
      return `${g.title}: ${keys.slice(0, 12).join(", ")}${keys.length > 12 ? ` and ${keys.length - 12} more` : ""} (in the specification, not in this brief's scope; it can be added later as a change request).`;
    });
  if (outItems.length || deferredByArea.length) list("out", [...outItems, ...deferredByArea]);
  else p("out", "Nothing in the specification is left out. Anything not written in this brief is out of scope until agreed in writing.");
  if (deferred.length === 0 && outItems.length) p("out", "Anything else not written in this brief is out of scope until agreed in writing.");

  // 10. Timeline -------------------------------------------------------------------------------------------
  h("timeline", 1, BRIEF_DOC_SECTIONS.timeline);
  p("timeline", "Delivery runs in six stages. You see something concrete at the end of each one, and nothing moves to the next stage until you have reviewed it.");
  table(
    "timeline",
    ["Stage", "What happens", "What you see"],
    DELIVERY_PHASES.map((ph) => [ph, deliveryStageText(single, "brief")[ph].happens, deliveryStageText(single, "brief")[ph].youSee]),
    "Delivery stages",
  );
  prose("timeline", n.timeline);
  const stageNames: string[] = [];
  for (const t of tiers) for (const ph of t.phases) if (!stageNames.includes(ph.name)) stageNames.push(ph.name);
  if (stageNames.length) {
    table(
      "timeline",
      ["Stage", ...tiers.map((t) => t.name)],
      [
        ...stageNames.map((name) => [name, ...tiers.map((t: ProposalDocTier) => t.phases.filter((ph) => ph.name === name).reduce((s, ph) => s + ph.weeks, 0)).map((w) => (w ? `${w} weeks` : "None"))]),
        ["Total", ...tiers.map((t) => `${timelineWeeks(t.phases)} weeks`)],
      ],
      single ? "Delivery stages in weeks" : "Delivery stages in weeks, by option",
    );
  }
  const deliverables = single ? (tiers[0]?.deliverables ?? []) : [];
  if (deliverables.length) {
    p("timeline", "You receive:");
    list("timeline", deliverables);
  }

  // 11. Change control and acceptance (human-authored, non-commercial) --------------------------------------
  h("change", 1, BRIEF_DOC_SECTIONS.changeControl);
  prose("change", n.terms.trim() || DEFAULT_CHANGE_CONTROL);

  // 12. Next steps ------------------------------------------------------------------------------------------
  h("next", 1, BRIEF_DOC_SECTIONS.nextSteps);
  list(
    "next",
    [
      "Review this brief with the people who will use the system, and tell us anything that is missing or wrong.",
      single ? "Sign the sign-off at the end of this brief." : "Tick the option you want and sign the sign-off at the end of this brief.",
      "We hold the kickoff and confirm the first access we need from your team.",
    ],
    "ordered",
  );
  if (!input.includePricing) p("next", noPricingSentence("brief"));

  // Appendix B: requirements by option (multiple only). The export frame moves it after the sign-off and terms.
  if (!single && items.length) {
    h("mapping", 1, BRIEF_DOC_SECTIONS.mapping);
    table(
      "mapping",
      ["Requirement", "Title", ...tiers.map((t) => t.name)],
      inScope.map((it) => [it.reqKey ?? "", it.title, ...scopeSets.map((s) => (s.has(it.blockId) ? "Included" : ""))]),
      "Every requirement in scope and the options that include it",
    );
  }

  // Never a requirement block (their IDs belong to the specification) and never a pricing placeholder.
  return blocks.filter((b) => !isRequirementLike(b) && b.type !== "pricing_ref");
}

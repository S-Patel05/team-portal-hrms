/**
 * The CLIENT DOCUMENT of a proposal (PROP-01/02 → DOC-02/04). PURE and money-free.
 *
 * A proposal is issued to clients as a SPECS document of kind "proposal": these blocks are
 * written by code from the proposal's records (the engine-drafted, human-edited narrative and
 * the derived scope, timeline and mapping tables) following DOC-STYLE A3. Nothing here can
 * reach the pricing store, so no block can carry an amount; commercial terms are added only by
 * the pricing module, as their own section, to `manager` and `client_priced` copies.
 *
 * Client-facing rules carried in code:
 *  - versions print by their client-facing names exactly as the manager set them (no word is forced or
 *    refused, user decision 2026-11-24); the internal keys are never written (ids use the position);
 *  - one version (single) or 2–3 (multiple): a single-version proposal has a "Scope at a glance" table, no
 *    option comparison, no recommendation and no requirements-by-option appendix;
 *  - there is no price row anywhere and no money on the cover;
 *  - "valid until" is stated once, under Next steps;
 *  - effort in person-days is a review aid: it sits in an INTERNAL block that client copies drop;
 *  - block ids are deterministic, so issuing an unchanged proposal yields the same content hash.
 */
import { formatCalendarDate } from "@/modules/exports/dates";
import { CLASSIFICATION_HINT, CLASSIFICATION_LABEL, type Block, type Inline } from "@/modules/specs/model/blocks";
import { DELIVERY_PHASES, groupCoverage, personDays, timelineWeeks, type DocKind, type Narrative, type ScopeGroup } from "./model";

export interface ProposalDocTier {
  id: string;
  /** Internal key (basic / pro / max): looks up the narrative solution, never printed. */
  key: string;
  name: string;
  /** Optional one-line subtitle, printed in italics under the version heading. */
  tagline: string;
  summary: string;
  phases: readonly { name: string; weeks: number }[];
  deliverables: readonly string[];
  scopeBlockIds: readonly string[];
  /** Total effort in tenths of a person-day (internal copies only). */
  effortTenths: number;
}

/** A risk from the pinned specification's client-visible register (the proposal repeats the top three). */
export interface ProposalDocRisk {
  text: string;
  mitigation: string;
  likelihood: "low" | "medium" | "high";
  impact: "low" | "medium" | "high";
}

export interface ProposalDocInput {
  clientName: string;
  projectName: string;
  specTitle: string;
  baselineLabel: string;
  /** The specification the options are views over ("DOC-SRS-TABL"), printed as "Based on" (DOC-STYLE D4). */
  specDocumentNumber?: string;
  /** Content hash of the pinned specification version (the control table's "Spec content hash"). */
  specContentHash?: string;
  /** Client-visible risks of the pinned specification; the document lists the top three. */
  risks?: readonly ProposalDocRisk[];
  /** ISO date (yyyy-mm-dd) or null. */
  validUntil: string | null;
  recommendedTierId: string | null;
  tiers: readonly ProposalDocTier[];
  groups: readonly ScopeGroup[];
  narrative: Narrative;
  /**
   * Whether the document's setup includes pricing (default true). Off: Next steps says commercial terms are agreed
   * separately, and that sentence (block id `{prefix}-next-*`) is what `proposalFactsOf` reads back as
   * `pricingIncluded: false`, the setting recorded AT ISSUE that priced client copies are checked against.
   */
  includePricing?: boolean;
  /**
   * The company's own proposal text from the active brand kit (one item per line). Empty or absent =
   * the neutral house defaults `WHY_US` and `DELIVERY_COMMITMENTS`.
   */
  house?: { whyUs?: string; deliveryCommitments?: string };
}

/** Non-empty lines of an admin-edited list, without bullet marks. */
function houseLines(text: string | undefined): string[] {
  return (text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

/** The "Why us" and "How we deliver" text: the brand kit's own words, else the neutral defaults. */
export function houseText(house: ProposalDocInput["house"]): { whyUs: { lead: string; points: readonly string[]; portfolio: string }; commitments: readonly string[] } {
  const why = houseLines(house?.whyUs);
  const commitments = houseLines(house?.deliveryCommitments);
  return {
    whyUs: why.length ? { lead: why[0], points: why.slice(1), portfolio: "" } : WHY_US,
    commitments: commitments.length ? commitments : DELIVERY_COMMITMENTS,
  };
}

/** Fixed section titles (DOC-STYLE A3, doc-outlines.json docTypes.proposal), exported for tests and the proposal page. */
export const PROPOSAL_DOC_SECTIONS = {
  summary: "Summary",
  situation: "Your situation and goals",
  approach: "How we would solve it",
  glance: "Options at a glance",
  /** The glance section of a single-version proposal. */
  scopeGlance: "Scope at a glance",
  delivery: "How we deliver",
  acceptance: "Acceptance and change control",
  risks: "Risks, assumptions and dependencies",
  later: "What comes later",
  why: "Why us",
  nextSteps: "Next steps",
  /** Appendix B: the export frame prints it after the acceptance block and the terms (Appendix A). */
  mapping: "Requirements by option",
} as const;

/**
 * Body section key (doc-outlines.json `docTypes.proposal.sections[].key`) of each H1 this builder writes, by its
 * deterministic block-id prefix. Option sections are `option_detail`. Tests check the emitted keys against the
 * outline's required sections.
 */
export const PROPOSAL_SECTION_KEYS: Record<string, string> = {
  summary: "summary",
  situation: "situation",
  approach: "approach",
  glance: "options_at_a_glance",
  delivery: "delivery",
  acceptance: "acceptance_change",
  risks: "risks_assumptions",
  later: "upgrade_path",
  why: "why_us",
  next: "next_steps",
  mapping: "appendix_requirements",
};

/** The sentence an unpriced client document carries under Next steps (and that `proposalFactsOf` reads back). */
export function noPricingSentence(docKind: DocKind): string {
  return `This ${docKind === "brief" ? "brief" : "proposal"} carries no prices. Commercial terms are agreed separately.`;
}
const NO_PRICING = /^This (?:brief|proposal) carries no prices\./;

/**
 * What the client sees at each delivery stage (fixed house text, DOC-STYLE A3 `delivery`), for documents with
 * several versions. One version has no "option you chose": use `deliveryStageText(true)`.
 */
export const DELIVERY_STAGE_TEXT: Record<(typeof DELIVERY_PHASES)[number], { happens: string; youSee: string }> = {
  Understand: { happens: "We confirm the priority problem with the people who live with it.", youSee: "A short written summary of what we heard, for you to correct." },
  Scope: { happens: "We agree the scope of the option you chose, against the baselined specification.", youSee: "The agreed scope and acceptance criteria, in writing." },
  Build: { happens: "We build in short cycles and show working software as it lands.", youSee: "A demo at each review point." },
  Test: { happens: "We test every requirement against its acceptance criteria.", youSee: "Test results by requirement ID, and a staging system to try." },
  Introduce: { happens: "We move your team onto the new system and train the people who use it.", youSee: "The live system, training and handover notes." },
  Support: { happens: "We fix defects against the acceptance criteria for the support period of your option.", youSee: "A named contact and a response time." },
};

/** The delivery-stage text for one version (single) or several. */
export function deliveryStageText(single: boolean, docKind: DocKind = "proposal"): Record<(typeof DELIVERY_PHASES)[number], { happens: string; youSee: string }> {
  if (!single) return DELIVERY_STAGE_TEXT;
  const doc = docKind === "brief" ? "brief" : "proposal";
  return {
    ...DELIVERY_STAGE_TEXT,
    Scope: { happens: "We agree the scope in writing against the baselined specification.", youSee: "The agreed scope and acceptance criteria, in writing." },
    Support: { happens: `We fix defects against the acceptance criteria for the support period in this ${doc}.`, youSee: "A named contact and a response time." },
  };
}

/** Default "How we deliver" list (Brand kit › Proposal text overrides it): review points, cadence, who does the work, client responsibilities. */
export const DELIVERY_COMMITMENTS = [
  "Review points: you review the written scope before Build starts, a demo at the end of each build cycle, and the test results before anything goes live.",
  "Cadence: a short written update every week and a call at each review point.",
  "Who does the work: a named lead guides the engagement; our delivery team builds, tests and supports what is agreed.",
  "What we need from you: access to the systems and data named in the specification, one decision-maker, and feedback within two business days at each review point.",
] as const;

/**
 * Default "Why us" text (DOC-STYLE B6): neutral house text with no metrics, names or client claims. Each company
 * replaces it with its own fact-checked profile in the brand kit (Proposal: why choose us).
 */
export const WHY_US = {
  lead: "We build custom software, automation and AI for established businesses. We start from what you already have: keep what works, connect the tools that should talk to each other, automate the manual steps, and build only what nothing existing can do. A new build is not the default answer.",
  points: [
    "Operator first. A named lead who understands how your business runs guides every engagement.",
    "Our delivery team builds, tests and supports what is agreed in writing.",
    "Scope, timeline and acceptance criteria are agreed in writing before paid work starts. We do not promise financial outcomes.",
    "We would rather lose a project than build something you did not need.",
  ],
  portfolio: "",
} as const;

/** Used when the proposal carries no acceptance text of its own (the section is required, DOC-STYLE A3). */
const DEFAULT_ACCEPTANCE =
  "Each deliverable is accepted against the acceptance criteria in the specification. Changes after acceptance are raised as change requests, and each records what changes, why, and its effect on scope and timeline before it is carried out.";

const MAX_TABLE_ROWS = 299;

/** "2026-12-24" → "24 December 2026": a calendar date, formatted from its digits (no time zone can shift it). */
export function formatValidUntil(iso: string | null): string | null {
  return formatCalendarDate(iso, "long");
}

/** Prose → paragraphs (blank lines split paragraphs; single line breaks become spaces). */
function paragraphsOf(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

function isSubset(a: readonly string[], b: ReadonlySet<string>): boolean {
  return a.every((x) => b.has(x));
}

export function proposalDocumentBlocks(input: ProposalDocInput): Block[] {
  const blocks: Block[] = [];
  const counters = new Map<string, number>();
  const id = (section: string) => {
    const n = counters.get(section) ?? 0;
    counters.set(section, n + 1);
    return `prp-${section}-${n}`;
  };
  const base = (section: string) => ({ id: id(section), parentId: null, visibility: "all" as const });
  const h = (section: string, level: 1 | 2 | 3, text: string, role: "none" | "assumptions" | "scope" | "out_of_scope" = "none") =>
    blocks.push({ ...base(section), type: "heading", level, text: text.slice(0, 300), role, classification: null });
  const p = (section: string, content: Inline[] | string) =>
    blocks.push({ ...base(section), type: "paragraph", content: typeof content === "string" ? [{ text: content }] : content });
  const prose = (section: string, text: string) => {
    for (const para of paragraphsOf(text)) p(section, para);
  };
  const list = (section: string, items: readonly string[], style: "bullet" | "ordered" = "bullet") => {
    const clean = items.map((i) => i.trim()).filter(Boolean);
    if (clean.length) blocks.push({ ...base(section), type: "list", style, items: clean.slice(0, 300).map((i) => [{ text: i }]) });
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
  const callout = (section: string, label: string, text: string, tone: "note" | "info" | "decision" = "decision") =>
    blocks.push({ ...base(section), type: "callout", tone, content: [{ text: label, marks: ["bold"] }, { text: ` ${text}` }] });

  const tiers = input.tiers;
  const n = input.narrative;
  const single = tiers.length <= 1;
  // One version has nothing to choose between: no recommendation is printed.
  const recommended = single ? null : (tiers.find((t) => t.id === input.recommendedTierId) ?? null);
  const optionLabel = (t: ProposalDocTier) => (t.id === recommended?.id ? `${t.name} (recommended)` : t.name);
  const scopeSets = tiers.map((t) => new Set(t.scopeBlockIds));
  const items = input.groups.flatMap((g) => g.items);
  const validUntil = formatValidUntil(input.validUntil);
  const stages = deliveryStageText(single);

  // 1. Summary ---------------------------------------------------------------------------
  h("summary", 1, PROPOSAL_DOC_SECTIONS.summary);
  prose("summary", n.summary);
  if (recommended) {
    callout("summary", "Our recommendation.", `We recommend ${recommended.name}${recommended.tagline ? `: ${recommended.tagline.charAt(0).toLowerCase()}${recommended.tagline.slice(1)}` : ""}.`);
  }

  // 2. Situation -------------------------------------------------------------------------
  if (n.understanding.trim()) {
    h("situation", 1, PROPOSAL_DOC_SECTIONS.situation);
    prose("situation", n.understanding);
  }

  // 3. Approach: classification summary (Keep / Connect / Automate / Build) ---------------
  h("approach", 1, PROPOSAL_DOC_SECTIONS.approach);
  p("approach", basedOnSentence(input));
  const classified = input.groups.filter((g) => g.classification);
  if (classified.length) {
    table(
      "approach",
      ["Area", "Approach", "What it means"],
      classified.map((g) => [g.title, CLASSIFICATION_LABEL[g.classification!], CLASSIFICATION_HINT[g.classification!]]),
      "Keep, Connect, Automate or Build, by area",
    );
    const kept = classified.filter((g) => g.classification === "keep").map((g) => g.title);
    if (kept.length) p("approach", `Deliberately not built: ${joinNames(kept)} ${kept.length === 1 ? "stays" : "stay"} as ${kept.length === 1 ? "it is" : "they are"}, because what you use today already does the job.`);
  }

  // 4. Options (or scope) at a glance (no price row, ever) --------------------------------
  h("glance", 1, single ? PROPOSAL_DOC_SECTIONS.scopeGlance : PROPOSAL_DOC_SECTIONS.glance);
  const coverageText = (c: { coverage: string; included: number; total: number }) =>
    c.coverage === "full" ? "Included" : c.coverage === "partial" ? `Partly (${c.included} of ${c.total})` : "Not included";
  table(
    "glance",
    ["Area", ...tiers.map(optionLabel)],
    [
      ...input.groups.map((g) => [g.title, ...scopeSets.map((s) => coverageText(groupCoverage(g, s)))]),
      ["Delivery", ...tiers.map((t) => `${timelineWeeks(t.phases)} weeks`)],
    ],
    single ? "Scope by area" : "Scope by area for each option",
  );
  table("glance", ["Effort (internal)", ...tiers.map((t) => t.name)], [["Person-days, including delivery overhead", ...tiers.map((t) => personDays(t.effortTenths))]], single ? "Effort. Internal copies only." : "Effort by option. Internal copies only.", "internal");
  if (single) {
    // nothing to choose between
  } else if (recommended) {
    const reason = recommended.tagline.trim() || recommended.summary.trim();
    callout("glance", "Recommended.", `${recommended.name}${reason ? `: ${reason.charAt(0).toLowerCase()}${reason.slice(1).replace(/\.$/, "")}` : ""}. Each option is complete on its own, and a smaller one can grow into a larger one later without rework.`);
  } else {
    callout("glance", "How to choose.", "Each option is complete on its own. Pick the one that solves the problem you need solved first; a smaller option can grow into a larger one later without rework.");
  }

  // 5..n. One section per option ---------------------------------------------------------
  tiers.forEach((t, i) => {
    const section = `opt${i + 1}`;
    const scope = scopeSets[i];
    h(section, 1, t.name);
    if (t.id === recommended?.id) callout(section, "Recommended.", "This is the option we recommend.");
    const prev = i > 0 ? tiers[i - 1] : null;
    if (prev && isSubset(prev.scopeBlockIds, scope)) p(section, [{ text: `Includes everything in ${prev.name}, plus the following.`, marks: ["bold"] }]);
    if (t.tagline.trim()) p(section, [{ text: t.tagline.trim(), marks: ["italic"] }]);
    const solution = n.solutions[t.key] ?? "";
    if (solution.trim()) prose(section, solution);
    else if (t.summary.trim()) prose(section, t.summary);

    const included = input.groups.map((g) => ({ g, c: groupCoverage(g, scope) })).filter((x) => x.c.included > 0);
    const excluded = input.groups.map((g) => ({ g, c: groupCoverage(g, scope) })).filter((x) => x.c.coverage !== "full");
    h(section, 2, "What is included");
    if (included.length) {
      table(
        section,
        ["Area", "Requirements"],
        included.map(({ g, c }) => [
          g.title,
          `${c.coverage === "full" ? "All" : `${c.included} of ${c.total}`}: ${g.items
            .filter((it) => scope.has(it.blockId))
            .map((it) => it.reqKey ?? it.title)
            .join(", ")}`,
        ]),
      );
    } else {
      p(section, "No requirements are selected for this option yet.");
    }
    h(section, 2, `Not included in ${t.name}`);
    if (excluded.length) {
      list(
        section,
        excluded.map(({ g, c }) => {
          const missing = g.items.filter((it) => !scope.has(it.blockId));
          const keys = missing.map((it) => it.reqKey ?? it.title);
          return `${g.title}${c.coverage === "none" ? "" : ` (${missing.length} of ${c.total})`}: ${keys.slice(0, 12).join(", ")}${keys.length > 12 ? ` and ${keys.length - 12} more` : ""}`;
        }),
      );
    } else {
      p(section, single ? "Nothing in the specification is left out." : "Nothing in the specification is left out of this option.");
    }
    h(section, 2, "Timeline and milestones");
    if (t.phases.length) table(section, ["Stage", "Weeks"], [...t.phases.map((ph) => [ph.name, String(ph.weeks)]), ["Total", String(timelineWeeks(t.phases))]]);
    if (t.deliverables.length) {
      p(section, "You receive:");
      list(section, t.deliverables);
    }
  });

  // How we deliver (fixed stages + engine timeline prose + weeks per option) ----------------
  h("delivery", 1, PROPOSAL_DOC_SECTIONS.delivery);
  p("delivery", "We work in six stages. You see something concrete at the end of each one, and nothing moves to the next stage until you have reviewed it.");
  table(
    "delivery",
    ["Stage", "What happens", "What you see"],
    DELIVERY_PHASES.map((ph) => [ph, stages[ph].happens, stages[ph].youSee]),
    "Delivery stages",
  );
  prose("delivery", n.timeline);
  const stageNames: string[] = [];
  for (const t of tiers) for (const ph of t.phases) if (!stageNames.includes(ph.name)) stageNames.push(ph.name);
  if (stageNames.length) {
    table(
      "delivery",
      ["Stage", ...tiers.map((t) => t.name)],
      [
        ...stageNames.map((name) => [name, ...tiers.map((t) => t.phases.filter((ph) => ph.name === name).reduce((s, ph) => s + ph.weeks, 0)).map((w) => (w ? `${w} weeks` : "None"))]),
        ["Total", ...tiers.map((t) => `${timelineWeeks(t.phases)} weeks`)],
      ],
      single ? "Delivery stages in weeks" : "Delivery stages in weeks, by option",
    );
  }
  const house = houseText(input.house);
  list("delivery", house.commitments);

  // Acceptance and change control (human-authored, non-commercial) ------------------------
  h("acceptance", 1, PROPOSAL_DOC_SECTIONS.acceptance);
  prose("acceptance", n.terms.trim() || DEFAULT_ACCEPTANCE);

  // Risks, assumptions and dependencies (one table) ------------------------------------------
  h("risks", 1, PROPOSAL_DOC_SECTIONS.risks);
  const level = { low: 1, medium: 2, high: 3 } as const;
  const topRisks = [...(input.risks ?? [])]
    .map((r, i) => ({ r, i, score: level[r.likelihood] * level[r.impact] }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.r);
  const assumptions = n.assumptions.map((a) => a.trim()).filter(Boolean);
  table(
    "risks",
    ["Type", "Item", "How we handle it"],
    [
      ...topRisks.map((r) => ["Risk", r.text.trim(), r.mitigation.trim() || "Tracked in the specification's risk register and reviewed at each review point."]),
      ...assumptions.map((a) => ["Assumption", a, "We confirm it with you during Understand, before Build starts."]),
      ["Dependency", "Access to the systems and data named in the specification.", "You grant access before Build starts; a delay moves the timeline."],
      ["Dependency", "One decision-maker who answers questions within two business days.", "Open questions are listed at each review point; a longer wait moves the timeline."],
    ],
    single ? "Risks, assumptions and dependencies" : "Risks, assumptions and dependencies that apply to every option",
  );
  p("risks", `The full risk register and open questions are in the specification, ${input.specTitle}.`);

  // What comes later (deferred scope; no prices) ---------------------------------------------
  h("later", 1, PROPOSAL_DOC_SECTIONS.later);
  const largest = tiers.reduce<ProposalDocTier | null>((best, t) => (!best || t.scopeBlockIds.length > best.scopeBlockIds.length ? t : best), null);
  const largestScope = new Set(largest?.scopeBlockIds ?? []);
  const deferred = input.groups
    .map((g) => ({ g, missing: g.items.filter((it) => !largestScope.has(it.blockId)) }))
    .filter((x) => x.missing.length > 0)
    .map(({ g, missing }) => {
      const keys = missing.map((it) => it.reqKey ?? it.title);
      return `${g.title}: ${keys.slice(0, 12).join(", ")}${keys.length > 12 ? ` and ${keys.length - 12} more` : ""}. Not in any option yet; it can be added later as a change request.`;
    });
  const growth = tiers.slice(1).flatMap((t, i) => {
    const prev = tiers[i];
    if (!isSubset(prev.scopeBlockIds, scopeSets[i + 1])) return [];
    const added = t.scopeBlockIds.filter((id) => !scopeSets[i].has(id)).length;
    return [`${prev.name} grows into ${t.name} without rework: what is delivered stays, and ${t.name} adds ${added} requirement${added === 1 ? "" : "s"} on top.`];
  });
  list("later", [...growth, ...deferred, "Anything else you need later starts as a change request against the specification, with its effect on scope and timeline agreed before work starts."]);

  // Why us (fixed, fact-checked) --------------------------------------------------------
  h("why", 1, PROPOSAL_DOC_SECTIONS.why);
  p("why", house.whyUs.lead);
  if (house.whyUs.points.length) list("why", house.whyUs.points);
  if (house.whyUs.portfolio) p("why", house.whyUs.portfolio);

  // Next steps (validity stated once) ------------------------------------------------------
  h("next", 1, PROPOSAL_DOC_SECTIONS.nextSteps);
  list(
    "next",
    single
      ? ["Review the scope, timeline and assumptions above.", "Sign the acceptance at the end of this proposal.", "We hold the kickoff and confirm the first access we need from your team."]
      : [
          `Choose the option that fits${recommended ? `; we recommend ${recommended.name}` : ""}.`,
          "Tick that option and sign the acceptance at the end of this proposal.",
          "We hold the kickoff and confirm the first access we need from your team.",
        ],
    "ordered",
  );
  if (validUntil) p("next", `This proposal is valid until ${validUntil}.`);
  if (input.includePricing === false) p("next", noPricingSentence("proposal"));

  // Appendix B: requirements by option (derived.tier_mapping). Written last; the export frame moves it after the
  // acceptance block and the terms (Appendix A) and prints it unnumbered (`splitBackMatter`).
  if (items.length && !single) {
    h("mapping", 1, PROPOSAL_DOC_SECTIONS.mapping);
    table(
      "mapping",
      ["Requirement", "Title", ...tiers.map((t) => t.name)],
      items.map((it) => [it.reqKey ?? "", it.title, ...scopeSets.map((s) => (s.has(it.blockId) ? "Included" : ""))]),
      "Every requirement in the baselined specification and the options that include it",
    );
  }

  return blocks;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "9f2c1a7e44d0b8c3…e51b": the form hashes print in (first 16 + last 4). */
function shortSpecHash(hash: string): string {
  return hash.length > 24 ? `${hash.slice(0, 16)}…${hash.slice(-4)}` : hash;
}

/**
 * The approach section's first sentence, which also carries the "Based on" facts the export frame prints on the
 * cover and in document control (`proposalFactsOf`): they are part of the issued, hashed content, so an old
 * version always prints the specification it was actually based on.
 */
function basedOnSentence(input: ProposalDocInput): string {
  const ref = specRef(input);
  return input.tiers.length <= 1
    ? `The scope below is a view over the baselined specification, ${input.specTitle} (${ref}), so its scope, timeline and acceptance criteria come from one agreed source.`
    : `Every option below is a view over the same baselined specification, ${input.specTitle} (${ref}), so the scope, timeline and acceptance criteria of each option come from one agreed source.`;
}

/** "DOC-SRS-TABL v3 · Baseline 2, content hash 9f2c…e51b": the reference the "Based on" facts are read from. */
export function specRef(input: Pick<ProposalDocInput, "specDocumentNumber" | "baselineLabel" | "specContentHash">): string {
  const ref = [input.specDocumentNumber, input.baselineLabel].filter(Boolean).join(" ");
  const hash = input.specContentHash ? `, content hash ${shortSpecHash(input.specContentHash)}` : "";
  return `${ref}${hash}`;
}

// ------------------------------------------------------------------ facts for the export frame

/** Proposal facts the export frame prints (cover facts strip, document control, footer, option selection). */
export interface ProposalFacts {
  /**
   * Brief or Proposal, read from the block ids (`brf-*` vs `prp-*`). Absent in share snapshots frozen before it
   * existed: read as a proposal.
   */
  docKind?: DocKind;
  /** Options in document order, by client-facing name. */
  options: { name: string; recommended: boolean }[];
  /** The specification the options are views over. Null when the version predates the record. */
  basedOn: { documentNumber: string | null; versionLabel: string; contentHash: string | null; title: string } | null;
  /** "24 December 2026", as printed under Next steps; null when none is stated. */
  validUntil: string | null;
  /**
   * False when the issued document says it carries no prices (its setup left pricing out AT ISSUE); true otherwise.
   * Priced client copies of a document issued without pricing are refused whatever the live setup says.
   */
  pricingIncluded: boolean;
}

const BASED_ON =
  /^(?:Every option below is a view over the same baselined specification|The scope below is a view over the baselined specification|This brief is written from the baselined specification), (.+) \(([^()]*)\), so /;
const VALID_UNTIL = /^This (?:proposal|brief) is valid until (.+)\.$/;
const DOC_NUMBER = /^([A-Z]{2,6}-[A-Z]+-[A-Z0-9]+)\s+(.*)$/;

function plain(b: Block): string {
  return b.type === "paragraph" ? b.content.map((i) => i.text).join("") : "";
}

/**
 * Read the frame facts back from a proposal document's own blocks (written by `proposalDocumentBlocks`, ids
 * `prp-*`). Pure; tolerant of versions issued before a fact was recorded (that fact is then null/empty).
 */
export function proposalFactsOf(blocks: readonly Block[]): ProposalFacts {
  const docKind: DocKind = blocks.some((b) => b.id.startsWith("brf-")) ? "brief" : "proposal";
  const pre = docKind === "brief" ? "brf" : "prp";
  const glance = blocks.find((b) => b.id === `${pre}-glance-1` || (b.type === "table" && b.id.startsWith(`${pre}-glance-`) && b.visibility === "all"));
  const options =
    glance && glance.type === "table"
      ? (glance.rows[0] ?? []).slice(1).map((cell) => {
          const recommended = / \(recommended\)$/.test(cell);
          return { name: cell.replace(/ \(recommended\)$/, ""), recommended };
        })
      : [];
  let basedOn: ProposalFacts["basedOn"] = null;
  const approach = blocks.find((b) => b.type === "paragraph" && (b.id.startsWith("prp-approach-") || b.id.startsWith("brf-scope-")) && BASED_ON.test(plain(b)));
  if (approach) {
    const m = BASED_ON.exec(plain(approach))!;
    const [refPart, hashPart] = m[2].split(", content hash ");
    const dn = DOC_NUMBER.exec(refPart.trim());
    basedOn = { title: m[1], documentNumber: dn ? dn[1] : null, versionLabel: (dn ? dn[2] : refPart).trim(), contentHash: hashPart?.trim() || null };
  }
  const valid = blocks.find((b) => b.type === "paragraph" && b.id.startsWith(`${pre}-next-`) && VALID_UNTIL.test(plain(b)));
  const unpriced = blocks.some((b) => b.type === "paragraph" && b.id.startsWith(`${pre}-next-`) && NO_PRICING.test(plain(b)));
  return { docKind, options, basedOn, validUntil: valid ? VALID_UNTIL.exec(plain(valid))![1] : null, pricingIncluded: !unpriced };
}

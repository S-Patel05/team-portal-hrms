/**
 * AI context for the engine-drafted narrative of a client document (PROP-02) and for version-name suggestions.
 * Built ONLY from a redacted internal audience view (`AudienceView<"internal", ...>`): the pinned spec with
 * pricing placeholders removed, version scope/timeline/deliverables, never any price, rate or pricing ref.
 * The pricing canary captures the exact prompt and asserts no sentinel price reaches it.
 *
 * Prompts adapt to the document setup (user decision 2026-11-24): a Brief is requirements for sign-off with no
 * sales narrative; a Proposal is commercial. Single version = one scope, no alternatives; multiple versions =
 * 2 or 3 scope options. Version names are the manager's, used exactly as given: no word is forbidden or forced.
 */
import type { AudienceView } from "@/platform/audience";
import { DEMO_OPTION_NAME_MAX_CHARS, OPTION_NAME_MAX_CHARS, personDays, type DocKind, type Narrative, type SuggestedVersionName, type VersionsMode } from "./model";

export const PROPOSAL_PROMPT_VERSION = "client-document-draft-v4";
export const NAMES_PROMPT_VERSION = "version-names-v1";

export interface DraftTierInput {
  /** Internal tier key (basic / pro / max). Never shown to the model. */
  key: string;
  /** Neutral key the model sees and answers with ("option-1" …), mapped back by `solutionsByTierKey`. */
  promptKey: string;
  /** Client-facing version name exactly as the manager set it. */
  name: string;
  /** Optional one-line subtitle. */
  tagline: string;
  summary: string;
  weeks: number;
  phases: { name: string; weeks: number }[];
  deliverables: string[];
  effortTenths: number;
  /** "REQ-TABL-001 Title [Must, Build]" lines grouped by area. */
  scopeText: string;
}

export interface ProposalDraftInput {
  proposalTitle: string;
  reference: string;
  projectName: string;
  projectCode: string;
  projectType: string;
  clientName: string;
  clientIndustry: string | null;
  specTitle: string;
  baselineLabel: string;
  /** Plain-text projection of the pinned baseline (internal audience: no pricing refs). */
  specText: string;
  comparisonText: string;
  /** Brief or Proposal (absent = proposal, the original document type). */
  docKind?: DocKind;
  /** One scope or several (absent = derived from the number of versions). */
  versionsMode?: VersionsMode;
  tiers: DraftTierInput[];
}

export type ProposalDraftView = AudienceView<"internal", ProposalDraftInput>;

const MAX_SPEC_CHARS = 60_000;

function kindOf(view: Pick<ProposalDraftInput, "docKind">): DocKind {
  return view.docKind === "brief" ? "brief" : "proposal";
}

function modeOf(view: Pick<ProposalDraftInput, "versionsMode" | "tiers">): VersionsMode {
  return view.versionsMode ?? (view.tiers.length > 1 ? "multiple" : "single");
}

const HARD_RULES = `Hard rules:
- Never state, estimate or imply any price, fee, rate, cost, discount or budget figure, in any currency. Pricing is set separately by a manager and is added to the document outside your text.
- Never write legal terms, warranties or payment terms. Terms are human-authored.
- Do not mention internal effort in person-days; describe scope and timeline instead.
- Output only the JSON object requested.`;

const NAMES_RULE = `- Refer to each version only by its name exactly as given in <versions>, including its capitalisation. Never rename a version, shorten it or invent another name for it. Names are the manager's choice; no word is required or forbidden.`;

export const PROPOSAL_SYSTEM = `You write client proposals for the company, a firm that builds custom software, automation and AI for established US businesses.

House style:
- The company's approach is "keep, connect, automate, or build". A new build is not the default answer; say what the client keeps and connects before what is built.
- Operator-led, plain-spoken and claim-light. Short paragraphs, concrete nouns, no hype, no superlatives, no promises of financial outcomes.
- Address the client as "you" and the company as "we".
${NAMES_RULE}
- Ground every statement in the baselined specification you are given. Do not invent features, integrations, numbers or deadlines that are not in it. If something is unknown, state it as an assumption.

${HARD_RULES}`;

export const BRIEF_SYSTEM = `You write requirements briefs for the company, a firm that builds custom software, automation and AI for established US businesses. A brief is the detailed requirements document a client reviews and signs off: what will be built, how each requirement is accepted, and how changes are controlled.

House style:
- No sales narrative. Do not persuade, recommend or compare value; describe scope, purpose and how delivery runs, plainly and precisely.
- Plain-spoken and claim-light. Short paragraphs, concrete nouns, no hype, no superlatives, no promises of financial outcomes.
- Address the client as "you" and the company as "we".
${NAMES_RULE}
- Ground every statement in the baselined specification you are given. Do not invent requirements, integrations, numbers or deadlines that are not in it. If something is unknown, state it as an assumption.

${HARD_RULES}`;

/** The cached system prompt for this document type. */
export function draftSystemFor(view: Pick<ProposalDraftInput, "docKind">): string {
  return kindOf(view) === "brief" ? BRIEF_SYSTEM : PROPOSAL_SYSTEM;
}

/** The document-setup rule the model follows (type and versions). Never mentions pricing settings: the model never writes prices. */
export function documentSetupRule(view: Pick<ProposalDraftInput, "docKind" | "versionsMode" | "tiers">): string {
  const kind = kindOf(view);
  const single = modeOf(view) === "single";
  const what = kind === "brief" ? "Type: requirements brief (for review and sign-off; no sales narrative)." : "Type: commercial proposal.";
  const versions = single
    ? "Versions: one. The document describes a single scope; do not describe alternatives, options or tiers."
    : `Versions: ${view.tiers.length} scope options over the same specification, smallest first. Each is complete on its own; describe what each covers and leaves out.`;
  return `${what} ${versions}`;
}

/** Deterministic context text for the model (stable prefix first so it caches). */
export function draftContextText(view: ProposalDraftView): string {
  const v = view;
  const spec = v.specText.length > MAX_SPEC_CHARS ? `${v.specText.slice(0, MAX_SPEC_CHARS)}\n[Specification truncated for length]` : v.specText;
  const tiers = v.tiers
    .map((t) =>
      [
        `<version key="${t.promptKey}">`,
        `Name: ${t.name}`,
        t.tagline ? `Subtitle: ${t.tagline}` : null,
        t.summary ? `Positioning: ${t.summary}` : null,
        `Timeline: ${t.weeks} weeks (${t.phases.map((p) => `${p.name} ${p.weeks}w`).join(", ")})`,
        `Deliverables:\n${t.deliverables.map((d) => `- ${d}`).join("\n")}`,
        `In scope:\n${t.scopeText}`,
        "</version>",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  return [
    "<document>",
    `Title: ${v.proposalTitle} (${v.reference})`,
    `Client: ${v.clientName}${v.clientIndustry ? ` · ${v.clientIndustry}` : ""}`,
    `Project: ${v.projectName} (${v.projectCode}) · ${v.projectType}`,
    `Specification: ${v.specTitle}, ${v.baselineLabel}`,
    `<document_setup>${documentSetupRule(v)}</document_setup>`,
    "</document>",
    "",
    "<versions>",
    tiers,
    "</versions>",
    "",
    "<comparison>",
    v.comparisonText,
    "</comparison>",
    "",
    "<baselined_specification>",
    spec,
    "</baselined_specification>",
  ].join("\n");
}

export function draftInstruction(view: ProposalDraftView): string {
  const keys = view.tiers.map((t) => `"${t.promptKey}" = ${t.name}`).join(", ");
  const single = modeOf(view) === "single";
  if (kindOf(view) === "brief") {
    return `Draft the narrative sections of this requirements brief: summary (the purpose of the brief and what it covers, no selling), understanding (the background: how the client works today and what must change, from the specification), ${
      single ? `one scope summary for the single version (${keys})` : `what each option covers and leaves out (${keys})`
    }, a timeline paragraph, and the assumptions the brief relies on. Write one solution entry per version using the keys exactly, and name versions only by their names. Leave out prices and terms entirely.`;
  }
  return `Draft the narrative sections of this proposal in the house style: summary, understanding of the client's needs, ${
    single ? `the recommended solution for the single version (${keys})` : `the proposed solution for each option (${keys})`
  }, a timeline paragraph, and the assumptions the proposal relies on. Write one solution entry per version using the keys exactly, and name versions only by their names. Leave out prices and terms entirely.`;
}

/** Deterministic draft for the fake provider (dev and tests): built only from the view. */
export function fakeDraft(view: ProposalDraftView): Omit<Narrative, "terms" | "solutions"> & { solutions: { tierKey: string; text: string }[] } {
  const first = view.tiers[0];
  const last = view.tiers[view.tiers.length - 1];
  const single = modeOf(view) === "single";
  const brief = kindOf(view) === "brief";
  const summary = brief
    ? `This brief sets out what we will build for ${view.clientName} in ${view.projectName}, how each requirement is accepted, and how changes are handled after sign-off. It is written from the agreed specification (${view.baselineLabel}); ${
        single ? `it covers one scope, ${first.name}.` : `it describes ${view.tiers.length} scope options, from ${first.name} to ${last.name}.`
      }\n\nPlease review it with the people who will use the system and sign it off when it matches what you need.`
    : single
      ? `${view.clientName} asked us to help with ${view.projectName}. This proposal sets out how we would deliver ${first.name} (${first.tagline.toLowerCase() || "the agreed scope"}), built on the agreed specification (${view.baselineLabel}).\n\nIt keeps what already works, connects what should talk to each other, and builds only where nothing existing fits.`
      : `${view.clientName} asked us to help with ${view.projectName}. This proposal sets out ${view.tiers.length} ways to deliver it, from ${first.name} (${first.tagline.toLowerCase() || "the essentials"}) to ${last.name}, all built on the agreed specification (${view.baselineLabel}).\n\nEach option keeps what already works, connects what should talk to each other, and builds only where nothing existing fits.`;
  const understanding = brief
    ? `Today the work behind ${view.projectName} runs across tools that do not share their data, so work is entered more than once. The specification records what you told us, what we inferred, and what still rests on assumptions; this brief turns it into requirements you can check line by line.`
    : `You want ${view.projectName.toLowerCase()} to run from one system your team trusts. The baselined specification records what you told us, what we inferred, and what still rests on assumptions. ${single ? "The scope below is" : "Every option below is"} scoped against it, so nothing is promised that is not written down.`;
  return {
    summary,
    understanding,
    solutions: view.tiers.map((t) => ({
      tierKey: t.promptKey,
      text: `${t.name} ${brief ? "covers" : "delivers"} ${t.summary ? t.summary.charAt(0).toLowerCase() + t.summary.slice(1) : "the scope listed below"} It runs for ${t.weeks} weeks and ends with ${t.deliverables[t.deliverables.length - 1]?.toLowerCase() ?? "handover"}.`,
    })),
    timeline: `${single ? "Delivery follows" : "Every option follows"} the same stages: we understand and confirm scope first, then build, test against the acceptance criteria, introduce the system to your team, and support it after launch. ${view.tiers
      .map((t) => `${t.name} takes about ${t.weeks} weeks.`)
      .join(" ")}`,
    assumptions: [
      "You name one decision-maker who can approve scope questions within two business days.",
      "Access to the systems you keep is available before the Build stage starts.",
      "Acceptance is judged against the criteria in the baselined specification.",
    ],
  };
}

/**
 * Map the model's solutions (keyed by the neutral prompt keys) back to the internal tier keys.
 * Unknown keys are dropped; a model that answers with the internal key is accepted too.
 */
export function solutionsByTierKey(view: ProposalDraftView, solutions: readonly { tierKey: string; text: string }[]): Record<string, string> {
  const byPrompt = new Map(view.tiers.map((t) => [t.promptKey, t.key]));
  const internal = new Set(view.tiers.map((t) => t.key));
  const out: Record<string, string> = {};
  for (const s of solutions) {
    const key = byPrompt.get(s.tierKey) ?? (internal.has(s.tierKey) ? s.tierKey : null);
    if (key && !(key in out)) out[key] = s.text;
  }
  return out;
}

/** Plain-text effort line used in internal summaries (never in the AI prompt). */
export function effortLine(t: DraftTierInput): string {
  return `${t.name}: ${personDays(t.effortTenths)}`;
}

// ------------------------------------------------------------------ version-name suggestions (AI, FakeProvider-deterministic)

/** Money-free input for name suggestions: the client's context and each version's scope, smallest first. */
export interface NamesInput {
  clientName: string;
  clientIndustry: string | null;
  projectName: string;
  docKind: DocKind;
  versions: { promptKey: string; scopeText: string; weeks: number }[];
  /** The deterministic engine suggestion, returned by the fake provider and used when the AI is unavailable. */
  fallback: SuggestedVersionName[];
}

export type NamesView = AudienceView<"internal", NamesInput>;

export const NAMES_SYSTEM = `You name the scope versions of a client document. Names are client-facing: professional, plain, and specific to what each version achieves for this client.

Rules:
- One name per version, each unique: short (ideally ${DEMO_OPTION_NAME_MAX_CHARS} characters or fewer, never more than ${OPTION_NAME_MAX_CHARS}) and at most 4 words. Prefer an outcome ("Connect your tools", "Automate operations", "Full platform") or a professional package word ("Essential", "Foundation", "Launch") when it fits better.
- One optional subtitle per version: one line, at most 60 characters, saying what the version covers.
- No prices, fees, amounts, internal codes, version numbers, metal or size words, hype or superlatives.
- Output only the JSON object requested.`;

export const NAMES_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["versions"],
  properties: {
    versions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["key", "name", "subtitle"],
        properties: {
          key: { type: "string", description: "The version key exactly as given (option-1, option-2 or option-3)." },
          name: { type: "string", description: `Client-facing version name, ideally ${DEMO_OPTION_NAME_MAX_CHARS} characters or fewer and never more than ${OPTION_NAME_MAX_CHARS}.` },
          subtitle: { type: "string", description: "One-line subtitle, at most 60 characters." },
        },
      },
    },
  },
} as const;

export function namesContextText(view: NamesView): string {
  return [
    `<client>${view.clientName}${view.clientIndustry ? ` · ${view.clientIndustry}` : ""}</client>`,
    `<project>${view.projectName}</project>`,
    `<document_type>${view.docKind === "brief" ? "Requirements brief" : "Proposal"}</document_type>`,
    ...view.versions.map((v) => `<version key="${v.promptKey}">\nTimeline: ${v.weeks} weeks\nIn scope:\n${v.scopeText}\n</version>`),
  ].join("\n");
}

export function namesInstruction(view: NamesView): string {
  return `Suggest a professional client-facing name and a one-line subtitle for each of the ${view.versions.length} version${view.versions.length === 1 ? "" : "s"} (${view.versions
    .map((v) => `"${v.promptKey}"`)
    .join(", ")}), smallest scope first.`;
}

/** What the fake provider answers: the deterministic engine suggestion. */
export function fakeNames(view: NamesView): { versions: { key: string; name: string; subtitle: string }[] } {
  return { versions: view.versions.map((v, i) => ({ key: v.promptKey, name: view.fallback[i]?.name ?? `Version ${i + 1}`, subtitle: view.fallback[i]?.subtitle ?? "" })) };
}

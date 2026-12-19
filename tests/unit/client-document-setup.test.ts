/**
 * Client document setup (user decision 2026-11-24: "Brief vs Proposal, versions optional, pricing optional,
 * professional names"):
 *  - the model: defaults per type, version bounds, setup badges, naming presets (Basic · Pro · Max allowed but never
 *    the default), the engine's professional suggestions, soft hints for internal codes, uniqueness;
 *  - the AI prompts adapt to Brief vs Proposal and single vs multiple versions, and never forbid a word;
 *  - the 8-combination matrix (Brief/Proposal × single/multiple × pricing on/off) renders correctly in the PDF and
 *    DOCX frames, and no unpriced or reviewer copy carries a price (pricing canary);
 *  - no word blocklist (Basic / Pro / Max refusals) remains anywhere in the code, prompts or outlines.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { renderClientView, toPlainText } from "@/modules/specs/model/export";
import { isRequirementLike } from "@/modules/specs/model/blocks";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { buildPdfHtml } from "@/modules/exports/pdf/template";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import { zipText } from "@/modules/exports/docx/zip-read";
import { controlLineFor, signOffCopy, docTypeLabel } from "@/modules/exports/frame";
import { commercialNeedles } from "@/modules/exports/commercial";
import type { CommercialSection, ExportAudience, ExportDocMeta, KitSummary } from "@/modules/exports/model";
import { proposalDocumentBlocks, proposalFactsOf, type ProposalDocInput } from "@/modules/proposals/document";
import { BRIEF_DEPENDENCIES, BRIEF_DOC_SECTIONS, BRIEF_SECTION_KEYS, briefDocumentBlocks, sameIdea } from "@/modules/proposals/brief-document";
import {
  defaultTermsFor,
  NAMING_PRESETS,
  PRESET_NAME_SETS,
  TIER_PRESETS,
  defaultScopeFor,
  defaultSetupFor,
  duplicateNameIssue,
  optionNameIssue,
  presetNames,
  recommendedPreset,
  scopeGroups,
  scopeItems,
  setupBadges,
  setupLabel,
  suggestOutcomeNames,
  tierKeysFor,
  versionBounds,
  versionNameHint,
  type DocKind,
  type VersionCount,
} from "@/modules/proposals/model";
import { BRIEF_SYSTEM, PROPOSAL_SYSTEM, documentSetupRule, draftContextText, draftInstruction, draftSystemFor, fakeDraft, fakeNames, type ProposalDraftInput } from "@/modules/proposals/ai-context";
import docOutlines from "@/modules/generation/doc-outlines.json";
import { findPricingLeak, PRICE_CANARY_MINOR, PRICE_SENTINEL_MINOR, PRICE_CANARY_TEXT } from "../helpers/pricing-canary";

const specBlocks = restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref");
const groups = scopeGroups(specBlocks);
const items = scopeItems(groups);
const SPEC_HASH = "044a206d1853aa00bb11cc22dd33ee44ff5566778899aabbccddeeff0011993f";

function tiersFor(count: VersionCount, names?: string[]) {
  return tierKeysFor(count).map((key, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    key,
    name: names?.[i] ?? presetNames("essential", count)![i],
    tagline: TIER_PRESETS[key].tagline,
    summary: TIER_PRESETS[key].summary,
    phases: TIER_PRESETS[key].phases,
    deliverables: TIER_PRESETS[key].deliverables,
    scopeBlockIds: defaultScopeFor(key, items),
    effortTenths: [450, 700, 990][i],
  }));
}

function docInput(docKind: DocKind, count: VersionCount): ProposalDocInput {
  const tiers = tiersFor(count);
  return {
    clientName: "Saffron House",
    projectName: "TableTop v2 Restaurant System",
    specTitle: "TableTop v2 SRS",
    baselineLabel: "v3 · Baseline 2",
    specDocumentNumber: "DOC-SRS-TABL",
    specContentHash: SPEC_HASH,
    validUntil: "2026-12-24",
    recommendedTierId: tiers[Math.min(1, tiers.length - 1)].id,
    tiers,
    groups,
    narrative: {
      summary: docKind === "brief" ? "This brief sets out what we will build." : "You asked for one system.",
      understanding: "Orders are typed twice today.",
      solutions: {},
      timeline: "We confirm scope, build, test, introduce and support.",
      assumptions: ["Network access is ready before Build."],
      terms: defaultTermsFor(docKind, count === 1 ? "single" : "multiple"),
    },
  };
}

function blocksFor(docKind: DocKind, count: VersionCount, includePricing: boolean) {
  const input = docInput(docKind, count);
  return docKind === "brief" ? briefDocumentBlocks({ ...input, validUntil: null, specBlocks, includePricing }) : proposalDocumentBlocks({ ...input, includePricing });
}

const kit: KitSummary = {
  kitId: "k",
  version: 2,
  companyName: "Example Co",
  legalEntityName: "Example Co LLC",
  website: "",
  email: "",
  phone: "",
  location: "New York, NY, USA",
  signatoryName: "Morgan Hale",
  signatoryTitle: "Founder",
  footerNote: "",
  pageSize: "letter",
  timeZone: "America/New_York",
  legalTitle: "Terms and conditions",
  legal: [{ heading: "1. Services", paragraphs: ["Services are provided under a signed agreement."] }],
};

function metaFor(docKind: DocKind, blocks: ReturnType<typeof blocksFor>): ExportDocMeta {
  return {
    kind: "proposal",
    documentId: "00000000-0000-7000-8000-000000000011",
    documentNumber: docKind === "brief" ? "DOC-BRF-SHTABLB1" : "DOC-PRP-SHTABLP1",
    title: docKind === "brief" ? "TableTop v2: requirements brief" : "TableTop v2: delivery options",
    projectId: "00000000-0000-7000-8000-000000000012",
    projectName: "TableTop v2 Restaurant System",
    projectCode: "SH-TABL",
    clientName: "Saffron House Restaurants",
    clientSignatory: { name: "Imran Qureshi", title: "Owner" },
    versionId: "00000000-0000-7000-8000-000000000013",
    versionLabel: "v1 · Baseline 1",
    versionState: "baselined",
    baselineNo: 1,
    baselinedAt: "2026-11-24T10:00:00.000Z",
    baselinedOn: "2026-11-24",
    timeZone: "America/New_York",
    approvedByName: "Tobias Brandt",
    contentHash: "e".repeat(64),
    preparedBy: { name: "Tobias Brandt", role: "Example Co" },
    revisions: [],
    reviewers: [],
    proposal: proposalFactsOf(blocks),
  };
}

/** A commercial section carrying the canary amounts (what the pricing module would add to a priced copy). */
function commercialFor(names: string[]): CommercialSection {
  return {
    currency: "USD",
    options: names.map((name, i) => ({ name, recommended: i === 0, lines: [{ label: `Build ${PRICE_CANARY_TEXT}`, amountMinor: PRICE_CANARY_MINOR }], totalMinor: PRICE_SENTINEL_MINOR })),
    milestones: [{ label: "Deposit", trigger: "On signature", percent: 33.33 }],
    addons: [],
    support: null,
    inclusions: { included: [], excluded: [] },
    clientCosts: [],
    paymentTerms: null,
    priceValidity: { validUntil: "2026-12-31", addonValidityMonths: null },
    notes: [],
    validUntil: null,
  };
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

function pdf(meta: ExportDocMeta, blocks: ReturnType<typeof blocksFor>, audience: ExportAudience, commercial: CommercialSection | null) {
  const spec = { documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks };
  const view = audience === "manager" || audience === "internal" ? asAudienceView(audience === "manager" ? "manager" : "internal", spec) : renderClientView(spec);
  return buildPdfHtml({
    meta,
    blocks: view.blocks,
    audience,
    kit,
    assets: { logoLight: "data:image/png;base64,AAAA", logoDark: null, letterhead: null, signature: null, seal: null },
    commercial,
    fontCss: "",
    printCss: "",
    images: new Map(),
    generatedAt: new Date("2026-11-24T15:00:00Z"),
    generatedBy: "Tobias Brandt",
  });
}

async function docx(meta: ExportDocMeta, blocks: ReturnType<typeof blocksFor>, audience: ExportAudience, commercial: CommercialSection | null) {
  const spec = { documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks };
  const out = await renderDocx({
    view: audience === "manager" ? asAudienceView("manager", spec) : renderClientView(spec),
    kind: "proposal",
    documentNumber: meta.documentNumber,
    clientName: meta.clientName,
    preparedBy: meta.preparedBy,
    generatedAt: "2026-11-24 15:00 UTC",
    generatedBy: "Tobias Brandt",
    revisions: [],
    signatories: [
      { organisation: "Example Co", name: "Morgan Hale", role: "Founder" },
      { organisation: meta.clientName, name: "Imran Qureshi", role: "Owner" },
    ],
    kit: { ...kit, legalReviewPending: false },
    copyType: audience,
    commercial: commercial ?? undefined,
    proposal: meta.proposal,
    issuedOn: "24 Nov 2026",
    footerLine: controlLineFor(meta, audience, kit.companyName),
  });
  return zipText(out.bytes).get("word/document.xml")!.replace(/<[^>]+>/g, "");
}

// ------------------------------------------------------------------ model

describe("document setup model", () => {
  it("defaults: a Brief is one version without pricing, a Proposal three priced versions; both changeable", () => {
    expect(defaultSetupFor("brief")).toEqual({ docKind: "brief", versionsMode: "single", versionCount: 1, includePricing: false });
    expect(defaultSetupFor("proposal")).toEqual({ docKind: "proposal", versionsMode: "multiple", versionCount: 3, includePricing: true });
    expect(versionBounds("single")).toEqual({ min: 1, max: 1 });
    expect(versionBounds("multiple")).toEqual({ min: 2, max: 3 });
    expect(tierKeysFor(1)).toEqual(["max"]);
    expect(tierKeysFor(3)).toEqual(["basic", "pro", "max"]);
  });

  it("shows the setup as badges", () => {
    expect(setupLabel({ docKind: "brief", versionsMode: "multiple", versionCount: 3, includePricing: true })).toBe("Brief · 3 versions · Priced");
    expect(setupBadges({ docKind: "proposal", versionsMode: "single", versionCount: 1, includePricing: false })).toEqual(["Proposal", "Single version", "No pricing"]);
  });

  it("offers professional presets; Basic · Pro · Max is allowed but never the suggested default", () => {
    expect(NAMING_PRESETS).toEqual(["essential", "foundation", "launch", "outcome", "basic_pro_max", "custom"]);
    expect(presetNames("essential", 3)).toEqual(["Essential", "Professional", "Enterprise"]);
    expect(presetNames("foundation", 2)).toEqual(["Foundation", "Growth"]);
    expect(presetNames("launch", 3)).toEqual(["Launch", "Expand", "Transform"]);
    expect(presetNames("basic_pro_max", 3)).toEqual(["Basic", "Pro", "Max"]);
    expect(presetNames("outcome", 3)).toBeNull();
    expect(presetNames("custom", 3)).toBeNull();
    for (const set of Object.values(PRESET_NAME_SETS)) for (const n of set) expect(optionNameIssue(n, { maxChars: 20 }), n).toBeNull();
    // the engine's suggestion is always one of the professional sets
    expect(["essential", "foundation", "launch"]).toContain(recommendedPreset(groups));
    expect(recommendedPreset([])).toBe("essential");
    const build = [{ id: "g", title: "Core", isModule: true, classification: "build" as const, items: items.slice(0, 4).map((i) => ({ ...i, classification: "build" as const })) }];
    expect(recommendedPreset(build)).toBe("launch");
    const connect = [{ ...build[0], classification: "connect" as const, items: build[0].items.map((i) => ({ ...i, classification: "connect" as const })) }];
    expect(recommendedPreset(connect)).toBe("foundation");
  });

  it("suggests deterministic, unique, demo-ready outcome names from the scope", () => {
    const scopes = tierKeysFor(3).map((k) => defaultScopeFor(k, items));
    const a = suggestOutcomeNames(groups, scopes);
    expect(a).toEqual(suggestOutcomeNames(groups, scopes));
    expect(a).toHaveLength(3);
    expect(duplicateNameIssue(a.map((x) => x.name))).toBeNull();
    for (const s of a) {
      expect(optionNameIssue(s.name, { maxChars: 20 }), s.name).toBeNull();
      expect(versionNameHint(s.name)).toBeNull();
      expect(s.subtitle.length).toBeGreaterThan(0);
    }
    expect(a[2].name).toMatch(/^(Full platform|Complete solution)$/);
    const single = suggestOutcomeNames(groups, [items.map((i) => i.blockId)]);
    expect(single).toHaveLength(1);
    expect(single[0].name).toMatch(/^(Full platform|Complete solution)$/);
  });

  it("hard checks are only: required, at most 40 characters, unique; internal-looking names get a soft hint", () => {
    for (const n of ["Basic", "Pro", "Max", "Gold", "Large", "Premium", "Max reporting", "One two three four five six", "Connect your tools"]) expect(optionNameIssue(n), n).toBeNull();
    expect(optionNameIssue("")).toMatch(/Name the version/);
    expect(optionNameIssue("x".repeat(41))).toMatch(/40 characters/);
    expect(duplicateNameIssue(["Essential", " essential "])).toMatch(/Two versions are named/);
    expect(duplicateNameIssue(["Essential", "Professional"])).toBeNull();
    for (const n of ["Option 2", "tier-1", "T1", "OPT-2", "core_v2", "basic", "V3"]) expect(versionNameHint(n), n).toMatch(/internal code/);
    for (const n of ["Basic", "Pro", "Max", "Essential", "Full platform", "POS and stock", "Connect + Automate"]) expect(versionNameHint(n), n).toBeNull();
  });
});

// ------------------------------------------------------------------ AI prompts

describe("AI prompts adapt to the setup and never forbid a word", () => {
  const base: ProposalDraftInput = {
    proposalTitle: "TableTop v2",
    reference: "SH-TABL-B1",
    projectName: "TableTop v2 Restaurant System",
    projectCode: "SH-TABL",
    projectType: "Custom software",
    clientName: "Saffron House",
    clientIndustry: "Restaurants",
    specTitle: "TableTop v2 SRS",
    baselineLabel: "Baseline 1",
    specText: "REQ-TABL-001 Take orders",
    comparisonText: "",
    tiers: [
      { key: "basic", promptKey: "option-1", name: "Basic", tagline: "", summary: "", weeks: 8, phases: [], deliverables: ["Handover"], effortTenths: 95, scopeText: "REQ-TABL-001" },
      { key: "pro", promptKey: "option-2", name: "Pro", tagline: "", summary: "", weeks: 12, phases: [], deliverables: ["Handover"], effortTenths: 150, scopeText: "REQ-TABL-001" },
    ],
  };
  it("Brief: requirements system prompt, no sales narrative; Proposal: commercial", () => {
    const brief = asAudienceView("internal", { ...base, docKind: "brief" as const, versionsMode: "multiple" as const });
    expect(draftSystemFor(brief)).toBe(BRIEF_SYSTEM);
    expect(BRIEF_SYSTEM).toMatch(/No sales narrative/);
    expect(draftInstruction(brief)).toMatch(/requirements brief/);
    expect(draftContextText(brief)).toContain("<document_setup>Type: requirements brief");
    const prop = asAudienceView("internal", { ...base, docKind: "proposal" as const });
    expect(draftSystemFor(prop)).toBe(PROPOSAL_SYSTEM);
    expect(draftInstruction(prop)).toMatch(/proposed solution for each option/);
  });
  it("single version: one scope, no alternatives", () => {
    const one = asAudienceView("internal", { ...base, versionsMode: "single" as const, tiers: [base.tiers[0]] });
    expect(documentSetupRule(one)).toMatch(/Versions: one\. .*do not describe alternatives/);
    expect(draftInstruction(one)).toMatch(/single version/);
    expect(fakeDraft(one).summary).not.toMatch(/ways to deliver|options/);
  });
  it("names are used exactly as given; Basic / Pro / Max are never forbidden", () => {
    const v = asAudienceView("internal", { ...base, docKind: "proposal" as const });
    const all = `${PROPOSAL_SYSTEM}\n${BRIEF_SYSTEM}\n${draftContextText(v)}\n${draftInstruction(v)}`;
    expect(all).toContain("Name: Basic");
    expect(all).toMatch(/exactly as given/);
    expect(all).not.toMatch(/Never call options Basic|never Basic, Pro or Max|do not call the options Basic/i);
    expect(draftContextText(v) + draftInstruction(v)).not.toMatch(/key="(basic|pro|max)"/);
    expect(findPricingLeak(all)).toBeNull();
  });
  it("the fake name suggestion returns the engine's deterministic names", () => {
    const fallback = suggestOutcomeNames(groups, tierKeysFor(2).map((k) => defaultScopeFor(k, items)));
    const view = asAudienceView("internal", { clientName: "Saffron House", clientIndustry: null, projectName: "TABL", docKind: "proposal" as const, versions: [{ promptKey: "option-1", scopeText: "", weeks: 8 }, { promptKey: "option-2", scopeText: "", weeks: 12 }], fallback });
    expect(fakeNames(view).versions.map((v) => v.name)).toEqual(fallback.map((f) => f.name));
  });
});

// ------------------------------------------------------------------ combination matrix

const COMBOS = (["brief", "proposal"] as const).flatMap((docKind) =>
  ([1, 3] as const).flatMap((count) => ([false, true] as const).map((includePricing) => ({ docKind, count: count as VersionCount, includePricing }))),
);

describe("the 8 combinations render correctly (PDF, DOCX) and unpriced copies never carry a price", () => {
  it("covers all 8 combinations", () => expect(COMBOS).toHaveLength(8));

  it.each(COMBOS)("$docKind × $count version(s) × pricing $includePricing", async ({ docKind, count, includePricing }) => {
    const blocks = blocksFor(docKind, count, includePricing);
    const meta = metaFor(docKind, blocks);
    const names = tiersFor(count).map((t) => t.name);
    const facts = meta.proposal!;
    expect(facts.docKind).toBe(docKind);
    // the pricing setting is recorded in the issued blocks themselves (checked again for priced client copies)
    expect(facts.pricingIncluded).toBe(includePricing);
    expect(facts.options.map((o) => o.name)).toEqual(names);
    // an issued client document never carries requirement blocks or pricing placeholders
    expect(blocks.some((b) => isRequirementLike(b) || b.type === "pricing_ref")).toBe(false);
    expect(new Set(blocks.map((b) => b.id)).size).toBe(blocks.length);

    const client = pdf(meta, blocks, "client", null);
    const t = text(client);
    expect(t).toContain(docTypeLabel("proposal", facts));
    expect(t).toContain(docKind === "brief" ? "Requirements brief" : "Proposal");
    for (const n of names) expect(t).toContain(n);
    // sign-off: one box per version only when there are several
    const sign = signOffCopy(meta);
    if (count > 1) expect(sign.optionRow?.options).toEqual(names);
    else expect(sign.optionRow).toBeNull();
    expect(sign.heading).toBe(docKind === "brief" ? "Sign-off" : "Acceptance");
    // the requirements-by-option appendix only with several versions
    expect(t.includes("Appendix B. Requirements by option")).toBe(count > 1);
    // one version: nothing refers to an option chosen or selected (DOC-STYLE A3/A3b)
    if (count === 1) expect(t).not.toMatch(/option you|selected option|your option|of this option/i);
    // validity belongs to an offer: a Brief's cover and control table state none
    expect(t.includes("Valid until")).toBe(docKind === "proposal");
    expect(t).not.toMatch(/(Keep|Connect|Automate|Build): \1/);
    if (docKind === "brief") {
      // the brief carries the requirements, acceptance criteria and NFRs, and no sales narrative
      expect(t).toMatch(/Given .+, when .+, then /);
      expect(t).toContain(BRIEF_DOC_SECTIONS.quality);
      expect(t).toContain(BRIEF_DOC_SECTIONS.outOfScope);
      expect(t).toContain(BRIEF_DOC_SECTIONS.changeControl);
      expect(t).not.toContain("Why us");
      expect(t).not.toMatch(/we recommend/i);
      expect(t.includes("This brief carries no prices.")).toBe(!includePricing);
      expect(t).toContain("DOC-BRF-SHTABLB1");
    } else {
      expect(t).toContain("Why us");
      expect(t.includes("Options at a glance")).toBe(count > 1);
      expect(t.includes("Scope at a glance")).toBe(count === 1);
    }
    // no client copy carries a price: neither the canary amounts nor any commercial section
    expect(findPricingLeak(client)).toBeNull();
    expect(client).not.toMatch(/<h1[^>]*>(?:(?!<\/h1>)[\s\S])*Commercial terms(?:(?!<\/h1>)[\s\S])*<\/h1>/);
    expect(client).not.toContain('id="commercial-');
    const internal = pdf(meta, blocks, "internal", null);
    expect(findPricingLeak(internal)).toBeNull();

    const section = commercialFor(names);
    if (includePricing) {
      // the priced client copy (pricing.view + share_external) carries exactly the pricing module's section
      const priced = pdf(meta, blocks, "client_priced", section);
      expect(priced).toMatch(/<h1[^>]*>(?:(?!<\/h1>)[\s\S])*Commercial terms(?:(?!<\/h1>)[\s\S])*<\/h1>/);
      expect(priced).toMatch(/7,391\.73/);
      expect(text(priced).indexOf("Commercial terms")).toBeLessThan(text(priced).lastIndexOf("Next steps"));
    }
    // needles the canary checks for this document's prices never occur in the unpriced copies
    for (const needle of commercialNeedles(section)) {
      expect(client.includes(needle), needle).toBe(false);
      expect(toPlainText(renderClientView({ documentId: "d", title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks })).includes(needle), needle).toBe(false);
    }

    const body = await docx(meta, blocks, "client", null);
    expect(body).toContain(docKind === "brief" ? "Requirements brief" : "Proposal");
    expect(body.includes("Valid until")).toBe(docKind === "proposal");
    if (count === 1) expect(body).not.toMatch(/option you|selected option|your option|of this option/i);
    for (const n of names) expect(body).toContain(n);
    if (count > 1) for (const n of names) expect(body).toContain(`☐  ${n}`);
    expect(findPricingLeak(body)).toBeNull();
    if (includePricing) expect(await docx(meta, blocks, "client_priced", section)).toMatch(/7,391\.73/);
  });

  it("the brief emits every section its outline marks required, in outline order", () => {
    const outline = (docOutlines as unknown as { docTypes: { brief: { sections: { key: string; required: unknown }[] } } }).docTypes.brief.sections;
    const frameOwned = new Set(["cover", "document_control", "toc", "acceptance_signature", "terms", "commercial"]);
    for (const count of [1, 3] as const) {
      const emitted = blocksFor("brief", count, false)
        .filter((b) => b.type === "heading" && b.level === 1)
        .map((b) => BRIEF_SECTION_KEYS[b.id.replace(/^brf-/, "").replace(/-\d+$/, "")]);
      const required = outline.filter((s) => (s.required === true || (s.required === "versions:multiple" && count > 1)) && !frameOwned.has(s.key)).map((s) => s.key);
      for (const key of required) expect(emitted, `brief (${count}) section ${key}`).toContain(key);
      const order = outline.map((s) => s.key);
      const positions = emitted.map((k) => order.indexOf(k));
      expect(positions.every((p) => p >= 0)).toBe(true);
      expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    }
  });

  it("names print exactly as given, Basic / Pro / Max included", () => {
    const input = docInput("proposal", 3);
    const blocks = proposalDocumentBlocks({ ...input, tiers: input.tiers.map((t, i) => ({ ...t, name: ["Basic", "Pro", "Max"][i] })) });
    const t = toPlainText(renderClientView({ documentId: "d", title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks }));
    expect(t).toContain("We recommend Pro");
    expect(proposalFactsOf(blocks).options.map((o) => o.name)).toEqual(["Basic", "Pro", "Max"]);
    expect(JSON.stringify(blocks)).not.toMatch(/"(basic|pro|max)"/);
  });
});

// ------------------------------------------------------------------ no blocklist

describe("no word blocklist remains (Basic / Pro / Max refusals)", () => {
  const ROOT = path.resolve(__dirname, "../..");
  function files(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) files(p, out);
      else if (/\.(ts|tsx|json|md)$/.test(name)) out.push(p);
    }
    return out;
  }
  // Optional private kit copies (not part of every checkout) are scanned when present.
  const KIT = path.join(ROOT, ".planning/kits");
  const kitFile = (name: string) => path.join(KIT, name);
  const targets = [...files(path.join(ROOT, "src")), ...["doc-outlines.json", "demo-config.schema.json"].map(kitFile).filter((f) => existsSync(f))];
  const REFUSALS = [
    /BANNED_OPTION_WORDS/,
    /INTERNAL_TIER_CODE/,
    /internal (?:tier )?codes? Basic/i,
    /never (?:call options |the internal codes )?Basic, Pro(?: or|,) Max/i,
    /\b(?:refuses?|rejects?|forbids?)\s+(?:the\s+)?(?:names?\s+|words?\s+)?["“]?(?:Basic|Pro|Max)\b/i,
    /is an internal or size label/,
    /is an internal tier code/,
    /Basic\/Pro\/Max stay internal/,
    /stay internal\. No metal or size names/,
  ];
  it.each(REFUSALS.map((r) => [r.source, r] as const))("nothing matches /%s/", (_src, re) => {
    const hits = targets.filter((f) => !f.endsWith("client-document-setup.test.ts") && re.test(readFileSync(f, "utf8")));
    expect(hits.map((h) => path.relative(ROOT, h))).toEqual([]);
  });
  it.skipIf(!existsSync(kitFile("doc-outlines.json")))("the kit outlines and the app's copy are identical", () => {
    expect(readFileSync(path.join(ROOT, ".planning/kits/doc-outlines.json"), "utf8")).toBe(readFileSync(path.join(ROOT, "src/modules/generation/doc-outlines.json"), "utf8"));
  });
});

describe("brief text: what a version adds, dependencies said once, approach printed once", () => {
  it("each later version lists the areas and requirement IDs it adds (never a bare 'plus the following')", () => {
    const t = toPlainText(renderClientView({ documentId: "d", title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks: blocksFor("brief", 3, false) }));
    expect(t).not.toContain("plus the following");
    const at = t.indexOf("Includes everything in Essential, plus:");
    expect(at).toBeGreaterThan(-1);
    // one line per area: "Area: REQ-… or the requirement titles it adds"
    expect(t.slice(at, at + 400)).toMatch(/plus:\s+- [^:\n]+: \S/);
  });
  it("fixed dependencies are dropped when a drafted assumption already says the same", () => {
    expect(sameIdea("You name one decision-maker who can approve scope questions within two business days.", BRIEF_DEPENDENCIES[1])).toBe(true);
    expect(sameIdea("Access to the systems you keep is available before the Build stage starts.", BRIEF_DEPENDENCIES[0])).toBe(true);
    expect(sameIdea("Opening balances are provided in the agreed spreadsheet format.", BRIEF_DEPENDENCIES[0])).toBe(false);
    const input = docInput("brief", 1);
    const blocks = briefDocumentBlocks({ ...input, specBlocks, includePricing: false, narrative: { ...input.narrative, assumptions: ["You name one decision-maker who can approve scope questions within two business days."] } });
    const t = toPlainText(renderClientView({ documentId: "d", title: "", projectName: "", versionLabel: "", state: "baselined", contentHash: "", blocks }));
    expect(t).not.toContain("One decision-maker answers questions within two business days.");
    expect(t).toContain("Dependencies");
  });
});

describe("demo skeleton prints version names exactly as given", () => {
  const skeleton = readFileSync(path.resolve(__dirname, "../../src/modules/demos/kit/demo-skeleton.html"), "utf8");
  it("never appends 'plan' to a name, and shortens long names only for display (full name as tooltip)", () => {
    expect(skeleton).not.toMatch(/\} plan[.<`]/);
    expect(skeleton).toMatch(/title="\$\{[a-zA-Z]+\([a-zA-Z]+\.name\)\}"/);
    const kitCopy = path.resolve(__dirname, "../../.planning/kits/demo-skeleton.html");
    if (existsSync(kitCopy)) expect(readFileSync(kitCopy, "utf8")).toBe(skeleton);
  });
});

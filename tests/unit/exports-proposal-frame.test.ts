/**
 * The export frame around a proposal (DOC-STYLE A3, D4, D7, D10), in the PDF and the DOCX alike:
 *  - one copy-type label everywhere (cover, document control, footer): a priced manager copy never says
 *    "Internal copy", and a client copy with commercial terms is told apart from the plain client copy;
 *  - the proposal facts strip (Proposal / Based on / Issued / Valid until) and control rows (Based on spec,
 *    Spec content hash, Issued / Valid until), the D7 footer with "Valid until";
 *  - the acceptance block: "Option selected" with one box per option, the proposal wording (not the SRS
 *    sentence), and the same field labels in both formats;
 *  - the share acknowledgement statement per document kind.
 */
import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { renderClientView } from "@/modules/specs/model/export";
import { buildPdfHtml, type PdfTemplateInput } from "@/modules/exports/pdf/template";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import { zipText } from "@/modules/exports/docx/zip-read";
import { controlLineFor, copyLabel, signOffCopy, splitBackMatter } from "@/modules/exports/frame";
import { proposalDocumentBlocks, proposalFactsOf } from "@/modules/proposals/document";
import { DEFAULT_TERMS, defaultScopeFor, scopeGroups, scopeItems, TIER_PRESETS } from "@/modules/proposals/model";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { acknowledgementStatement, ACK_STATEMENT_VERSION } from "@/modules/share/snapshot";
import type { ExportAudience, ExportDocMeta, KitSummary } from "@/modules/exports/model";

const specBlocks = restaurantSpecV1().blocks.filter((b) => b.type !== "pricing_ref");
const groups = scopeGroups(specBlocks);
const items = scopeItems(groups);
const SPEC_HASH = "044a206d1853aa00bb11cc22dd33ee44ff5566778899aabbccddeeff0011993f";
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
const blocks = proposalDocumentBlocks({
  clientName: "Saffron House",
  projectName: "TableTop v2 Restaurant System",
  specTitle: "TableTop v2 SRS",
  baselineLabel: "v3 · Baseline 2",
  specDocumentNumber: "DOC-SRS-TABL",
  specContentHash: SPEC_HASH,
  validUntil: "2026-12-24",
  recommendedTierId: tiers[1].id,
  tiers,
  groups,
  narrative: { summary: "You asked for one system.", understanding: "Orders are typed twice today.", solutions: {}, timeline: "", assumptions: ["Network access is ready before Build."], terms: DEFAULT_TERMS },
});

const meta: ExportDocMeta = {
  kind: "proposal",
  documentId: "00000000-0000-7000-8000-000000000011",
  documentNumber: "DOC-PRP-SHTABLP1",
  title: "TableTop v2 delivery options",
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

const spec = () => ({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks });

const pdf = (audience: ExportAudience, over: Partial<PdfTemplateInput> = {}) =>
  buildPdfHtml({
    meta,
    blocks: (audience === "manager" ? asAudienceView("manager", spec()) : renderClientView(spec())).blocks,
    audience,
    kit,
    assets: { logoLight: "data:image/png;base64,AAAA", logoDark: null, letterhead: null, signature: null, seal: null },
    commercial: null,
    fontCss: "",
    printCss: "",
    images: new Map(),
    generatedAt: new Date("2026-11-24T15:00:00Z"),
    generatedBy: "Tobias Brandt",
    ...over,
  });

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const coverOf = (html: string) => html.slice(html.indexOf('<section class="cover'), html.indexOf("</section>"));

async function docx(audience: ExportAudience) {
  const view = audience === "manager" ? asAudienceView("manager", spec()) : renderClientView(spec());
  const out = await renderDocx({
    view,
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
    proposal: meta.proposal,
    issuedOn: "24 Nov 2026",
    footerLine: controlLineFor(meta, audience, kit.companyName),
  });
  const files = zipText(out.bytes);
  const body = files.get("word/document.xml")!.replace(/<[^>]+>/g, "");
  const footers = [...files].filter(([n]) => /^word\/footer\d*\.xml$/.test(n)).map(([, x]) => x.replace(/<[^>]+>/g, "")).join(" ");
  return { body, footers };
}

describe("copy type: one label for cover, document control and footer", () => {
  it("maps every audience once", () => {
    expect(copyLabel("client")).toBe("Client copy");
    expect(copyLabel("client_priced")).toBe("Client copy with commercial terms");
    expect(copyLabel("manager")).toBe("Manager copy (internal)");
    expect(copyLabel("internal")).toBe("Internal copy");
  });

  it("PDF: a priced manager copy is marked as such on its cover and in its footer (never 'Internal copy')", () => {
    for (const audience of ["manager", "client_priced", "client", "internal"] as const) {
      const html = pdf(audience);
      const cover = text(coverOf(html));
      expect(cover, audience).toContain(copyLabel(audience));
      expect(html).toContain(`<span class="doc-control-source">${controlLineFor(meta, audience, kit.companyName)}</span>`);
    }
    expect(text(coverOf(pdf("manager")))).not.toContain("Internal copy");
    // the two client copies can be told apart once printed
    expect(text(coverOf(pdf("client")))).not.toContain("commercial terms");
  });

  it("DOCX: the same labels on the cover, in document control and in the footer", async () => {
    const m = await docx("manager");
    expect(m.body).toContain("Manager copy (internal)");
    expect(m.body).not.toMatch(/Copy\s*Internal copy/);
    expect(m.footers).toContain("Manager copy (internal)");
    const cp = await docx("client_priced");
    expect(cp.body).toContain("Client copy with commercial terms");
    expect(cp.footers).toContain("Client copy with commercial terms");
  });
});

describe("proposal facts strip, document control and footer (DOC-STYLE D4/D7)", () => {
  it("cover: Proposal / Based on / Issued / Valid until, and no money", () => {
    const cover = text(coverOf(pdf("client")));
    expect(cover).toContain("Proposal DOC-PRP-SHTABLP1 v1 · Baseline 1");
    expect(cover).toContain("Based on DOC-SRS-TABL v3 · Baseline 2");
    expect(cover).toContain("Issued 24 Nov 2026");
    expect(cover).toContain("Valid until 24 December 2026");
    expect(cover).not.toMatch(/\$\s?\d/);
  });

  it("control table: Based on spec, Spec content hash, Issued / Valid until, client decision-maker", () => {
    const t = text(pdf("client"));
    expect(t).toContain("Based on spec (ID, version) DOC-SRS-TABL v3 · Baseline 2");
    expect(t).toContain("Spec content hash 044a206d1853aa00…993f");
    expect(t).toContain("Issued / Valid until 24 Nov 2026 / 24 December 2026");
    expect(t).toContain("Client decision-maker Imran Qureshi, Owner");
  });

  it("footer: {docId} · {version} · Valid until {date} · {Copy type}", () => {
    expect(controlLineFor(meta, "client", "Example Co")).toBe("DOC-PRP-SHTABLP1 · v1 · Baseline 1 · Valid until 24 December 2026 · Client copy");
    // an SRS keeps its own line
    expect(controlLineFor({ ...meta, kind: "spec", proposal: null }, "client", "Example Co")).toBe("DOC-PRP-SHTABLP1 · v1 · Baseline 1 · Baselined 24 Nov 2026 · Client copy · Example Co");
  });
});

describe("acceptance block (DOC-STYLE D10)", () => {
  it("proposals: 'Option selected' with one box per option, and the proposal wording", () => {
    const copy = signOffCopy(meta);
    expect(copy.heading).toBe("Acceptance");
    expect(copy.optionRow).toEqual({ label: "Option selected", options: ["POS and stock", "POS, stock and books", "Full Restaurant System"] });
    expect(copy.statement).toContain("Signing accepts the option ticked above");
    expect(copy.statement).not.toContain("describes what will be built");
    const srs = signOffCopy({ ...meta, kind: "spec", proposal: null });
    expect(srs.heading).toBe("Sign-off and acknowledgement");
    expect(srs.optionRow).toBeNull();
    expect(srs.statement).toContain("describes what will be built and how it will be accepted");
  });

  it("PDF and DOCX print the same statement, the option boxes and the same field labels", async () => {
    const statement = signOffCopy(meta).statement!;
    const html = pdf("client");
    const signoff = html.slice(html.indexOf('<h1 id="signoff">'), html.indexOf('<section class="legal"'));
    expect(signoff).toContain('<h1 id="signoff">Acceptance</h1>');
    expect(signoff).toContain("Option selected");
    expect((signoff.match(/<span role="listitem">/g) ?? []).length).toBe(3);
    expect(text(signoff)).toContain(statement);
    expect(signoff).toContain('<div class="field">Title</div>');
    expect(signoff).not.toContain(">Role<");
    const d = await docx("client");
    expect(d.body).toContain(statement);
    expect(d.body).toContain("Option selected (tick one)");
    for (const name of ["POS and stock", "POS, stock and books", "Full Restaurant System"]) expect(d.body).toContain(`☐  ${name}`);
    const docxSignoff = d.body.slice(d.body.lastIndexOf("Option selected (tick one)"), d.body.lastIndexOf("Appendix A."));
    expect(docxSignoff).toContain("Title");
    expect(docxSignoff).not.toContain("Role");
    expect(d.body).not.toContain("accepts it as the agreed description of the work");
  });

  it("appendices: terms are Appendix A and the mapping is Appendix B, after the acceptance block", async () => {
    const { back, blocks: body } = splitBackMatter(blocks, "proposal");
    expect(back.mapping?.length).toBeGreaterThan(0);
    expect(body.some((b) => b.type === "heading" && b.text === "Requirements by option")).toBe(false);
    expect(splitBackMatter(blocks, "spec").back.mapping).toBeNull();
    const t = text(pdf("client"));
    const at = (s: string) => t.indexOf(s);
    expect(at("Acceptance Option selected")).toBeGreaterThan(at("Next steps"));
    expect(t.lastIndexOf("Appendix A. Terms and conditions")).toBeGreaterThan(at("Acceptance Option selected"));
    expect(t.lastIndexOf("Appendix B. Requirements by option")).toBeGreaterThan(t.lastIndexOf("Appendix A. Terms and conditions"));
    const d = await docx("client");
    expect(d.body.indexOf("Appendix B. Requirements by option")).toBeGreaterThan(d.body.indexOf("Appendix A. Terms and conditions"));
  });
});

describe("share acknowledgement statement (per document kind)", () => {
  const m = { title: "T", documentNumber: "KW-X-1", versionLabel: "v1", contentHash: "h".repeat(64) };
  it("an SRS confirms what will be delivered; a Blueprint and a proposal do not", () => {
    expect(ACK_STATEMENT_VERSION).toBe(3);
    expect(acknowledgementStatement({ ...m, kind: "spec" }, "Example Co")).toContain("describes what I expect to be delivered");
    const bp = acknowledgementStatement({ ...m, kind: "blueprint" }, "Example Co");
    expect(bp).toContain("written recommendation, not a specification, prototype or quote");
    expect(bp).not.toContain("describes what I expect to be delivered");
    const prp = acknowledgementStatement({ ...m, kind: "proposal" }, "Example Co");
    expect(prp).toContain("and the options it describes");
    expect(prp).not.toContain("describes what I expect to be delivered");
    for (const kind of ["spec", "blueprint", "proposal"] as const) {
      const s = acknowledgementStatement({ ...m, kind }, "Example Co");
      expect(s).toContain(m.contentHash);
      expect(s).toContain("not a contract signature");
    }
  });
});

/**
 * EXPORTS pure tests: PDF template escaping and audience rules, legal-kit text format,
 * share tokens, demo frame tokens, the demo config contract (JSON Schema subset + refs),
 * the deterministic demo fixture, assembly, reply parsing and the static demo lint.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { buildPdfHtml, type PdfTemplateInput } from "@/modules/exports/pdf/template";
import { withoutFrameSections, embedSignatureAssets, signatureCheck } from "@/modules/exports/frame";
import { commercialNeedles } from "@/modules/exports/commercial";
import { findNeedles, scanDocx } from "@/modules/exports/canary";
import { legalToText, textToLegal, kitProblems } from "@/modules/brandkit/model";
import { hashToken, looksLikeToken, newShareToken, hashEmailCode, newEmailCode } from "@/modules/share/token";
import { demoCspHeader, mintFrameToken, verifyFrameToken, verifyFrameTokenDetail } from "@/modules/demos/frame-token";
import { compileSchema } from "@/modules/demos/json-schema";
import { refChecks, unknownSpecIds } from "@/modules/demos/refs";
import { buildBrief, suggestTiers, shortTitle } from "@/modules/demos/brief";
import { buildFixtureConfig } from "@/modules/demos/fixture";
import { assembleDemo, loadDemoKit } from "@/modules/demos/kit";
import { parseDemoReply } from "@/modules/demos/prompt";
import { staticChecks, validateConfigSchema } from "@/modules/demos/validate";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { renderClientView } from "@/modules/specs/model/export";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import type { Block } from "@/modules/specs/model/blocks";
import type { CommercialSection, ExportDocMeta, KitSummary } from "@/modules/exports/model";
import { PRICE_CANARY_MINOR, PRICE_CANARY_TEXT } from "../helpers/pricing-canary";

const meta: ExportDocMeta = {
  kind: "spec",
  documentId: "00000000-0000-7000-8000-000000000001",
  documentNumber: "DOC-SRS-TABL",
  title: "TableTop v2 <script>alert(1)</script>",
  projectId: "00000000-0000-7000-8000-000000000002",
  projectName: "TableTop v2 Restaurant System",
  projectCode: "SH-TABL",
  clientName: "Saffron House Restaurants",
  clientSignatory: { name: "Imran Qureshi", title: "Owner" },
  versionId: "00000000-0000-7000-8000-000000000003",
  versionLabel: "v3 · Baseline 2",
  versionState: "baselined",
  baselineNo: 2,
  baselinedAt: "2026-11-17T10:00:00.000Z",
  baselinedOn: "2026-11-17",
  timeZone: "America/New_York",
  approvedByName: "Tobias Brandt",
  contentHash: "a".repeat(64),
  preparedBy: { name: "Aisha Bello", role: "Example Co" },
  revisions: [{ version: "v1", date: "31 Oct 2026", state: "Saved", change: "First draft", changeRequest: "None", author: "Aisha Bello" }],
  reviewers: [],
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
  legal: [{ heading: "1. Services", paragraphs: ["Example Co provides services."] }],
};

const section: CommercialSection = {
  currency: "USD",
  options: [{ name: "Standard", recommended: true, lines: [{ label: PRICE_CANARY_TEXT, amountMinor: PRICE_CANARY_MINOR }], totalMinor: PRICE_CANARY_MINOR }],
  milestones: [],
  notes: [],
  validUntil: null,
};

function priced(): Block[] {
  const spec = restaurantSpecV1();
  return [...spec.blocks, { id: "pricing-ref-canary", parentId: null, visibility: "all", type: "pricing_ref", optionId: PRICE_CANARY_TEXT, label: `${PRICE_CANARY_TEXT} label` } as Block];
}

const input = (over: Partial<PdfTemplateInput> = {}): PdfTemplateInput => ({
  meta,
  blocks: renderClientView({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: priced() }).blocks,
  audience: "client",
  kit,
  assets: { logoLight: "data:image/svg+xml;base64,AA==", logoDark: null, letterhead: null, signature: "data:image/png;base64,AA==", seal: null },
  commercial: null,
  fontCss: "",
  printCss: "",
  images: new Map(),
  generatedAt: new Date("2026-11-24T10:00:00Z"),
  generatedBy: "Tobias Brandt",
  ...over,
});

describe("PDF template", () => {
  it("escapes document text (no stored XSS into the render page)", () => {
    const html = buildPdfHtml(input());
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Content-Security-Policy");
  });

  it("client copy carries no pricing reference, no commercial section, and a resolvable TOC", () => {
    const html = buildPdfHtml(input());
    expect(findNeedles(html, [PRICE_CANARY_TEXT, "7,391.73"])).toEqual([]);
    expect(html).not.toContain('id="commercial"');
    expect(html).toMatch(/class="pg" data-href="#legal"/);
    expect(html).toContain("Sign-off and acknowledgement");
  });

  it("refuses a commercial section for a non-priced audience", () => {
    expect(() => buildPdfHtml(input({ commercial: section }))).toThrow(/manager or client_priced/);
    expect(() => buildPdfHtml(input({ audience: "internal", commercial: section }))).toThrow();
  });

  it("renders commercial terms for client_priced (positive control for the canary)", () => {
    const html = buildPdfHtml(input({ audience: "client_priced", commercial: section }));
    expect(html).toContain("$7,391.73");
    expect(findNeedles(html, commercialNeedles(section)).length).toBeGreaterThan(0);
  });

  it("drafts cannot be signed and never embed the signature", () => {
    const draft = { ...meta, versionState: "draft", baselineNo: null };
    expect(embedSignatureAssets(draft, "client", true)).toBe(false);
    expect(embedSignatureAssets(meta, "internal", true)).toBe(false);
    expect(embedSignatureAssets(meta, "client", true)).toBe(true);
    const html = buildPdfHtml(input({ meta: draft, audience: "internal" }));
    expect(html).toContain("This version is a draft and cannot be signed.");
  });

  it("embeds the signature and seal only for a signed-copy issuer named by the brand kit (DOC-STYLE D10)", () => {
    // A baselined client copy requested by someone the kit does not name (a manager, an admin): blank line, no seal.
    expect(embedSignatureAssets(meta, "client", false)).toBe(false);
    expect(embedSignatureAssets(meta, "client_priced", false)).toBe(false);
    const withSeal = { logoLight: "data:image/svg+xml;base64,AA==", logoDark: null, letterhead: null, signature: "data:image/png;base64,AA==", seal: "data:image/png;base64,BB==" };
    const blank = buildPdfHtml(input({ assets: withSeal }));
    expect(blank).not.toMatch(/class="signature"/);
    expect(blank).not.toMatch(/class="seal"/);
    const issuer = buildPdfHtml(input({ assets: withSeal, signedCopyAllowed: true }));
    expect(issuer).toMatch(/class="signature"/);
    expect(issuer).toMatch(/class="seal"/);
    // never on an internal copy, even for an issuer
    expect(buildPdfHtml(input({ assets: withSeal, signedCopyAllowed: true, audience: "internal" }))).not.toMatch(/class="signature"/);
    expect(signatureCheck(meta, "client", false, true)).toMatch(/not embedded \(the requester is not a signed-copy issuer/);
    expect(signatureCheck(meta, "client", true, true)).toBe("embedded (signed-copy issuer)");
  });

  it("drops an authored 'Document control' section (the frame owns it)", () => {
    const control: Block[] = [
      { id: "dc-h", parentId: null, visibility: "all", type: "heading", level: 1, text: "Document control", role: "none", classification: null },
      { id: "dc-p", parentId: null, visibility: "all", type: "paragraph", content: [{ text: "Owned by the frame." }] },
    ];
    const blocks = [...control, ...restaurantSpecV1().blocks];
    const out = withoutFrameSections({ blocks });
    expect(out.blocks.some((b) => b.type === "heading" && b.text === "Document control")).toBe(false);
    expect(out.blocks.length).toBe(blocks.length - control.length);
  });
});

describe("DOCX pricing canary (DOCX XML incl. docProps)", () => {
  it("a client DOCX never contains a pricing_ref label or canary amount", async () => {
    const spec = { documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: priced() };
    const out = await renderDocx({
      view: renderClientView(spec),
      kind: "spec",
      documentNumber: meta.documentNumber,
      clientName: meta.clientName,
      preparedBy: meta.preparedBy,
      generatedAt: "24 Nov 2026",
      generatedBy: "Test",
      revisions: [],
      signatories: [],
      kit: { ...kit, signatory: { name: "Morgan Hale", role: "Founder" }, legalReviewPending: false },
    });
    expect(scanDocx(out.bytes, [PRICE_CANARY_TEXT, "7,391.73", "7391.73"])).toEqual([]);
  });

  it("a manager DOCX with the commercial section does contain it (positive control)", async () => {
    const spec = { documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: priced() };
    const out = await renderDocx({
      view: asAudienceView("manager", spec),
      kind: "spec",
      documentNumber: meta.documentNumber,
      clientName: meta.clientName,
      preparedBy: meta.preparedBy,
      generatedAt: "24 Nov 2026",
      generatedBy: "Test",
      revisions: [],
      signatories: [],
      kit: { ...kit, legalReviewPending: false },
      commercial: section,
    });
    expect(scanDocx(out.bytes, ["7,391.73"]).length).toBeGreaterThan(0);
    // ...and the pricing_ref placeholder itself is still never rendered
    expect(scanDocx(out.bytes, [`${PRICE_CANARY_TEXT} label`])).toEqual([]);
  });
});

describe("brand kit model", () => {
  it("round-trips the terms editing format", () => {
    const sections = [
      { heading: "1. Services", paragraphs: ["One.", "Two."] },
      { heading: "2. Law", paragraphs: ["Florida."] },
    ];
    expect(textToLegal(legalToText(sections))).toEqual(sections);
  });
  it("blocks publishing without the essentials", () => {
    expect(kitProblems({ companyName: "", legalEntityName: "", signatoryName: "", signatoryTitle: "", legalSections: [], hasLogo: false })).toHaveLength(5);
    expect(kitProblems({ companyName: "K", legalEntityName: "K LLC", signatoryName: "M", signatoryTitle: "F", legalSections: [{ heading: "a", paragraphs: ["b"] }], hasLogo: true })).toEqual([]);
  });
});

describe("share and frame tokens", () => {
  it("share tokens are 256-bit, URL-safe, and only hashes are comparable", () => {
    const t = newShareToken();
    expect(looksLikeToken(t)).toBe(true);
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).not.toContain(t);
    expect(looksLikeToken("short")).toBe(false);
  });
  it("email codes are 6 digits and bound to link + email", () => {
    const code = newEmailCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(hashEmailCode("l1", "A@x.com", code)).toBe(hashEmailCode("l1", "a@x.com", code));
    expect(hashEmailCode("l1", "a@x.com", code)).not.toBe(hashEmailCode("l2", "a@x.com", code));
  });
  it("demo frame tokens verify, and expire or fail when tampered", () => {
    const id = "01a20b0d-1e13-74f5-93c8-2f2bf2e00167";
    const t = mintFrameToken(id, 60);
    expect(verifyFrameToken(t)).toBe(id);
    expect(verifyFrameToken(t.replace(id, "01a20b0d-1e13-74f5-93c8-2f2bf2e00168"))).toBeNull();
    expect(verifyFrameToken(mintFrameToken(id, -5))).toBeNull();
    expect(verifyFrameToken("garbage")).toBeNull();
  });
  it("share-page frame tokens are bound to their link (revocation is checked by the frame route)", () => {
    const id = "01a20b0d-1e13-74f5-93c8-2f2bf2e00167";
    const link = "01a20b0d-1e13-74f5-93c8-2f2bf2e00999";
    const t = mintFrameToken(id, 60, link);
    expect(verifyFrameTokenDetail(t)).toEqual({ demoId: id, linkId: link });
    // a portal token carries no link
    expect(verifyFrameTokenDetail(mintFrameToken(id, 60))).toEqual({ demoId: id, linkId: null });
    // the link id is signed: swapping it (or dropping it) breaks the signature
    expect(verifyFrameTokenDetail(t.replace(link, "01a20b0d-1e13-74f5-93c8-2f2bf2e00998"))).toBeNull();
    const [demo, , exp, sig] = t.split(".");
    expect(verifyFrameTokenDetail(`${demo}.${exp}.${sig}`)).toBeNull();
    expect(verifyFrameTokenDetail(mintFrameToken(id, -5, link))).toBeNull();
  });
  it("the demo-origin CSP sandboxes the document even when it is opened top-level", () => {
    const csp = demoCspHeader();
    expect(csp).toMatch(/(^|; )sandbox allow-scripts($|;)/);
    expect(csp).not.toMatch(/allow-same-origin|allow-top-navigation|allow-forms|allow-popups/);
    expect(csp).toContain("connect-src 'none'");
  });
});

describe("demo pipeline (no browser)", () => {
  let kitAssets: Awaited<ReturnType<typeof loadDemoKit>>;
  const view = renderClientView({ documentId: "d", title: "TableTop v2", projectName: "TableTop v2 Restaurant System", versionLabel: "v3", state: "baselined", contentHash: "h".repeat(64), blocks: priced() });
  // Allocate keys like the server does so requirement IDs exist.
  let n = 0;
  const blocks = view.blocks.map((b) => ("reqKey" in b ? { ...b, reqKey: `${b.type === "user_story" ? "US" : b.type === "nfr" ? "NFR" : "REQ"}-TABL-${String(++n).padStart(3, "0")}` } : b)) as Block[];
  const brief = buildBrief({ blocks, client: "Saffron House Restaurants", project: "TableTop v2 Restaurant System", documentTitle: "TableTop v2", specVersion: "v3", contentHash: "h".repeat(64) });
  const tiers = suggestTiers(brief).map((t) => ({ key: t.key, name: t.name, moduleIds: t.moduleIds.map((b) => brief.modules.find((m) => m.blockId === b)!.id) }));

  beforeAll(async () => {
    kitAssets = await loadDemoKit();
  });

  it("builds a brief from the client view: modules, personas, requirement IDs, no pricing", () => {
    expect(brief.modules.length).toBeGreaterThanOrEqual(3);
    expect(brief.personas[0]).toBe("Owner");
    expect(JSON.stringify(brief)).not.toContain(PRICE_CANARY_TEXT);
    expect(tiers.length).toBe(3);
    expect(tiers[0].moduleIds.length).toBeLessThan(tiers[2].moduleIds.length);
    expect(shortTitle("Point of sale and order management")).toBe("Point of sale");
  });

  it("the fake-provider fixture is a valid config: schema, references, spec IDs only", () => {
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[1].key });
    expect(validateConfigSchema(kitAssets.schema, cfg)).toEqual([]);
    const warnings: string[] = [];
    expect(refChecks(cfg, [], warnings)).toEqual([]);
    expect(unknownSpecIds(cfg, new Set(brief.allKeys))).toEqual([]);
    expect(cfg.defaultTier).toBe(tiers[1].key);
    expect(cfg.tiers.every((t) => t.modules.includes("today"))).toBe(true);
    expect(cfg.modules.filter((m) => !cfg.tiers[0].modules.includes(m.id)).every((m) => m.nav === false || m.blurb)).toBe(true);
    expect(JSON.stringify(cfg)).not.toMatch(/PRICE_CANARY|7,?391\.73/);
  });

  it("assembles into the skeleton with the engine untouched and passes the static lint", async () => {
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[0].key });
    const html = assembleDemo({ skeletonHtml: kitAssets.skeleton, config: { ...cfg, brand: { ...cfg.brand, product: "</script><script>x()</script>" } }, fontsCss: kitAssets.fontsCss });
    expect(html).not.toContain("</script><script>x()");
    const s = await staticChecks(html, { canaries: [PRICE_CANARY_TEXT] });
    expect(s.static).toEqual([]);
    expect(s.schema).toEqual([]);
  });

  it("the static lint rejects network calls, external URLs, storage and pricing canaries", async () => {
    const cfg = buildFixtureConfig({ brief, tiers, tierKey: tiers[0].key });
    const evil = assembleDemo({ skeletonHtml: kitAssets.skeleton, config: { ...cfg, brand: { ...cfg.brand, client: PRICE_CANARY_TEXT } }, viewsJs: "KW.view('x', () => { fetch('https://evil.example/'); localStorage.x = 1; return '<img src=\"https://evil.example/p.gif\">'; });" });
    const s = await staticChecks(evil, { canaries: [PRICE_CANARY_TEXT] });
    const all = s.static.join("\n");
    expect(all).toMatch(/network API/);
    expect(all).toMatch(/storage access/);
    expect(all).toMatch(/absolute URL|external URL/);
    expect(all).toMatch(/pricing canary present/);
  });

  it("parses a fenced reply and keeps a json block out of the views", () => {
    const r = parseDemoReply('```json\n{"version":1}\n```\n\n```js\nKW.view("a", () => "");\n```');
    expect(r.error).toBeNull();
    expect(r.config).toEqual({ version: 1 });
    expect(r.views).toContain("KW.view");
    expect(parseDemoReply('```json\n{"a":1}\n```').views).toBe("");
    expect(parseDemoReply("no json here").error).toMatch(/No ```json/);
  });

  it("the schema validator supports oneOf/$ref/additionalProperties", () => {
    const v = compileSchema({ $defs: { id: { type: "string", pattern: "^[a-z]+$" } }, type: "object", additionalProperties: false, properties: { id: { $ref: "#/$defs/id" }, n: { oneOf: [{ type: "integer" }, { type: "string" }] } } });
    expect(v({ id: "abc", n: 3 })).toEqual([]);
    expect(v({ id: "ABC" }).length).toBe(1);
    expect(v({ id: "abc", extra: 1 })[0].message).toMatch(/additional property extra/);
    expect(v({ id: "abc", n: true }).length).toBeGreaterThan(0);
  });
});

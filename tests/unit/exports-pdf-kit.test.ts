/**
 * PDF export at the kit standard (BUILD-CONTRACT §11, PDF-PIPELINE, DOC-STYLE D2-D7), pure parts:
 * the kit body renderer over real SPECS blocks, the frame (front matter, frame-owned sections, page
 * setup per document type), provenance source labels, and the shared static font manifest.
 * Chrome renders are in src/modules/render/document-pdf.test.ts.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderSpecBlocks, tocHtml } from "@/modules/exports/pdf/spec-blocks-html";
import { buildPdfDocument, type PdfTemplateInput } from "@/modules/exports/pdf/template";
import { friendlySourceRef, provenanceRefIds, splitFrontMatter, withoutFrameSections } from "@/modules/exports/frame";
import { matchesPageSize, pageSetupCss, pageSizeFor, PAGE_SIZES } from "@/modules/render/page-size";
import { PRINT_FONTS, PRINT_FONT_LICENSES } from "@/modules/render/print-fonts";
import { assumption, callout, client, h, inferred, p, question, req, restaurantSpecV1, risk, table } from "@/modules/specs/seed-content";
import { renderClientView } from "@/modules/specs/model/export";
import { templateBlocks } from "@/modules/specs/model/templates";
import { FIXED_TEXT } from "@/modules/generation/model/assemble";
import type { Block } from "@/modules/specs/model/blocks";
import type { ExportDocMeta, KitSummary } from "@/modules/exports/model";

const meta: ExportDocMeta = {
  kind: "spec",
  documentId: "00000000-0000-7000-8000-000000000001",
  documentNumber: "DOC-SRS-TABL",
  title: "TableTop v2 Restaurant System",
  projectId: "00000000-0000-7000-8000-000000000002",
  projectName: "TableTop v2 Restaurant System",
  projectCode: "SH-TABL",
  clientName: "Saffron House Restaurants",
  clientSignatory: null,
  versionId: "00000000-0000-7000-8000-000000000003",
  versionLabel: "v3 · Baseline 2",
  versionState: "baselined",
  baselineNo: 2,
  baselinedAt: "2026-11-17T10:00:00.000Z",
  baselinedOn: "2026-11-17",
  timeZone: "America/New_York",
  approvedByName: "Tobias Brandt",
  contentHash: "b".repeat(64),
  preparedBy: { name: "Aisha Bello", role: "Example Co" },
  revisions: [],
  reviewers: [],
};

const kit = (pageSize: "letter" | "a4" = "letter"): KitSummary => ({
  kitId: "k",
  version: 2,
  companyName: "Example Co",
  legalEntityName: "",
  website: "",
  email: "",
  phone: "",
  location: "New York, NY, USA",
  signatoryName: "Morgan Hale",
  signatoryTitle: "Founder",
  footerNote: "",
  pageSize,
  timeZone: "America/New_York",
  legalTitle: "Terms and conditions",
  legal: [{ heading: "1. Services", paragraphs: ["Example Co provides services."] }],
});

const input = (blocks: Block[], over: Partial<PdfTemplateInput> = {}): PdfTemplateInput => ({
  meta,
  blocks,
  audience: "client",
  kit: kit(),
  assets: { logoLight: "data:image/svg+xml;base64,AA==", logoDark: null, letterhead: null, signature: null, seal: null },
  commercial: null,
  fontCss: "",
  printCss: "",
  images: new Map(),
  generatedAt: new Date("2026-11-24T10:00:00Z"),
  generatedBy: "Tobias Brandt",
  ...over,
});

const pricingRef = (): Block => ({ id: "pr-1", parentId: null, visibility: "all", type: "pricing_ref", optionId: "opt", label: "Engagement price" }) as Block;

describe("kit body renderer (renderSpecBlocks) over real SPECS blocks", () => {
  it("never renders pricing_ref, for any audience, and reports it as omitted", () => {
    const out = renderSpecBlocks([h("Scope"), p("Text"), pricingRef()]);
    expect(out.omittedBlockIds).toEqual(["pr-1"]);
    expect(out.body.value).not.toContain("Engagement price");
  });

  it("numbers registers ASM/RSK/OQ-001 document-wide, in document order", () => {
    const blocks = [
      h("Assumptions", 1, "assumptions"),
      assumption("First", "Our team", true),
      assumption("Second", "Client", false),
      p("Between the runs"),
      assumption("Third", "Our team", true),
      h("Risks", 1, "risks"),
      risk("Late data", "medium", "high", "Agree a date", "Client"),
      h("Open questions", 1, "open_questions"),
      question("Which bank?", { blocking: true, area: "Finance", owner: "Client", whyItMatters: "Default if no answer: Crescent Bank." }),
    ];
    const body = renderSpecBlocks(blocks).body.value;
    expect(body).toContain("ASM-001");
    expect(body).toContain("ASM-002");
    expect(body).toContain("ASM-003"); // the counter does not restart after the paragraph
    expect(body).toContain("RSK-001");
    expect(body).toContain("OQ-001");
    expect(body).not.toMatch(/>A1<|>R1<|>Q1</);
  });

  it("labels acceptance criteria {storyKey}.AC-n and gives tables a colgroup (fixed layout across pages)", () => {
    const view = renderClientView({ documentId: "d", title: "t", projectName: "p", versionLabel: "v1", state: "baselined", contentHash: "x", blocks: restaurantSpecV1().blocks });
    const withKeys = view.blocks.map((b, i) => (b.type === "user_story" ? { ...b, reqKey: `US-TABL-${String(i).padStart(3, "0")}` } : b));
    const body = renderSpecBlocks(withKeys).body.value;
    expect(body).toMatch(/US-TABL-\d{3}\.AC-1/);
    expect(body).toContain("<colgroup>");
  });

  it("styles the fixed Blueprint disclaimer as .callout.disclaimer and labels other callouts by their leading bold run", () => {
    const labelled: Block = { id: "c1", parentId: null, visibility: "all", type: "callout", tone: "decision", content: [{ text: "Decision OQ-007.", marks: ["bold"] }, { text: " We keep QuickBooks." }] };
    const body = renderSpecBlocks([callout("note", FIXED_TEXT.blueprintDisclaimer), labelled], { disclaimerText: FIXED_TEXT.blueprintDisclaimer }).body.value;
    expect(body).toContain('<div class="callout disclaimer">This Blueprint is a written recommendation.');
    expect(body).toContain('<span class="label">Decision OQ-007.</span>');
    expect(body).not.toMatch(/Note\.|Information\./); // no invented tone labels
  });

  it("marks internal-only blocks in internal copies, never in client copies", () => {
    const internal: Block = { ...p("Margin note for the team"), visibility: "internal" };
    expect(renderSpecBlocks([h("Scope"), internal], { markInternal: true }).body.value).toContain('class="internal-mark">Internal');
    expect(renderSpecBlocks([h("Scope"), internal]).body.value).not.toContain("internal-mark");
  });

  it("TOC entries are real link targets with a fixed page slot (two-pass engine + self-check)", () => {
    const out = renderSpecBlocks([h("Scope"), p("x"), h("Detail", 2), p("y")]);
    const toc = tocHtml(out.toc, [{ id: "legal", number: "", text: "Terms", level: 1 }]).value;
    for (const e of out.toc) {
      expect(toc).toContain(`<a href="#${e.id}">`);
      expect(toc).toContain(`<span class="pg" data-href="#${e.id}"></span>`);
    }
    expect(toc).toContain('data-href="#legal"');
  });
});

describe("export frame", () => {
  it("drops frame-owned sections (Document control, Commercial terms) with their children, before numbering", () => {
    const blocks = [h("Document control"), table("Details", [["Field", "Value"], ["Doc", "X"]]), h("Executive summary"), p("Summary"), h("Commercial terms"), p("See proposal"), pricingRef(), h("Change control"), p("CRs")];
    const out = withoutFrameSections({ blocks }).blocks;
    expect(out.map((b) => (b.type === "heading" ? b.text : b.type))).toEqual(["Executive summary", "paragraph", "Change control", "paragraph"]);
    const html = buildPdfDocument(input(blocks)).html;
    expect(html).not.toContain("See proposal");
    expect(html).toMatch(/<span class="sec-no">1<\/span> Executive summary/);
  });

  it("the SRS template and the seeded TABL spec carry no frame-owned sections and no pricing placeholder", () => {
    for (const blocks of [templateBlocks("house", "X"), restaurantSpecV1().blocks]) {
      expect(blocks.some((b) => b.type === "heading" && /^(document control|commercial terms)$/i.test(b.text))).toBe(false);
      expect(blocks.some((b) => b.type === "pricing_ref")).toBe(false);
    }
    expect(JSON.stringify(restaurantSpecV1().blocks)).not.toMatch(/price impact/i);
  });

  it("moves 'How to read this document' to the control page, unnumbered, so section 1 is the first chapter", () => {
    const blocks = [h("How to read this document"), p("Keys are permanent."), h("Executive summary"), p("Summary")];
    const split = splitFrontMatter(blocks);
    expect(split.front.howToRead?.map((b) => b.type)).toEqual(["paragraph"]);
    expect(split.blocks.map((b) => (b.type === "heading" ? b.text : b.type))).toEqual(["Executive summary", "paragraph"]);
    const doc = buildPdfDocument(input(blocks));
    expect(doc.html).toContain("Keys are permanent.");
    expect(doc.html).toMatch(/<span class="sec-no">1<\/span> Executive summary/);
    expect(doc.html).not.toMatch(/sec-no">\d+<\/span> How to read/);
    expect(splitFrontMatter([h("Scope"), p("x")]).front.howToRead).toBeNull();
  });

  it("the cover title is not a heading (no PDF bookmark), and the cover is one page of the kit's page size", () => {
    const letter = buildPdfDocument(input([h("Scope"), p("x")]));
    expect(letter.pageSize).toBe("letter");
    expect(letter.html).toContain("@page{size:Letter}.cover{height:279.4mm}");
    expect(letter.html).toMatch(/<p class="cover-title">/);
    expect(letter.html).not.toMatch(/<h1[^>]*class="cover-title"/);
    const a4 = buildPdfDocument(input([h("Scope"), p("x")], { kit: kit("a4") }));
    expect(a4.pageSize).toBe("a4");
    expect(a4.html).toContain("@page{size:A4}.cover{height:297mm}");
    // order: fonts, then page setup, then print.css (which must never silently override the size), then the kit's mechanical CSS
    const ordered = buildPdfDocument(input([h("Scope"), p("x")], { fontCss: "/*FONTS*/", printCss: "/*PRINT*/" })).html;
    const at = (needle: string) => ordered.indexOf(needle);
    expect(at("/*FONTS*/")).toBeLessThan(at("@page{size:Letter}"));
    expect(at("@page{size:Letter}")).toBeLessThan(at("/*PRINT*/"));
    expect(at("/*PRINT*/")).toBeLessThan(at("table-layout: fixed"));
  });

  it("records omitted pricing_ref blocks for the export checks (manager copy included)", () => {
    const doc = buildPdfDocument(input([h("Scope"), p("x"), pricingRef()], { audience: "manager" }));
    expect(doc.omittedBlockIds).toEqual(["pr-1"]);
    expect(doc.html).not.toContain("Engagement price");
  });
});

describe("provenance source labels", () => {
  const sourceId = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
  const questionId = "0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6c";
  const lookup = {
    sources: new Map([[sourceId, { title: "Blueprint call transcript 2026-11-10" }]]),
    answers: new Map([[questionId, { number: 4, channel: "email", answeredAt: "18 Nov 2026" }]]),
  };

  it("resolves engine source and answer refs to reader-friendly labels", () => {
    expect(friendlySourceRef(`src:${sourceId}#00:09:12`, lookup)).toBe("Blueprint call transcript 2026-11-10, 00:09:12");
    expect(friendlySourceRef(`src:${sourceId}`, lookup)).toBe("Blueprint call transcript 2026-11-10");
    expect(friendlySourceRef(`ans:${questionId}`, lookup)).toBe("Answer to Q-04, email, 18 Nov 2026");
  });

  it("keeps human-written refs and never prints raw ids", () => {
    expect(friendlySourceRef("Discovery call with owner, 2026-09-18", lookup)).toBe("Discovery call with owner, 2026-09-18");
    expect(friendlySourceRef(`src:0193a1b2-c3d4-7e5f-8a9b-ffffffffffff#p3`, lookup)).toBeNull();
    expect(friendlySourceRef("0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b", lookup)).toBeNull();
  });

  it("collects the ids to look up, and the template prints the label instead of the ref", () => {
    const blocks = [h("Module"), req("Keep QuickBooks", "The system posts to QuickBooks.", { provenance: client("Leave QuickBooks alone.", `src:${sourceId}#00:01:20`) }), req("Inferred", "x", { provenance: inferred("Common practice") })];
    expect(provenanceRefIds(blocks)).toEqual({ sourceIds: [sourceId], answerIds: [] });
    const html = buildPdfDocument(input(blocks, { sourceLabel: (ref) => friendlySourceRef(ref, lookup) })).html;
    expect(html).toContain("Blueprint call transcript 2026-11-10, 00:01:20");
    expect(html).not.toContain(`src:${sourceId}`);
  });
});

describe("page size per document type (BUILD-CONTRACT §11)", () => {
  it("client documents follow the kit (Letter by default); payslips and HR documents are always A4", () => {
    expect(pageSizeFor("spec")).toBe("letter");
    expect(pageSizeFor("spec", { pageSize: "a4" })).toBe("a4");
    expect(pageSizeFor("proposal", { pageSize: "letter" })).toBe("letter");
    expect(pageSizeFor("share", null)).toBe("letter");
    expect(pageSizeFor("payslip", { pageSize: "letter" })).toBe("a4");
    expect(pageSizeFor("hr")).toBe("a4");
    expect(pageSetupCss("letter")).toBe("@page{size:Letter}.cover{height:279.4mm}");
    expect(matchesPageSize("a4", { width: 594.96, height: 841.92 })).toBe(true);
    expect(matchesPageSize("letter", { width: 594.96, height: 841.92 })).toBe(false);
    expect(PAGE_SIZES.letter.heightPt).toBe(792);
  });
});

describe("shared static font set (one set for PDF, DOCX embedding and demos)", () => {
  const dir = path.join(process.cwd(), "src", "modules", "render", "assets", "fonts");
  it("ships every instance in the manifest plus the OFL texts, all static (no variation tables)", () => {
    for (const f of PRINT_FONTS) {
      const file = path.join(dir, f.file);
      expect(existsSync(file)).toBe(true);
      const bytes = readFileSync(file);
      // a TrueType table directory entry named "fvar" means a variable font (would embed as Type 3)
      const tableCount = bytes.readUInt16BE(4);
      const tags = Array.from({ length: tableCount }, (_, i) => bytes.toString("latin1", 12 + i * 16, 16 + i * 16));
      expect(tags).not.toContain("fvar");
      expect(tags).not.toContain("gvar");
    }
    for (const lic of PRINT_FONT_LICENSES) expect(existsSync(path.join(dir, lic))).toBe(true);
  });

  it("maps D3 roles by discrete weight: Geist 400/500/600, Bricolage 600 (H2) / 650 (H1) / 700 (cover)", () => {
    expect(PRINT_FONTS.filter((f) => f.cssFamily === "Geist").map((f) => f.cssWeight)).toEqual([400, 500, 600]);
    expect(PRINT_FONTS.filter((f) => f.cssFamily === "Bricolage Grotesque").map((f) => f.cssWeight)).toEqual([600, 650, 700]);
    expect(new Set(PRINT_FONTS.map((f) => f.docxFamily)).size).toBe(PRINT_FONTS.length); // unique families for Word
  });

  it("the demo kit's fonts are built from the same static instances (KW Display 650, KW Text 400/500/600)", () => {
    const css = readFileSync(path.join(process.cwd(), "src", "modules", "demos", "kit", "demo-fonts.css"), "utf8");
    const faces = [...css.matchAll(/font-family:"(KW [A-Za-z]+)";[^}]*font-weight:(\d+)/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(faces).toEqual(["KW Display 650", "KW Text 400", "KW Text 500", "KW Text 600"]);
    expect(css).toContain("shared static print set");
  });
});

/**
 * ENG-10: the Build Blueprint as a first-class document. Pure parts (blocks with stable slot ids,
 * the one-page PDF frame, the Word frame) always run; the Chrome render proves "one US Letter page"
 * and is skipped when Chrome is not installed (CHROME_PATH or the macOS default).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderClientView } from "@/modules/specs/model/export";
import { parseBody } from "@/modules/specs/model/blocks";
import { blueprintBlocks, blueprintSlotId, FIXED_TEXT } from "@/modules/generation/model/assemble";
import { BlueprintSchema, type BlueprintOutput } from "@/modules/generation/model/schemas";
import { BLUEWATER_FIXTURES } from "@/modules/generation/fixtures/bluewater";
import { BLUEPRINT_FIT_SCALES, blueprintLayout, buildBlueprintPdfDocument } from "@/modules/exports/pdf/blueprint-template";
import { docTypeLabel, runningTitle } from "@/modules/exports/frame";
import { documentNumberFor, exportKindOf, type ExportDocMeta, type KitSummary } from "@/modules/exports/model";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import { zipText } from "@/modules/exports/docx/zip-read";
import { pageSizeFor } from "@/modules/render/page-size";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PRINT_CSS = readFileSync(path.join(process.cwd(), "src", "modules", "exports", "pdf", "print.css"), "utf8");
const LOGO = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";

const bp = (): BlueprintOutput => BlueprintSchema.parse(JSON.parse(JSON.stringify(BLUEWATER_FIXTURES.blueprint)));

const meta: ExportDocMeta = {
  kind: "blueprint",
  documentId: "00000000-0000-7000-8000-0000000000b1",
  documentNumber: documentNumberFor("blueprint", "BWY"),
  title: "Build Blueprint for Bluewater Yacht Services",
  projectId: "00000000-0000-7000-8000-0000000000b2",
  projectName: "Service desk",
  projectCode: "BWY-01",
  clientName: "Bluewater Yacht Services",
  clientSignatory: null,
  versionId: "00000000-0000-7000-8000-0000000000b3",
  versionLabel: "v2 · Baseline 2",
  versionState: "baselined",
  baselineNo: 2,
  baselinedAt: "2026-11-20T10:00:00.000Z",
  baselinedOn: "2026-11-20",
  timeZone: "America/New_York",
  approvedByName: "Ravi M",
  contentHash: "d".repeat(64),
  preparedBy: { name: "Ravi M", role: "Example Co" },
  revisions: [],
  reviewers: [],
};

const kit: KitSummary = {
  kitId: "k",
  version: 3,
  companyName: "Example Co",
  legalEntityName: "",
  website: "https://example.com",
  email: "",
  phone: "",
  location: "New York, NY, USA",
  signatoryName: "Morgan Hale",
  signatoryTitle: "Founder",
  footerNote: "",
  pageSize: "letter",
  timeZone: "America/New_York",
  legalTitle: "Terms and conditions",
  legal: [{ heading: "1. Services", paragraphs: ["Example Co provides services under a signed agreement."] }],
};

function clientBlocks(data = bp()) {
  const blocks = parseBody({ blocks: blueprintBlocks(data, { idFor: (s) => blueprintSlotId(meta.projectId, s) }) }).blocks;
  return renderClientView({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks }).blocks;
}

async function pdfDoc(scale = 1, data = bp()) {
  const { printFontFaceCss } = await import("@/modules/render/assets");
  return buildBlueprintPdfDocument({ meta, blocks: clientBlocks(data), audience: "client", kit, logo: LOGO, fontCss: await printFontFaceCss(), printCss: PRINT_CSS, generatedAt: new Date("2026-11-24T10:00:00Z"), generatedBy: "Ravi M", disclaimerText: FIXED_TEXT.blueprintDisclaimer, scale });
}

describe("Blueprint document model", () => {
  it("is a document kind with its own number, label and page size", () => {
    expect(meta.documentNumber).toBe("DOC-BP-BWY");
    expect(exportKindOf("blueprint")).toBe("blueprint");
    expect(exportKindOf("srs")).toBe("spec");
    expect(docTypeLabel("blueprint")).toBe("Build Blueprint");
    expect(runningTitle(meta)).toContain("Build Blueprint");
    expect(pageSizeFor("blueprint", kit)).toBe("letter");
  });

  it("gives every Blueprint part a stable slot id, so versions diff part by part", () => {
    const a = blueprintBlocks(bp(), { idFor: (s) => blueprintSlotId("p1", s) });
    const b = blueprintBlocks({ ...bp(), nextStep: `${bp().nextStep} Edited.` }, { idFor: (s) => blueprintSlotId("p1", s) });
    expect(a.map((x) => x.id)).toEqual(b.map((x) => x.id));
    expect(new Set(a.map((x) => x.id)).size).toBe(a.length);
    expect(parseBody({ blocks: a }).blocks).toHaveLength(a.length); // valid SPECS block ids
    expect(blueprintSlotId("p1", "headline")).not.toBe(blueprintSlotId("p2", "headline"));
    const disclaimer = a[a.length - 1];
    expect(disclaimer.type === "callout" && disclaimer.content.map((c) => c.text).join("")).toBe(FIXED_TEXT.blueprintDisclaimer);
    expect(FIXED_TEXT.blueprintDisclaimer).toMatch(/not a technical specification, prototype, or fixed quote/);
  });

  it("lays the four recommendations out as a 2x2 grid", () => {
    const layout = blueprintLayout(clientBlocks());
    expect(layout.lead[0].type === "heading" && layout.lead[0].level).toBe(1);
    expect(layout.grid.map((cell) => (cell[0].type === "heading" ? cell[0].classification : null))).toEqual(["keep", "connect", "automate", "build"]);
    expect(layout.rest.some((b) => b.type === "callout")).toBe(true);
  });
});

describe("Blueprint PDF frame (one page, letterhead, no cover)", () => {
  it("prints a letterhead and the fixed disclaimer, and no cover, contents, sign-off or legal pages", async () => {
    const doc = await pdfDoc();
    expect(doc.pageSize).toBe("letter");
    expect(doc.tocEntries).toBe(0);
    expect(doc.html).toContain('class="bp-head"');
    expect(doc.html).toContain("DOC-BP-BWY");
    expect(doc.html).toContain("Prepared by");
    expect(doc.html).toContain("Ravi M");
    expect(doc.html).toContain('class="callout disclaimer"');
    expect(doc.html).toContain("not a technical specification, prototype, or fixed quote");
    expect(doc.html).toContain('class="bp-grid"');
    expect((doc.html.match(/class="bp-item"/g) ?? []).length).toBe(4);
    expect(doc.html).toContain('class="kcab"'); // Keep / Connect / Automate / Build glyph on each cell
    expect(doc.html).not.toMatch(/class="cover/);
    expect(doc.html).not.toContain('class="toc"');
    expect(doc.html).not.toContain("Sign-off and acknowledgement");
    expect(doc.html).not.toContain("Terms and conditions");
    expect(doc.html).toMatch(/@page\{size:Letter\}/);
  });
});

describe("Blueprint DOCX (one section, letterhead, no appendix)", () => {
  it("renders the same content in Word without cover, contents, sign-off or legal appendix", async () => {
    const view = renderClientView({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: clientBlocks() });
    const r = await renderDocx({
      view,
      kind: "blueprint",
      documentNumber: meta.documentNumber,
      clientName: meta.clientName,
      preparedBy: meta.preparedBy,
      generatedAt: "24 Nov 2026, 10:00 UTC",
      generatedBy: "Ravi M",
      revisions: [],
      signatories: [],
      kit: { version: 3, companyName: "Example Co", website: "https://example.com", email: "", phone: "", location: "New York, NY, USA", legalTitle: "Terms and conditions", legal: [{ heading: "1. Services", paragraphs: ["X"] }], legalReviewPending: false },
      options: { pageSize: "letter" },
    });
    const files = zipText(r.bytes);
    const xml = files.get("word/document.xml") ?? "";
    expect(xml).toContain("DOC-BP-BWY");
    expect(xml).toContain("Ravi M");
    expect(xml).toContain("not a technical specification, prototype, or fixed quote");
    expect(xml).not.toContain("Terms and conditions");
    expect(xml).not.toContain("Document control");
    expect((xml.match(/<w:sectPr/g) ?? []).length).toBe(1);
    expect(xml).toContain('w:w="12240"'); // US Letter width in twips
    expect(r.estimatedPages).toBe(1);
  });
});

describe.skipIf(!existsSync(CHROME))("Blueprint PDF in Chrome", () => {
  afterAll(async () => {
    const { closeRenderer } = await import("@/modules/render/pdf");
    await closeRenderer();
  });

  it("fits the Bluewater Blueprint on one US Letter page at the house size", async () => {
    const { renderDocumentPdf } = await import("@/modules/render/document-pdf");
    const { renderBlueprintOnePage } = await import("@/modules/exports/render");
    const { inspectPdf } = await import("@/modules/render/pdf-inspect");
    const r = await renderBlueprintOnePage(async (scale) => {
      const doc = await pdfDoc(scale);
      return { doc, pdf: await renderDocumentPdf(doc.html, { engine: "auto", pageSize: doc.pageSize }) };
    });
    expect(r.pdf.pages).toBe(1);
    expect(r.scale).toBe(1);
    const f = inspectPdf(r.pdf.bytes);
    expect(Math.abs(f.pageBoxes[0].width - 612) <= 1 && Math.abs(f.pageBoxes[0].height - 792) <= 1).toBe(true);
    expect(f.type3Fonts).toBe(0);
  }, 90_000);

  it("shrinks an over-long Blueprint to fit, and refuses one that cannot fit", async () => {
    const { renderDocumentPdf } = await import("@/modules/render/document-pdf");
    const { renderBlueprintOnePage, BlueprintTooLongError } = await import("@/modules/exports/render");
    const long = (n: number): BlueprintOutput => ({ ...bp(), situation: `${bp().situation} ${"The office re-types every job sheet at the end of the week. ".repeat(n)}` });
    const tight = await renderBlueprintOnePage(async (scale) => {
      const doc = await pdfDoc(scale, long(6));
      return { doc, pdf: await renderDocumentPdf(doc.html, { engine: "chrome", pageSize: doc.pageSize }) };
    });
    expect(tight.pdf.pages).toBe(1);
    expect(BLUEPRINT_FIT_SCALES).toContain(tight.scale);
    await expect(
      renderBlueprintOnePage(async (scale) => {
        const doc = await pdfDoc(scale, long(80));
        return { doc, pdf: await renderDocumentPdf(doc.html, { engine: "chrome", pageSize: doc.pageSize }) };
      }),
    ).rejects.toBeInstanceOf(BlueprintTooLongError);
  }, 120_000);
});

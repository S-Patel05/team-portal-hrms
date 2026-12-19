/**
 * Render engine at the kit standard (PDF-PIPELINE §2-§6, BUILD-CONTRACT §11), with Chrome.
 * Skipped when Chrome is not installed (CHROME_PATH or the macOS default).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { renderDocumentPdf, DocumentRenderError } from "./document-pdf";
import { renderPdf, closeRenderer } from "./pdf";
import { inspectPdf } from "./pdf-inspect";
import { printFontFaceCss } from "./assets";
import { documentHtml, html } from "./html";
import { PRINT_FONTS } from "./print-fonts";
import { buildPdfDocument } from "@/modules/exports/pdf/template";
import { extractRenderedPdfText } from "@/modules/exports/pdf-text";
import { renderClientView } from "@/modules/specs/model/export";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import type { ExportDocMeta, KitSummary } from "@/modules/exports/model";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PRINT_CSS = readFileSync(path.join(process.cwd(), "src", "modules", "exports", "pdf", "print.css"), "utf8");
const OUR_FONTS = new Set(PRINT_FONTS.map((f) => `${f.docxFamily.replace(/ /g, "")}-Regular`));

const meta: ExportDocMeta = {
  kind: "spec",
  documentId: "00000000-0000-7000-8000-000000000001",
  documentNumber: "DOC-SRS-TABL",
  title: "TableTop v2 Restaurant System",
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
  contentHash: "c".repeat(64),
  preparedBy: { name: "Aisha Bello", role: "Example Co" },
  revisions: [{ version: "v1", date: "31 Oct 2026", state: "Saved", change: "First draft", changeRequest: "None", author: "Aisha Bello" }],
  reviewers: [],
};

const kit = (pageSize: "letter" | "a4"): KitSummary => ({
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
  legal: [{ heading: "1. Services", paragraphs: ["Example Co provides services under a signed agreement."] }],
});

async function coreClientPdf(pageSize: "letter" | "a4") {
  const view = renderClientView({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: restaurantSpecV1().blocks });
  return buildPdfDocument({
    meta,
    blocks: view.blocks,
    audience: "client",
    kit: kit(pageSize),
    assets: { logoLight: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=", logoDark: null, letterhead: null, signature: null, seal: null },
    commercial: null,
    fontCss: await printFontFaceCss(),
    printCss: PRINT_CSS,
    images: new Map(),
    generatedAt: new Date("2026-11-24T10:00:00Z"),
    generatedBy: "Tobias Brandt",
  });
}

describe.skipIf(!existsSync(CHROME))("renderDocumentPdf (kit engine) on the seeded TABL spec", () => {
  afterAll(() => closeRenderer());

  for (const engine of ["pagedjs", "chrome"] as const) {
    it(`${engine}: TOC verified against the PDF, Letter pages, static fonts only, tagged with bookmarks`, async () => {
      const doc = await coreClientPdf("letter");
      const r = await renderDocumentPdf(doc.html, { engine, pageSize: doc.pageSize }); // throws on any TOC/page-size mismatch
      const f = inspectPdf(r.bytes);
      expect(r.engine).toBe(engine);
      expect(r.pages).toBeGreaterThan(15);
      expect(r.toc.length).toBe(doc.tocEntries);
      expect(r.toc.every((t) => t.page > 2 && t.page === f.dests.get(t.id))).toBe(true);
      expect(f.pageBoxes.every((b) => b.width === 612 && b.height === 792)).toBe(true);
      expect(f.type3Fonts).toBe(0);
      expect(f.nonEmbeddedFonts).toEqual([]);
      expect(f.embeddedFonts.every((n) => OUR_FONTS.has(n))).toBe(true);
      expect(f.tagged).toBe(true);
      expect(f.outlineCount).toBeGreaterThan(15);
      if (engine === "pagedjs") expect(r.blankPages).toEqual([]);
      const text = extractRenderedPdfText(r.bytes);
      expect(text).toContain("ASM-001");
      expect(text).not.toMatch(/Commercial terms|Document details/);
    }, 90_000);
  }

  it("the kit's A4 option produces A4 pages; a size the document does not have is refused", async () => {
    const a4 = await coreClientPdf("a4");
    const r = await renderDocumentPdf(a4.html, { pageSize: "a4" });
    expect(inspectPdf(r.bytes).pageBoxes.every((b) => Math.abs(b.width - 595) < 1 && Math.abs(b.height - 842) < 1)).toBe(true);
    const letter = await coreClientPdf("letter");
    await expect(renderDocumentPdf(letter.html, { engine: "chrome", pageSize: "a4" })).rejects.toBeInstanceOf(DocumentRenderError);
  }, 90_000);

  it("Paged.js runs via page.evaluate, so the document's CSP still blocks the document's own scripts", async () => {
    const doc = documentHtml({
      title: "CSP",
      css: "@page{size:Letter;margin:20mm}",
      body: html`<h1 id="x">Heading</h1><p>Body text</p>`,
    }).replace("</body>", `<script>document.body.insertAdjacentHTML("beforeend", "<p>INJECTED-SCRIPT-RAN</p>")</script></body>`);
    const r = await renderDocumentPdf(doc, { engine: "pagedjs", pageSize: "letter" });
    const text = extractRenderedPdfText(r.bytes);
    expect(text).toContain("Body text");
    expect(text).not.toContain("INJECTED-SCRIPT-RAN");
    // positive control: without the CSP meta the same script does run, so the assertion above is not vacuous
    const open = await renderDocumentPdf(doc.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ""), { engine: "pagedjs", pageSize: "letter" });
    expect(extractRenderedPdfText(open.bytes)).toContain("INJECTED-SCRIPT-RAN");
  }, 60_000);

  it("Paged.js repeats a long table's header row on every continuation page (kit handler)", async () => {
    const rows = Array.from({ length: 140 }, (_, i) => html`<tr><td>Row ${i + 1}</td><td>Value for row ${i + 1}</td></tr>`);
    const doc = documentHtml({
      title: "Table",
      css: "@page{size:Letter;margin:20mm} table{width:100%;table-layout:fixed;border-collapse:collapse} thead{display:table-header-group} tr{break-inside:avoid}",
      body: html`<table><colgroup><col style="width:40%"><col style="width:60%"></colgroup><thead><tr><th>HEADERLABELX</th><th>Value</th></tr></thead><tbody>${rows}</tbody></table>`,
    });
    const r = await renderDocumentPdf(doc, { engine: "pagedjs", pageSize: "letter" });
    expect(r.pages).toBeGreaterThan(2);
    const repeats = (bytes: Buffer) => extractRenderedPdfText(bytes).split("HEADERLABELX").length - 1;
    expect(repeats(r.bytes)).toBe(r.pages);
    // control: Paged.js without the kit handlers does not repeat it (PDF-PIPELINE §2)
    const bare = await renderDocumentPdf(doc, { engine: "pagedjs", pageSize: "letter", pagedHandlers: false });
    expect(repeats(bare.bytes)).toBeLessThan(bare.pages);
  }, 60_000);
});

describe.skipIf(!existsSync(CHROME))("renderPdf (payslip path)", () => {
  afterAll(() => closeRenderer());

  it("renders one A4 page with the static print fonts (no Type 3)", async () => {
    const doc = documentHtml({
      title: "Slip",
      css: `${await printFontFaceCss()} @page{size:A4;margin:12mm} body{font-family:"Geist"} h1{font-family:"Bricolage Grotesque";font-weight:650} .net{font-weight:600}`,
      body: html`<h1>Salary slip</h1><p>Rohan Mehta</p><p class="net">Net pay PKR 250,000</p>`,
    });
    const r = await renderPdf(doc, { title: "Slip", format: "A4" });
    const f = inspectPdf(r.bytes);
    expect(f.pages).toBe(1);
    expect(Math.abs(f.pageBoxes[0].width - 595) < 1 && Math.abs(f.pageBoxes[0].height - 842) < 1).toBe(true);
    expect(f.type3Fonts).toBe(0);
    expect(f.embeddedFonts.every((n) => OUR_FONTS.has(n))).toBe(true);
  }, 60_000);
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DOCX_TYPE,
  ExtractionRefusedError,
  PDF_LIMITS,
  XLSX_TYPE,
  assessTextLayer,
  extractPdfText,
  extractText,
  scanPdfStreams,
  scanZip,
} from "@/modules/engine/extract";
import { checkDigestQuotes, markDigestQuotesUnverifiable } from "@/modules/engine/quotes";
import { bombPdf, buildZip, textPdf, unmappedFontPdf } from "../helpers/pdf-fixtures";

/**
 * Source extraction against real-world and hostile files: Chrome-printed PDFs (Type0 /
 * Identity-H fonts with ToUnicode CMaps), fonts with no Unicode mapping, and compression bombs
 * in PDFs and Office ZIP containers. All limits are enforced before any parser allocates.
 */

const CHROME_PDF = readFileSync(path.resolve(__dirname, "../fixtures/pdf/chrome-brief.pdf"));
const SENTENCE = "The dock manager must approve every fuel order above 500 gallons before the pump is unlocked.";

describe("PDF text layer (real extractor)", () => {
  it("reads a Chrome-printed PDF as text, not glyph ids, so verbatim quotes verify", async () => {
    const ex = await extractPdfText(CHROME_PDF);
    expect(ex.meta.textLayer).toBe("reliable");
    expect(ex.text).toContain("Harbor Fuel Dock Brief");
    expect(ex.text).toContain(SENTENCE);
    expect(ex.text).not.toMatch(/7KHGRFN|\+DUERU/);
    const digest = checkDigestQuotes({ facts: [{ quote: SENTENCE }, { quote: "Invoices must sync to QuickBooks Online every night." }] }, ex.text);
    expect(digest.facts.map((f) => f.quoteCheck)).toEqual(["exact", "exact"]);
  });

  it("stores no text (and says why) when the fonts do not map to readable characters", async () => {
    const ex = await extractPdfText(unmappedFontPdf());
    expect(ex.text).toBe("");
    expect(ex.meta.textLayer).toBe("unreliable");
    expect(ex.meta.warnings?.join(" ")).toMatch(/no reliable text layer/);
  });

  it("marks reader quotes unverifiable, not failed, when a source has no text layer", () => {
    const d = markDigestQuotesUnverifiable({ summary: "s", facts: [{ quote: "anything the reader saw" }] });
    expect(d.facts[0].quoteCheck).toBe("unverifiable");
  });

  it("tells readable text from shifted glyph ids", () => {
    expect(assessTextLayer(`${SENTENCE} Invoices must sync to QuickBooks Online every night.`).reliable).toBe(true);
    expect(assessTextLayer("+DUERU)XHO'RFN%ULHI\n7KHGRFNPDQDJHUPXVWDSSURYHHYHU\\IXHORUGHUDERYHJDOORQVEHIRUHWKHSXPSLVXQORFNHG").reliable).toBe(false);
    expect(assessTextLayer("Hi").reliable).toBe(false);
    // Non-Latin scripts are not judged by Latin vowels.
    expect(assessTextLayer("صارف کو ہر آرڈر کی منظوری دینی ہوگی اور رسید محفوظ کرنی ہوگی تاکہ حساب درست رہے").reliable).toBe(true);
    expect(assessTextLayer("码头经理必须在加油泵解锁之前批准每一笔超过五百加仑的燃油订单，发票每晚同步到会计系统。").reliable).toBe(true);
    expect(assessTextLayer("Invoice 2026-114  Qty 12  Unit 49.00  Total 588.00  Tax 47.04  Due 635.04  Paid 0.00").reliable).toBe(true);
  });

  it("flags a scanned PDF (no text operators) as having no text layer", async () => {
    const ex = await extractPdfText(textPdf("q 612 0 0 792 0 0 cm Q"));
    expect(ex.text).toBe("");
    expect(ex.meta.textLayer).toBe("missing");
    expect(ex.meta.warnings?.[0]).toMatch(/scanned PDF/);
  });
});

describe("decompression limits (no bombs in the shared worker)", () => {
  it("refuses a PDF whose content stream inflates past the per-stream limit, without inflating it all", async () => {
    const pdf = bombPdf(200); // ~200 KB on disk, 200 MiB inflated
    expect(pdf.length).toBeLessThan(1024 * 1024);
    const before = process.memoryUsage().arrayBuffers;
    const scan = scanPdfStreams(pdf);
    expect(scan.ok).toBe(false);
    if (!scan.ok) expect(scan.reason).toMatch(/size limit/);
    // The scan never holds more than one stream's limit.
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(PDF_LIMITS.maxStreamBytes * 2);
    const ex = await extractPdfText(pdf);
    expect(ex.text).toBe("");
    expect(ex.meta.textLayer).toBe("unreliable");
    expect(ex.meta.warnings?.join(" ")).toMatch(/size limit/);
  });

  it("bounds image-labelled streams by their declared size (a bomb cannot hide as an image)", () => {
    const scan = scanPdfStreams(bombPdf(8, { labelAsImage: true }));
    expect(scan.ok).toBe(false);
  });

  it("bounds the whole document, not just each stream", () => {
    const small = { ...PDF_LIMITS, maxTotalBytes: 4 * 1024 * 1024 };
    expect(scanPdfStreams(bombPdf(6), small).ok).toBe(false);
    expect(scanPdfStreams(textPdf("BT /F1 12 Tf (ok) Tj ET"), small).ok).toBe(true);
  });

  it("counts every stream of a normal PDF (the endstream keyword is not a new stream)", () => {
    const scan = scanPdfStreams(CHROME_PDF);
    expect(scan.ok).toBe(true);
    if (scan.ok) expect(scan.streams).toBeGreaterThan(2);
  });

  it("refuses a DOCX/XLSX zip bomb before mammoth or read-excel-file inflate it", async () => {
    const zeros = Buffer.alloc(80 * 1024 * 1024);
    const bomb = buildZip([
      { name: "[Content_Types].xml", data: Buffer.from("<Types/>") },
      { name: "word/document.xml", data: zeros },
    ]);
    expect(bomb.length).toBeLessThan(200 * 1024);
    const scan = scanZip(bomb);
    expect(scan.ok).toBe(false);
    if (!scan.ok) expect(scan.reason).toMatch(/possible ZIP bomb|size limit/);
    await expect(extractText(bomb, DOCX_TYPE, "brief.docx")).rejects.toBeInstanceOf(ExtractionRefusedError);
    await expect(extractText(bomb, XLSX_TYPE, "sheet.xlsx")).rejects.toThrow(/cannot be read safely/);
  });

  it("catches a zip entry that lies about its uncompressed size", () => {
    const lying = buildZip([{ name: "word/document.xml", data: Buffer.alloc(2 * 1024 * 1024, 0x41), declaredSize: 1000 }]);
    const scan = scanZip(lying);
    expect(scan.ok).toBe(false);
    if (!scan.ok) expect(scan.reason).toMatch(/declared size/);
  });

  it("caps the total across entries (overlapping-entry bombs)", () => {
    const part = Buffer.from("<w:t>Invoices must sync nightly.</w:t>".repeat(20_000));
    const many = buildZip(Array.from({ length: 30 }, (_, i) => ({ name: `word/part${i}.xml`, data: part })));
    expect(scanZip(many, { maxEntries: 5000, maxEntryBytes: 64 << 20, maxTotalBytes: 10 << 20, maxRatio: 1000, ratioFloorBytes: 1 << 20 }).ok).toBe(false);
    expect(scanZip(many).ok).toBe(true);
  });
});

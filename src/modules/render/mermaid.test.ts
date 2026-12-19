/**
 * Mermaid diagrams drawn in headless Chrome (DOC-STYLE B5): SVG for the PDF and the web reader, PNG for DOCX,
 * the source panel when Mermaid cannot draw. Skipped when Chrome is not installed.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { drawMermaid } from "./mermaid";
import { closeRenderer } from "./pdf";
import { renderDocumentPdf } from "./document-pdf";
import { printFontFaceCss } from "./assets";
import { diagramHash, normalizeDiagramSource } from "./diagram-cache";
import { buildPdfDocument } from "@/modules/exports/pdf/template";
import { extractRenderedPdfText } from "@/modules/exports/pdf-text";
import type { Block } from "@/modules/specs/model/blocks";
import type { ExportDocMeta, KitSummary } from "@/modules/exports/model";

const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const hasChrome = existsSync(CHROME);

const FLOW = "flowchart LR\n  A[Order received] --> B{Credit ok?}\n  B -->|yes| C[Ship order]\n  B -->|no| D[Hold for review]";
const SEQUENCE = "sequenceDiagram\n  participant Cashier\n  participant Kitchen\n  Cashier->>Kitchen: Send ticket <script>alert(1)</script>\n  Kitchen-->>Cashier: Ready";

afterAll(async () => {
  await closeRenderer();
});

describe("diagram cache key", () => {
  it("ignores line endings and trailing spaces, but not content", () => {
    expect(normalizeDiagramSource("flowchart LR\r\n  A --> B   \r\n")).toBe("flowchart LR\n  A --> B");
    expect(diagramHash("flowchart LR\r\n  A --> B  ")).toBe(diagramHash("flowchart LR\n  A --> B"));
    expect(diagramHash("flowchart LR\n  A --> B")).not.toBe(diagramHash("flowchart LR\n  A --> C"));
  });
});

describe.runIf(hasChrome)("drawMermaid (Chrome)", () => {
  it("draws SVG with real text labels and a PNG rendition; strict mode keeps markup out of labels", async () => {
    const out = await drawMermaid([
      { id: "kwd-flow", source: FLOW },
      { id: "kwd-seq", source: SEQUENCE },
    ]);
    const flow = out.get("kwd-flow")!;
    expect(flow.error).toBeNull();
    expect(flow.svg).toMatch(/^<svg width="\d+" height="\d+"/);
    const textOf = (svg: string) => svg.replace(/<[^>]+>/g, "");
    expect(textOf(flow.svg!)).toContain("Order received");
    expect(textOf(flow.svg!)).toContain("Hold for review");
    expect(flow.svg).not.toContain("foreignObject");
    expect(flow.svg).toContain("Geist");
    expect(flow.width).toBeGreaterThan(100);
    expect(flow.png!.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // 2x device pixels: the PNG is at least twice the CSS width
    expect(flow.png!.readUInt32BE(16)).toBeGreaterThanOrEqual(flow.width! * 2);

    const seq = out.get("kwd-seq")!;
    expect(seq.svg).toBeTruthy();
    expect(seq.svg).not.toMatch(/<script/i);
  }, 60_000);

  it("reports a source Mermaid cannot parse instead of throwing, and keeps drawing the rest", async () => {
    const out = await drawMermaid([
      { id: "kwd-bad", source: "flowchart LR\n  A -- > >" },
      { id: "kwd-ok", source: "flowchart TD\n  A --> B" },
    ]);
    expect(out.get("kwd-bad")).toMatchObject({ svg: null, png: null });
    expect(out.get("kwd-bad")!.error).toMatch(/Parse error|error/i);
    expect(out.get("kwd-ok")!.svg).toBeTruthy();
  }, 60_000);

  it("a drawn diagram prints inline in the PDF with the embedded fonts, its labels extractable (canary-visible)", async () => {
    const drawn = (await drawMermaid([{ id: "kwd-pdf", source: FLOW }])).get("kwd-pdf")!;
    const blocks: Block[] = [
      { id: "h-1", parentId: null, visibility: "all", type: "heading", level: 1, text: "System overview", role: "none", classification: null },
      { id: "d-1", parentId: null, visibility: "all", type: "diagram", kind: "mermaid", source: FLOW, caption: "Order flow" },
      { id: "d-2", parentId: null, visibility: "all", type: "diagram", kind: "mermaid", source: "not mermaid at all", caption: "Broken" },
    ];
    const meta: ExportDocMeta = {
      kind: "spec",
      documentId: "d",
      documentNumber: "DOC-SRS-TABL",
      title: "Diagram test",
      projectId: "p",
      projectName: "TABL",
      projectCode: "SH-TABL",
      clientName: "Saffron House",
      clientSignatory: null,
      versionId: "v",
      versionLabel: "v1",
      versionState: "saved",
      baselineNo: null,
      baselinedAt: null,
      baselinedOn: null,
      timeZone: "America/New_York",
      approvedByName: null,
      contentHash: "f".repeat(64),
      preparedBy: { name: "Ravi M", role: "Example Co" },
      revisions: [],
      reviewers: [],
    };
    const kit: KitSummary = {
      kitId: "k",
      version: 1,
      companyName: "Example Co",
      legalEntityName: "",
      website: "",
      email: "",
      phone: "",
      location: "",
      signatoryName: "Morgan Hale",
      signatoryTitle: "Founder",
      footerNote: "",
      pageSize: "letter",
      timeZone: "America/New_York",
      legalTitle: "Terms",
      legal: [],
    };
    const doc = buildPdfDocument({
      meta,
      blocks,
      audience: "internal",
      kit,
      assets: { logoLight: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", logoDark: null, letterhead: null, signature: null, seal: null },
      commercial: null,
      fontCss: await printFontFaceCss(),
      printCss: readFileSync(path.join(process.cwd(), "src", "modules", "exports", "pdf", "print.css"), "utf8"),
      images: new Map(),
      generatedAt: new Date("2026-11-24T12:00:00Z"),
      generatedBy: "Ravi M",
      diagramSvgs: new Map([["d-1", drawn.svg!]]),
    });
    expect(doc.html).toContain('<div class="diagram-svg" role="img" aria-label="Order flow"><svg');
    expect(doc.html).toContain("Figure 2. Broken (diagram source; not drawn in this copy)");
    const pdf = await renderDocumentPdf(doc.html, { engine: "chrome", pageSize: "letter" });
    const text = extractRenderedPdfText(pdf.bytes);
    expect(text.replace(/\s+/g, " ")).toMatch(/Hold ?for ?review/);
    expect(pdf.facts?.type3Fonts).toBe(0);
  }, 120_000);
});

import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { BLOCK_TYPES, type Block } from "@/modules/specs/model/blocks";
import { renderClientView, type SpecDoc } from "@/modules/specs/model/export";
import { renderDocx } from "./render-docx";
import type { DocxRenderInput, RasterImage } from "./types";
import { readZip, zipText } from "./zip-read";

// ---------------------------------------------------------------- fixtures

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** Solid-colour PNG, no dependencies. */
function png(w: number, h: number): RasterImage {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x88);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const data = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return { data, type: "png" };
}

const base = { parentId: null, visibility: "all" as const };
const prov = { kind: "inferred" as const, note: "From the walkthrough" };
const FILE_ID = "0193a6c2-7f00-7000-8000-000000000001";

/** One block of every type (the exhaustiveness fixture). */
function allBlocks(): Block[] {
  return [
    { ...base, id: "h1-000001", type: "heading", level: 1, text: "Scope", role: "scope", classification: null },
    { ...base, id: "p-0000001", type: "paragraph", content: [{ text: "Plain " }, { text: "bold", marks: ["bold"] }, { text: " link", href: "https://example.com" }] },
    { ...base, id: "l-0000001", type: "list", style: "ordered", items: [[{ text: "One" }], [{ text: "Two" }]] },
    { ...base, id: "t-0000001", type: "table", caption: "Milestones", headerRow: true, rows: [["A", "B"], ["1", "2"]] },
    { ...base, id: "c-0000001", type: "callout", tone: "warning", content: [{ text: "Careful" }] },
    { ...base, id: "r-0000001", type: "requirement", reqKey: "REQ-POS-001", title: "Orders", priority: "must", status: "active", classification: "build", provenance: prov, traces: [], statement: "The POS takes orders.", rationale: "Core flow" },
    {
      ...base,
      id: "u-0000001",
      type: "user_story",
      reqKey: "US-POS-001",
      title: "Send to kitchen",
      priority: "must",
      status: "active",
      classification: null,
      provenance: { kind: "client_stated", quote: "We lose tickets", sourceRef: "Call 1" },
      traces: ["REQ-POS-001"],
      asA: "waiter",
      iWant: "to send the order",
      soThat: "the kitchen starts",
      acceptanceCriteria: [{ id: "ac-000001", kind: "happy", given: "an order", when: "I tap Send", then: "the KDS shows it" }],
    },
    { ...base, id: "n-0000001", type: "nfr", reqKey: "NFR-POS-001", title: "Fast", priority: "should", status: "withdrawn", classification: null, provenance: prov, traces: [], category: "performance", statement: "Fast", metric: "p95", threshold: "≤ 120 ms", condition: "LAN", method: "k6" },
    { ...base, id: "g-0000001", type: "glossary_term", term: "KDS", definition: "Kitchen display" },
    { ...base, id: "a-0000001", type: "assumption", text: "One branch", owner: "Client", validateBy: "Week 2", acknowledged: true },
    { ...base, id: "k-0000001", type: "risk", text: "Late data", likelihood: "high", impact: "medium", mitigation: "Template", owner: "PM" },
    { ...base, id: "q-0000001", type: "open_question", text: "Service charge?", area: "POS", owner: "Owner", blocking: true, status: "open", answer: "", whyItMatters: "Totals" },
    { ...base, id: "i-0000001", type: "image", fileId: FILE_ID, alt: "Screen", caption: "Order screen" },
    { ...base, id: "d-0000001", type: "diagram", kind: "mermaid", source: "flowchart LR\n  A --> B", caption: "Flow" },
    { ...base, id: "x-0000001", type: "pricing_ref", optionId: "secret-option-42", label: "Engagement price TOPSECRET" },
    { ...base, id: "b-0000001", type: "page_break" },
  ];
}

function doc(blocks: Block[], state = "baselined"): SpecDoc {
  return { documentId: "d1", title: "Test spec", projectName: "Proj", versionLabel: "v2", state, contentHash: "a".repeat(64), blocks };
}

function input(view: DocxRenderInput["view"], extra: Partial<DocxRenderInput> = {}): DocxRenderInput {
  return {
    view,
    kind: "spec",
    documentNumber: "DOC-SPEC-0001",
    clientName: "Client Co",
    preparedBy: { name: "Morgan Hale", role: "Founder" },
    generatedAt: "24 Nov 2026, 09:00 EST",
    generatedBy: "Morgan Hale",
    revisions: [{ version: "v1", date: "1 Nov 2026", author: "Morgan", summary: "Draft" }],
    signatories: [
      { organisation: "Example Co", name: "Morgan Hale", role: "Founder" },
      { organisation: "Client Co", name: "Jane Doe", role: "Owner" },
    ],
    kit: {
      version: 2,
      companyName: "Example Co",
      website: "https://example.com",
      email: "info@example.com",
      phone: "+1 (555) 010-0100",
      location: "New York, NY, USA",
      logo: png(400, 80),
      signature: png(300, 100),
      stamp: png(200, 200),
      legalTitle: "Terms and conditions",
      legal: [{ heading: "1. Services", paragraphs: ["We build software."] }],
      legalReviewPending: true,
    },
    resolveImage: async (id) => (id === FILE_ID ? png(1200, 700) : null),
    ...extra,
  };
}

const allXml = (m: Map<string, string>) => [...m.values()].join("\n");

// ---------------------------------------------------------------- tests

describe("renderDocx", () => {
  it("renders every block type (exhaustive fixture)", async () => {
    const types = new Set(allBlocks().map((b) => b.type));
    expect([...types].sort()).toEqual([...BLOCK_TYPES].sort());
    const r = await renderDocx(input(asAudienceView("manager", doc(allBlocks()))));
    expect(r.bytes.length).toBeGreaterThan(5000);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("never emits pricing_ref content, even for a manager view that contains it (PROP-04)", async () => {
    const r = await renderDocx(input(asAudienceView("manager", doc(allBlocks()))));
    expect(r.omittedBlockIds).toEqual(["x-0000001"]);
    const xml = allXml(zipText(r.bytes));
    expect(xml).not.toContain("secret-option-42");
    expect(xml).not.toContain("TOPSECRET");
  });

  it("client view drops pricing and internal blocks before rendering", async () => {
    const blocks = [...allBlocks(), { ...base, id: "p-intern01", visibility: "internal" as const, type: "paragraph" as const, content: [{ text: "INTERNAL-NOTE-ONLY" }] }];
    const r = await renderDocx(input(renderClientView(doc(blocks))));
    const xml = allXml(zipText(r.bytes));
    expect(xml).not.toContain("INTERNAL-NOTE-ONLY");
    expect(xml).not.toContain("TOPSECRET");
    expect(r.omittedBlockIds).toEqual([]);
  });

  it("writes the controlled-copy header, page X of Y footer, TOC field and repeating table headers", async () => {
    const r = await renderDocx(input(renderClientView(doc(allBlocks()))));
    const files = zipText(r.bytes);
    const headers = [...files].filter(([n]) => /^word\/header\d*\.xml$/.test(n)).map(([, x]) => x).join("");
    const footers = [...files].filter(([n]) => /^word\/footer\d*\.xml$/.test(n)).map(([, x]) => x).join("");
    expect(headers).toContain("Controlled copy · v2 · aaaaaaaaaaaa");
    expect(footers).toMatch(/PAGE/);
    expect(footers).toMatch(/SECTIONPAGES/);
    const body = files.get("word/document.xml")!;
    expect(body).toMatch(/TOC \\h \\o &quot;1-2&quot;/);
    expect(body).toContain("<w:tblHeader");
    expect(body).toContain("REQ-POS-001");
    expect(body).toContain("Given");
    expect(files.get("docProps/custom.xml")).toContain("Content Hash");
    expect(files.get("word/settings.xml")).toContain('w:edit="readOnly"'); // baselined + exact TOC
    expect(r.tocExact).toBe(true);
  });

  it("has no ZIP folder entries and embeds images", async () => {
    const r = await renderDocx(input(renderClientView(doc(allBlocks()))));
    const names = readZip(r.bytes).map((e) => e.name);
    expect(names.some((n) => n.endsWith("/"))).toBe(false);
    expect(names.filter((n) => n.startsWith("word/media/")).length).toBeGreaterThanOrEqual(4); // logo, signature, stamp, image
  });

  it("uses the diagram raster when provided and the Mermaid source fallback otherwise", async () => {
    const withRaster = await renderDocx(input(renderClientView(doc(allBlocks())), { renderDiagram: async () => png(800, 400) }));
    expect(allXml(zipText(withRaster.bytes))).not.toContain("Diagram source (Mermaid)");
    const fallback = await renderDocx(input(renderClientView(doc(allBlocks()))));
    expect(allXml(zipText(fallback.bytes))).toContain("Diagram source (Mermaid)");
  });

  it("marks drafts and does not lock them", async () => {
    const r = await renderDocx(input(renderClientView(doc(allBlocks(), "draft"))));
    const files = zipText(r.bytes);
    const headers = [...files].filter(([n]) => n.startsWith("word/header")).map(([, x]) => x).join("");
    expect(headers).toContain("DRAFT");
    expect(files.get("word/settings.xml")).not.toContain("documentProtection");
  });

  it("refuses brand font mode without font files", async () => {
    await expect(renderDocx(input(renderClientView(doc(allBlocks())), { options: { fontMode: "brand" } }))).rejects.toThrow(/brandFonts/);
  });

  it("refuses an unminted (raw) document", async () => {
    await expect(renderDocx(input(doc(allBlocks()) as never))).rejects.toThrow(/audience view/);
  });
});

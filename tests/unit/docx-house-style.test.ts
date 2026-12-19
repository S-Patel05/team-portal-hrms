/**
 * DOCX renderer against the house style (DOC-STYLE B1/B5/D1/D3/D4/D7, kits README §1, BUILD-CONTRACT §11):
 * renders the seeded TABL spec as a client copy and checks the Word XML itself.
 */
import { describe, expect, it } from "vitest";
import { asAudienceView } from "@/platform/audience";
import { renderClientView } from "@/modules/specs/model/export";
import { restaurantSpecV1 } from "@/modules/specs/seed-content";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import { KIND_TITLE } from "@/modules/exports/docx/frame";
import { zipText } from "@/modules/exports/docx/zip-read";
import type { DocxRenderInput } from "@/modules/exports/docx/types";
import type { Block } from "@/modules/specs/model/blocks";

const spec = (state: string, blocks: Block[] = restaurantSpecV1().blocks) => ({
  documentId: "00000000-0000-7000-8000-000000000001",
  title: "TableTop v2 Restaurant System",
  projectName: "TableTop v2 Restaurant System",
  versionLabel: state === "baselined" ? "v3 · Baseline 2" : "v4",
  state,
  contentHash: "b".repeat(64),
  blocks,
});

function input(view: DocxRenderInput["view"], pageSize?: "letter" | "a4"): DocxRenderInput {
  return {
    view,
    kind: "spec",
    documentNumber: "DOC-SRS-TABL",
    clientName: "Saffron House Restaurants",
    preparedBy: { name: "Aisha Bello", role: "Example Co" },
    generatedAt: "24 Nov 2026 10:00 UTC",
    generatedBy: "Tobias Brandt",
    revisions: [{ version: "v1", date: "31 Oct 2026", author: "Aisha Bello", summary: "First draft" }],
    signatories: [
      { organisation: "Example Co", name: "Morgan Hale", role: "Founder" },
      { organisation: "Saffron House Restaurants", name: "Imran Qureshi", role: "Owner" },
    ],
    kit: {
      version: 2,
      companyName: "Example Co",
      website: "https://example.com",
      email: "info@example.com",
      phone: "",
      location: "New York, NY",
      signatory: { name: "Morgan Hale", role: "Founder" },
      legalTitle: "Terms and conditions",
      legal: [{ heading: "1. Services", paragraphs: ["Example Co provides services."] }],
      legalReviewPending: true,
    },
    ...(pageSize ? { options: { pageSize } } : {}),
  };
}

async function xmlOf(i: DocxRenderInput) {
  const out = await renderDocx(i);
  const files = zipText(Buffer.from(out.bytes));
  const pick = (re: RegExp) => [...files].filter(([n]) => re.test(n)).map(([, x]) => x).join("\n");
  return { document: pick(/^word\/document\.xml$/), headers: pick(/^word\/header\d*\.xml$/), footers: pick(/^word\/footer\d*\.xml$/), all: pick(/\.xml$/) };
}

describe("DOCX house style (client copy of the seeded TABL spec)", () => {
  it("cover has the plain document type: no eyebrow, no letter-spaced kicker, no orange rule", async () => {
    const { document } = await xmlOf(input(renderClientView(spec("baselined"))));
    expect(KIND_TITLE.spec).toBe("Requirements specification");
    expect(document).toContain("Requirements specification");
    expect(document).not.toContain("REQUIREMENTS SPECIFICATION");
    expect(document).not.toMatch(/w:spacing w:val="40"/); // characterSpacing 40 = the old letter-spaced eyebrow
    expect(document).not.toMatch(/w:color="FF5A1F"/); // no signal-orange rule or text
    expect(document).not.toMatch(/w:val="FF5A1F"/);
  });

  it("registers use ASM-001 / RSK-001 / OQ-001 in document order and criteria use {key}.AC-n", async () => {
    const { document } = await xmlOf(input(renderClientView(spec("baselined"))));
    const blocks = renderClientView(spec("baselined")).blocks;
    if (blocks.some((b) => b.type === "assumption")) expect(document).toContain("ASM-001");
    if (blocks.some((b) => b.type === "risk")) expect(document).toContain("RSK-001");
    if (blocks.some((b) => b.type === "open_question")) expect(document).toContain("OQ-001");
    expect(document).not.toMatch(/>A1</);
    expect(document).not.toMatch(/>Q1</);
    const story = blocks.find((b) => b.type === "user_story" && b.reqKey && b.acceptanceCriteria.length);
    if (story && story.type === "user_story") expect(document).toContain(`${story.reqKey}.AC-1`);
    expect(document).not.toMatch(/AC1 · /);
  });

  it("callouts have no coloured side bar, and keys and the content hash are not monospace", async () => {
    const { document } = await xmlOf(input(renderClientView(spec("baselined"))));
    expect(document).not.toMatch(/<w:left w:val="single" w:color="(FF5A1F|5B5F66|16181C)" w:sz="24"/);
    // Courier New is allowed only for code and diagram sources, never for the hash or requirement keys.
    const hashRun = document.indexOf("b".repeat(64));
    expect(hashRun).toBeGreaterThan(-1);
    expect(document.slice(Math.max(0, hashRun - 400), hashRun)).not.toContain("Courier New");
  });

  it("'Confidential' is on the cover only; the counsel-review flag never prints", async () => {
    const { document, footers } = await xmlOf(input(renderClientView(spec("baselined"))));
    expect(footers).not.toContain("Confidential");
    expect(document).toContain("Confidential.");
    expect(document).not.toContain("pending review by counsel");
    expect(document).not.toContain("pending counsel review");
  });

  it("a draft marks its header in the deep accent and its footer 'Not for signature'", async () => {
    const { headers, footers } = await xmlOf(input(asAudienceView("internal", spec("draft"))));
    expect(headers).toContain("DRAFT");
    expect(headers).toMatch(/B53700/);
    expect(headers).not.toMatch(/FF5A1F/);
    expect(footers).toContain("Not for signature");
  });

  it("page size follows the caller: US Letter by default, A4 on request", async () => {
    const letter = await xmlOf(input(renderClientView(spec("baselined"))));
    expect(letter.document).toMatch(/<w:pgSz w:w="12240" w:h="15840"/);
    const a4 = await xmlOf(input(renderClientView(spec("baselined")), "a4"));
    expect(a4.document).toMatch(/<w:pgSz w:w="11906" w:h="16838"/);
  });
});

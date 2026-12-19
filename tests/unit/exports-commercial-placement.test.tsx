/**
 * Commercial terms in priced copies (PROP-03/06, DOC-STYLE A3/C2):
 *  - the section is its own numbered H1 placed immediately BEFORE "Next steps", in the PDF, the DOCX and the
 *    share page alike, and the sections after it renumber;
 *  - non-priced copies never have the heading (and number "Next steps" without a gap);
 *  - every pricing-store table (options, milestones, payment terms, add-ons, support, inclusions, client costs,
 *    price validity) prints in one shared order, and every amount is a canary needle.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { asAudienceView } from "@/platform/audience";
import type { Block } from "@/modules/specs/model/blocks";
import { renderClientView } from "@/modules/specs/model/export";
import { buildPdfHtml } from "@/modules/exports/pdf/template";
import { renderDocx } from "@/modules/exports/docx/render-docx";
import { zipText } from "@/modules/exports/docx/zip-read";
import { findNeedles, scanDocx } from "@/modules/exports/canary";
import { commercialNeedles } from "@/modules/exports/commercial";
import { COMMERCIAL_BLOCK_ID, commercialInsertIndex, commercialParts, commercialPlainText, withCommercialSlot } from "@/modules/exports/commercial-layout";
import { DocBody, CommercialTerms, Outline } from "@/modules/share/components/doc-reader";
import type { CommercialSection, ExportDocMeta, KitSummary } from "@/modules/exports/model";

const base = { parentId: null, visibility: "all" as const };
const h1 = (id: string, text: string): Block => ({ ...base, id, type: "heading", level: 1, text, role: "none", classification: null });
const p = (id: string, text: string): Block => ({ ...base, id, type: "paragraph", content: [{ text }] });

function proposalBody(): Block[] {
  return [
    h1("h-summary", "Summary"),
    p("p-summary", "We set out three options."),
    h1("h-opt1", "Till and stock"),
    p("p-opt1", "The till and the store room."),
    h1("h-next", "Next steps"),
    { ...base, id: "l-next", type: "list", style: "ordered", items: [[{ text: "Choose the option that fits." }], [{ text: "Sign the acceptance." }]] },
    p("p-valid", "This proposal is valid until 24 December 2026."),
    h1("h-map", "Requirements by option"),
    p("p-map", "Every requirement and the options that include it."),
  ];
}

const section: CommercialSection = {
  currency: "USD",
  options: [
    { name: "Till and stock", recommended: false, lines: [{ label: "Build and test", amountMinor: 1_234_567 }], totalMinor: 1_234_567 },
    { name: "POS, stock and books", recommended: true, lines: [{ label: "Build and test", amountMinor: 2_345_678 }], totalMinor: 2_345_678 },
  ],
  milestones: [{ label: "Kick-off", trigger: "On signature", percent: 33.33 }],
  paymentTerms: { paymentDueDays: 3, latePaymentSuspendDays: 7, depositNonRefundable: true, delayPenaltyPerDayMinor: 12_345, delayPenaltyCapBp: 1_250 },
  addons: [{ label: "HR and payroll", description: "Staff records and payroll.", amountMinor: 654_321, unit: "fixed" }, { label: "Delivery integration", description: "One more platform.", amountMinor: 98_765, unit: "per_platform" }],
  support: { freePeriodDays: 30, freeFixHundredthHours: 200, rates: [{ service: "Critical defect", response: "Within 4 hours", amountMinor: 43_210, unit: "per_incident" }, { service: "Major addition", response: "Scheduled", amountMinor: null, unit: "fixed" }] },
  inclusions: { included: ["12 months of hosting"], excluded: ["Hardware"] },
  clientCosts: [{ item: "Cloud hosting after year one", amountMinor: 7_654, costNote: "", cadence: "monthly" }, { item: "SMS gateway", amountMinor: null, costNote: "Usage based", cadence: "usage" }],
  priceValidity: { validUntil: "2026-12-31", addonValidityMonths: 12 },
  notes: [],
  validUntil: null,
};

const meta: ExportDocMeta = {
  kind: "proposal",
  documentId: "00000000-0000-7000-8000-000000000011",
  documentNumber: "DOC-PRP-SHTABLP1",
  title: "TableTop v2 delivery options",
  projectId: "00000000-0000-7000-8000-000000000012",
  projectName: "TableTop v2 Restaurant System",
  projectCode: "SH-TABL",
  clientName: "Saffron House Restaurants",
  clientSignatory: null,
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

const spec = () => ({ documentId: meta.documentId, title: meta.title, projectName: meta.projectName, versionLabel: meta.versionLabel, state: "baselined", contentHash: meta.contentHash, blocks: proposalBody() });

const pdf = (audience: "client" | "client_priced" | "manager", commercial: CommercialSection | null) =>
  buildPdfHtml({
    meta,
    blocks: renderClientView(spec()).blocks,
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

const order = (text: string, ...needles: string[]) => needles.map((n) => text.indexOf(n));
const increasing = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));

describe("placement: before Next steps", () => {
  it("finds the Next steps H1, else the first appendix, else the end", () => {
    const body = proposalBody();
    expect(commercialInsertIndex(body)).toBe(4);
    const noNext = body.filter((b) => b.id !== "h-next");
    expect(commercialInsertIndex(noNext)).toBe(noNext.findIndex((b) => b.id === "h-map"));
    const plain = [h1("a", "Summary"), p("b", "Text")];
    expect(commercialInsertIndex(plain)).toBe(2);
    expect(withCommercialSlot(body, null)).toEqual(body);
    const slotted = withCommercialSlot(body, section);
    expect(slotted[4]).toMatchObject({ id: COMMERCIAL_BLOCK_ID, type: "heading", level: 1, text: "Commercial terms" });
    expect(slotted[5].id).toBe("h-next");
  });

  it("PDF (client_priced and manager): numbered section before Next steps; the TOC agrees; later sections renumber", () => {
    for (const audience of ["client_priced", "manager"] as const) {
      const html = pdf(audience, section);
      const body = html.slice(html.indexOf('<h1 id="s-h-summary"'));
      // DOC-STYLE A3: ... Next steps → Acceptance → Appendix A (terms) → Appendix B (requirements by option, unnumbered)
      expect(increasing(order(body, " Summary</h1>", " Till and stock</h1>", " Commercial terms</h1>", " Next steps</h1>", '<h1 id="signoff">Acceptance</h1>', "Appendix A. Terms and conditions", "Appendix B. Requirements by option"))).toBe(true);
      expect(body).toContain('<span class="sec-no">3</span> Commercial terms</h1>');
      expect(body).toContain('<span class="sec-no">4</span> Next steps</h1>');
      expect(body).not.toContain("Requirements by option</h1>".replace("R", '<span class="sec-no">5</span> R'));
      const toc = html.slice(html.indexOf('<nav class="toc"'), html.indexOf("</nav>"));
      expect(increasing(order(toc, "3 Commercial terms", "4 Next steps", "Acceptance", "Appendix A. Terms and conditions", "Appendix B. Requirements by option"))).toBe(true);
      // the parts print between the heading and Next steps
      const between = body.slice(body.indexOf(" Commercial terms</h1>"), body.indexOf(" Next steps</h1>"));
      expect(increasing(order(between, "Till and stock", "POS, stock and books (recommended)", "Payment milestones", "Payment terms", "Optional add-ons", "Support and maintenance", "What the price covers", "Costs you pay directly", "Price validity"))).toBe(true);
      expect(between).toContain("$12,345.67");
      expect(between).toContain("$987.65 per platform");
      expect(between).toContain("Quoted per statement of work");
      expect(between).toContain("These prices are valid until 31 December 2026.");
      expect(between).toContain("up to 12.5% of the option total");
    }
  });

  it("PDF client copy: no commercial heading at all and Next steps numbered without a gap", () => {
    const html = pdf("client", null);
    expect(html).not.toContain("Commercial terms");
    expect(html).toContain('<span class="sec-no">3</span> Next steps</h1>');
    expect(findNeedles(html, commercialNeedles(section))).toEqual([]);
  });

  it("DOCX manager copy: the same place and order; client copy: absent", async () => {
    const render = (view: Parameters<typeof renderDocx>[0]["view"], commercial: CommercialSection | null) =>
      renderDocx({
        view,
        kind: "proposal",
        documentNumber: meta.documentNumber,
        clientName: meta.clientName,
        preparedBy: meta.preparedBy,
        generatedAt: "2026-11-24 15:00 UTC",
        generatedBy: "Tobias Brandt",
        revisions: [],
        signatories: [],
        kit: { ...kit, legalReviewPending: false },
        commercial,
      });
    const priced = await render(asAudienceView("manager", spec()), section);
    const xml = zipText(priced.bytes).get("word/document.xml")!;
    const text = xml.replace(/<[^>]+>/g, "");
    expect(increasing(order(text, "2  Till and stock", "3  Commercial terms", "Payment milestones", "Optional add-ons", "Costs you pay directly", "Price validity", "4  Next steps", "Appendix A. Terms and conditions", "Appendix B. Requirements by option"))).toBe(true);
    expect(text).not.toContain("5  Requirements by option");
    expect(scanDocx(priced.bytes, ["12,345.67", "6,543.21"]).length).toBeGreaterThan(0); // positive control

    const client = await render(renderClientView(spec()), null);
    const ctext = zipText(client.bytes).get("word/document.xml")!.replace(/<[^>]+>/g, "");
    expect(ctext).not.toContain("Commercial terms");
    expect(ctext).toContain("3  Next steps");
    expect(scanDocx(client.bytes, commercialNeedles(section))).toEqual([]);
  });

  it("share page: the section sits before Next steps and the outline lists it", () => {
    const body = withCommercialSlot(proposalBody(), section);
    const html = renderToStaticMarkup(
      <>
        <Outline blocks={body} />
        <DocBody blocks={body} imageUrl={() => ""} after={{ [COMMERCIAL_BLOCK_ID]: <CommercialTerms section={section} /> }} />
      </>,
    );
    const article = html.slice(html.indexOf("<h2"));
    expect(increasing(order(article, "Till and stock </h2>", "Commercial terms", "Optional add-ons", "Next steps </h2>"))).toBe(true);
    expect(html).toContain("$6,543.21");
    const outline = html.slice(0, html.indexOf("<h2"));
    expect(increasing(order(outline, "Commercial terms", "Next steps"))).toBe(true);
  });
});

describe("content: every pricing-store table, one order, every amount a canary needle", () => {
  it("prints the parts in DOC-STYLE order and leaves out empty tables", () => {
    expect(commercialParts(section).map((x) => x.title)).toEqual([
      "Till and stock",
      "POS, stock and books (recommended)",
      "Payment milestones",
      "Payment terms",
      "Optional add-ons",
      "Support and maintenance",
      "What the price covers",
      "Costs you pay directly",
      "Price validity",
    ]);
    const minimal: CommercialSection = { currency: "USD", options: section.options, milestones: [], notes: [], validUntil: null };
    expect(commercialParts(minimal).map((x) => x.key)).toEqual(["option-1", "option-2"]);
    // a snapshot frozen before price_validity existed still prints its stored label
    expect(commercialPlainText({ ...minimal, validUntil: "24 Dec 2026" })).toContain("These prices are valid until 24 Dec 2026.");
  });

  it("the canary needles cover add-ons, support rates, client costs, the delay penalty and its non-whole cap", () => {
    const needles = commercialNeedles(section);
    for (const s of ["$6,543.21", "$987.65", "$432.10", "$76.54", "$123.45", "12.5%", "33.33%", "$12,345.67"]) expect(needles).toContain(s);
    const text = commercialPlainText(section);
    for (const s of ["$6,543.21", "$987.65", "$432.10", "$76.54", "$123.45"]) expect(findNeedles(text, needles)).toContain(s);
  });
});

/**
 * Date-only values on documents must not move with the server's time zone (proposal validity, PDF cover date,
 * baselined date, revision rows, share-page dates). Calendar dates are formatted from their digits; instants
 * become calendar dates in the document's DECLARED zone (the pinned brand kit's). Exercised around midnight
 * UTC and midnight PKT, with the process itself switched to extreme zones.
 */
import { afterEach, describe, expect, it } from "vitest";
import { addCalendarDays, calendarDateOf, displayCalendarDate, documentTimeZone, formatCalendarDate, formatDocumentDate, DEFAULT_DOCUMENT_TIME_ZONE } from "@/modules/exports/dates";
import { baselinedDateLabel, stateLine } from "@/modules/exports/frame";
import { formatValidUntil } from "@/modules/proposals/document";
import { buildPdfDocument } from "@/modules/exports/pdf/template";
import type { ExportDocMeta, KitSummary } from "@/modules/exports/model";

const ORIGINAL_TZ = process.env.TZ;
/** Switch the process zone (vitest runs in forked processes, so this takes effect for Date). */
function inProcessZone<T>(tz: string, fn: () => T): T {
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    process.env.TZ = ORIGINAL_TZ;
  }
}
afterEach(() => {
  process.env.TZ = ORIGINAL_TZ;
});

const EXTREME_ZONES = ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Karachi", "America/New_York", "UTC"];

describe("calendar dates (date columns): formatted from their digits", () => {
  it("formats short and long forms and rejects impossible dates", () => {
    expect(formatCalendarDate("2026-12-01")).toBe("1 Dec 2026");
    expect(formatCalendarDate("2026-12-01", "long")).toBe("1 December 2026");
    expect(formatCalendarDate("2028-02-29")).toBe("29 Feb 2028");
    expect(formatCalendarDate("2026-02-29")).toBeNull();
    expect(formatCalendarDate("2026-13-01")).toBeNull();
    expect(formatCalendarDate("1 Dec 2026")).toBeNull();
    expect(formatCalendarDate(null)).toBeNull();
    expect(displayCalendarDate("1 Dec 2026")).toBe("1 Dec 2026"); // older snapshots stored a label
    expect(displayCalendarDate("2026-12-01", "long")).toBe("1 December 2026");
  });

  it("the switch to the process zone takes effect in this test process", () => {
    const east = inProcessZone("Pacific/Kiritimati", () => new Date("2026-06-01T00:00:00Z").getTimezoneOffset());
    const west = inProcessZone("Pacific/Pago_Pago", () => new Date("2026-06-01T00:00:00Z").getTimezoneOffset());
    expect(east).toBe(-840);
    expect(west).toBe(660);
  });

  it.each(EXTREME_ZONES)("a proposal's valid-until never shifts (process zone %s)", (tz) => {
    inProcessZone(tz, () => {
      expect(formatValidUntil("2026-12-01")).toBe("1 December 2026");
      expect(formatValidUntil("2026-12-31")).toBe("31 December 2026");
      expect(formatValidUntil("2027-01-01")).toBe("1 January 2027");
    });
  });

  it("calendar arithmetic crosses months, years and leap days without a local zone", () => {
    inProcessZone("Pacific/Kiritimati", () => {
      expect(addCalendarDays("2026-11-24", 30)).toBe("2026-12-24");
      expect(addCalendarDays("2026-12-15", 30)).toBe("2027-01-14");
      expect(addCalendarDays("2028-02-28", 1)).toBe("2028-02-29");
      expect(addCalendarDays("2026-03-08", 1)).toBe("2026-03-09"); // US DST weekend
    });
  });
});

describe("instants printed as dates: the document's declared zone, never the server's", () => {
  // 00:30 PKT on 1 Dec is still 30 Nov in UTC and New York.
  const justAfterMidnightPkt = "2026-11-30T19:30:00.000Z";
  // 22:00 in New York on 30 Nov is already 1 Dec in UTC and Karachi.
  const lateEveningNewYork = "2026-12-01T03:00:00.000Z";
  // Exactly midnight UTC.
  const midnightUtc = "2026-12-01T00:00:00.000Z";

  it.each(EXTREME_ZONES)("is independent of the process zone (%s)", (tz) => {
    inProcessZone(tz, () => {
      expect(calendarDateOf(justAfterMidnightPkt, "Asia/Karachi")).toBe("2026-12-01");
      expect(calendarDateOf(justAfterMidnightPkt, "America/New_York")).toBe("2026-11-30");
      expect(calendarDateOf(justAfterMidnightPkt, "UTC")).toBe("2026-11-30");
      expect(calendarDateOf(lateEveningNewYork, "America/New_York")).toBe("2026-11-30");
      expect(calendarDateOf(lateEveningNewYork, "Asia/Karachi")).toBe("2026-12-01");
      expect(calendarDateOf(midnightUtc, "UTC")).toBe("2026-12-01");
      expect(calendarDateOf(midnightUtc, "America/New_York")).toBe("2026-11-30");
      expect(calendarDateOf(midnightUtc, "Asia/Karachi")).toBe("2026-12-01");
      expect(formatDocumentDate(lateEveningNewYork, "America/New_York")).toBe("30 Nov 2026");
      expect(formatDocumentDate(new Date(lateEveningNewYork), "Asia/Karachi", "long")).toBe("1 December 2026");
    });
  });

  it("falls back to the default document zone for a missing or invalid declaration", () => {
    expect(documentTimeZone(undefined)).toBe(DEFAULT_DOCUMENT_TIME_ZONE);
    expect(documentTimeZone("Mars/Olympus_Mons")).toBe(DEFAULT_DOCUMENT_TIME_ZONE);
    expect(documentTimeZone("Asia/Karachi")).toBe("Asia/Karachi");
    expect(formatDocumentDate(null, "UTC")).toBe("");
  });

  it("the baselined date prefers the stored calendar date, else converts in the declared zone (not the UTC date)", () => {
    const meta = { versionState: "baselined", baselinedAt: lateEveningNewYork };
    expect(baselinedDateLabel({ ...meta, baselinedOn: "2026-11-30", timeZone: "America/New_York" })).toBe("30 Nov 2026");
    // an older snapshot without baselinedOn/timeZone: the kit's zone decides, never the UTC slice ("2026-12-01")
    expect(baselinedDateLabel(meta, "America/New_York")).toBe("30 Nov 2026");
    expect(baselinedDateLabel(meta, "Asia/Karachi")).toBe("1 Dec 2026");
    for (const tz of EXTREME_ZONES) expect(inProcessZone(tz, () => stateLine({ ...meta, timeZone: "America/New_York" }))).toBe("Baselined 30 Nov 2026");
  });
});

describe("PDF frame dates", () => {
  const meta: ExportDocMeta = {
    kind: "proposal",
    documentId: "00000000-0000-7000-8000-000000000001",
    documentNumber: "DOC-PRP-SHTABLP1",
    title: "Delivery options",
    projectId: "00000000-0000-7000-8000-000000000002",
    projectName: "TableTop v2",
    projectCode: "SH-TABL",
    clientName: "Saffron House Restaurants",
    clientSignatory: null,
    versionId: "00000000-0000-7000-8000-000000000003",
    versionLabel: "v1 · Baseline 1",
    versionState: "baselined",
    baselineNo: 1,
    baselinedAt: "2026-12-01T03:00:00.000Z",
    baselinedOn: "2026-11-30",
    timeZone: "America/New_York",
    approvedByName: "Tobias Brandt",
    contentHash: "d".repeat(64),
    preparedBy: { name: "Ravi M", role: "Example Co" },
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
  const build = (generatedAt: Date, zone: string) =>
    buildPdfDocument({
      meta: { ...meta, timeZone: zone },
      blocks: [],
      audience: "client",
      kit: { ...kit, timeZone: zone },
      assets: { logoLight: "data:image/png;base64,AAAA", logoDark: null, letterhead: null, signature: null, seal: null },
      commercial: null,
      fontCss: "",
      printCss: "",
      images: new Map(),
      generatedAt,
      generatedBy: "Ravi M",
    }).html;

  it.each(EXTREME_ZONES)("the cover's Issued date is the calendar date in the document zone (process zone %s)", (tz) => {
    inProcessZone(tz, () => {
      // 22:00 New York on 30 Nov (03:00 UTC on 1 Dec)
      const html = build(new Date("2026-12-01T03:00:00.000Z"), "America/New_York");
      expect(html).toContain("<dt>Issued</dt><dd>30 Nov 2026</dd>");
      expect(html).toContain("Baselined 30 Nov 2026");
      expect(html).not.toContain("<dd>1 Dec 2026</dd>"); // the "Exported" stamp is an instant labelled UTC, by design
      // the same instant for a kit declared in Karachi: 08:00 PKT on 1 Dec
      expect(build(new Date("2026-12-01T03:00:00.000Z"), "Asia/Karachi")).toContain("<dt>Issued</dt><dd>1 Dec 2026</dd>");
    });
  });
});

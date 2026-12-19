import { describe, expect, it } from "vitest";
import { renderSlipHtml, withVerifyCode } from "./slip-template";
import { DEFAULT_SHOW, periodLabel, slipDate, type SlipSnapshot } from "./slip";

const snapshot = (over: Partial<SlipSnapshot> = {}): SlipSnapshot => ({
  v: 1,
  templateVersion: "slip-v1",
  title: "Salary Slip",
  company: { name: "Example Co", legalName: "Example Co", email: "info@example.com", phone: "+1 (555) 010-0100", address: "New York, NY, USA", website: "example.com" },
  payslipNo: "EMP-002-202611",
  revision: 0,
  supersedes: null,
  period: { month: "2026-11", label: "November 2026", from: "2026-11-01", to: "2026-11-30" },
  payDate: "2026-11-30",
  employee: {
    code: "EMP-002",
    name: "Rohan Mehta",
    designation: "Senior Full-Stack Engineer",
    department: "Technical Delivery",
    dateOfJoining: "2026-01-01",
    workLocation: "Remote",
    employmentType: "Full Time",
    paymentMode: "Bank Transfer",
    bankName: "Riverstone Bank",
    accountMasked: "•••• 7890",
  },
  currency: "USD",
  earnings: [
    { code: "basic", label: "Basic Salary", amount: 100_000 },
    { code: "house_rent", label: "House Rent Allowance", amount: 0 },
  ],
  deductions: [{ code: "income_tax", label: "Income Tax Withholding", amount: 0 }],
  totals: { gross: 100_000, deductions: 0, net: 100_000 },
  netInWords: "One Thousand US Dollars Only",
  pkr: { amount: 28_015_000, rate: "280.150000", transferredOn: "2026-11-29", reference: "RST-1", rail: "instant" },
  attendance: { workingDays: 21, lopDaysTenths: 0, paidDaysTenths: 210, leaveBalanceTenths: 120 },
  lopFormula: null,
  ytd: { year: 2026, gross: 1_100_000, deductions: 0, net: 1_100_000, tax: 0 },
  footerNote: "Official record.",
  signatory: { name: "Morgan Hale", title: "Founder, Example Co", signatureImage: null, stampImage: null },
  show: DEFAULT_SHOW,
  issuedAt: "2026-11-30T10:00:00.000Z",
  ...over,
});

const assets = { fontCss: "", logoDataUrl: "data:image/svg+xml;base64,PHN2Zy8+" };

describe("salary slip template", () => {
  it("prints the required content from the user's sample", () => {
    const html = renderSlipHtml(snapshot(), assets);
    for (const s of [
      "Salary Slip",
      "For the pay period of November 2026",
      "EMP-002-202611",
      "Rohan Mehta",
      "Senior Full-Stack Engineer",
      "01-Jan-2026",
      "Gross earnings",
      "Total deductions",
      "$1,000.00",
      "One Thousand US Dollars Only",
      "PKR 280,150",
      "280.150000 PKR/USD",
      "Total working days",
      "YTD net pay",
      "Employee signature",
      "Morgan Hale",
      "•••• 7890",
    ]) {
      expect(html).toContain(s);
    }
  });

  it("hides zero lines by default and shows them when configured", () => {
    expect(renderSlipHtml(snapshot(), assets)).not.toContain("House Rent Allowance");
    expect(renderSlipHtml(snapshot({ show: { ...DEFAULT_SHOW, zeroLines: true } }), assets)).toContain("House Rent Allowance");
  });

  it("escapes data and blocks remote images and scripts", () => {
    const html = renderSlipHtml(
      snapshot({
        employee: { ...snapshot().employee, name: '<script>alert(1)</script><img src="https://evil.example/x">' },
        signatory: { name: "M", title: "T", signatureImage: "https://evil.example/sig.png", stampImage: null },
      }),
      assets,
    );
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain('src="https://evil.example');
    expect(html).toContain("default-src 'none'");
  });

  it("marks revisions and toggles optional sections", () => {
    const html = renderSlipHtml(snapshot({ revision: 1, payslipNo: "EMP-002-202611-R1", supersedes: { payslipNo: "EMP-002-202611", reason: "Missed bonus" } }), assets);
    expect(html).toContain("Revision 1");
    expect(html).toContain("Supersedes payslip EMP-002-202611");
    const lean = renderSlipHtml(snapshot({ show: { ...DEFAULT_SHOW, ytd: false, attendance: false, pkrReference: false, bankDetails: false } }), assets);
    expect(lean).not.toContain("YTD net pay");
    expect(lean).not.toContain("Total working days");
    expect(lean).not.toContain("PKR 280,150");
    expect(lean).not.toContain("Riverstone Bank");
  });

  it("inserts only a sanitized verification code", () => {
    const html = withVerifyCode(renderSlipHtml(snapshot(), assets), "288F-E079-1F<x>");
    expect(html).toContain("288F-E079-1Fx");
    expect(html).not.toContain("{{VERIFY_CODE}}");
  });

  it("formats dates like the sample", () => {
    expect(slipDate("2026-01-01")).toBe("01-Jan-2026");
    expect(periodLabel("2026-11-01")).toBe("November 2026");
  });
});

describe("salary slip currencies (regional settings)", () => {
  it("prints a single-currency slip in the run's own currency, with no exchange rate", () => {
    const html = renderSlipHtml(
      snapshot({ currency: "EUR", netInWords: "One Thousand Euros Only", pkr: { amount: 100_000, currency: "EUR", rate: "1.000000", transferredOn: "2026-11-29", reference: "BT-1", rail: "bank_transfer" } }),
      assets,
    );
    expect(html).toContain("Amount, EUR");
    expect(html).toContain("EUR (Euro)");
    expect(html).toContain("€1,000.00");
    expect(html).toContain("via Bank transfer");
    expect(html).not.toContain("effective rate");
    expect(html).not.toContain("USD");
    expect(html).not.toContain("PKR");
  });

  it("prints a cross-border payout in its currency with the effective rate", () => {
    const html = renderSlipHtml(snapshot({ pkr: { amount: 8_350_000, currency: "INR", rate: "83.500000", transferredOn: "2026-11-29", reference: "IP-1", rail: "instant" } }), assets);
    expect(html).toContain("INR 83,500");
    expect(html).toContain("83.500000 INR/USD");
  });
});

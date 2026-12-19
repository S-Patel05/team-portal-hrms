/**
 * Salary slip HTML template (A4, single page). Pure: snapshot + embedded assets in, a
 * self-contained HTML document out. Rendered to PDF by the render service in the worker,
 * and shown in a sandboxed iframe for the admin layout preview.
 *
 * Design (DIRECTION-V3 "Warm and clear", SALARY-SLIP-SPEC): a white A4 sheet, Bricolage only for the
 * title, Geist with tabular numerals for everything else; warm ink (#241e1a, 16:1) and secondary
 * text at 7.9:1; sections ruled under their heading instead of grey bands; earnings and
 * deductions side by side with an ink totals rule; net pay is the ONE accent, a solid orange band
 * (#c43e01, white text 5.2:1) with the amount in words; a payout in another currency as a quiet
 * "for reference" note. Legal name in the employee block. Amounts in the slip's own currency.
 */
import { asCurrency, currencyInfo, formatMoney, money, type Currency } from "@/platform/money";
import { fmtMoneyCode } from "@/platform/money/display";
import { documentHtml, html, raw, safeImageDataUrl, type RawHtml } from "@/modules/render/html";
import { formatDays } from "./calc";
import { RAIL_LABELS, slipDate, type SlipLine, type SlipSnapshot } from "./slip";

export interface SlipAssets {
  fontCss: string;
  logoDataUrl: string;
}

/** Slip amounts: plain figures in tables, with the currency symbol where a figure stands alone. */
const amountIn = (currency: Currency) => (minor: number, symbol = false) => formatMoney(money(minor, currency), { display: symbol ? "symbol" : "none" });

const CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #ffffff; }
body {
  font-family: "Geist", ui-sans-serif, system-ui, sans-serif;
  color: #241e1a; font-size: 8.8pt; line-height: 1.45;
  font-variant-numeric: tabular-nums; -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.page { width: 210mm; height: 297mm; padding: 12mm 15mm 9mm; display: flex; flex-direction: column; position: relative; overflow: hidden; }
.muted { color: #564e48; }
.top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8mm; padding-bottom: 4mm; border-bottom: 0.75pt solid #e5e1dc; }
.logo { height: 8.4mm; width: auto; display: block; }
.contact { text-align: right; color: #564e48; font-size: 7.6pt; line-height: 1.55; font-style: normal; }
.title { display: flex; justify-content: space-between; align-items: flex-end; gap: 8mm; margin-top: 5mm; }
h1 { font-family: "Bricolage Grotesque", "Geist", ui-sans-serif, sans-serif; font-weight: 600; font-size: 22pt; letter-spacing: -0.015em; line-height: 1.1; color: #241e1a; }
.standfirst { margin-top: 1.4mm; font-size: 9.6pt; color: #564e48; }
.standfirst b { color: #241e1a; font-weight: 600; }
.slipno { text-align: right; white-space: nowrap; border-left: 0.75pt solid #e5e1dc; padding: 0.6mm 0 0.6mm 4mm; }
.slipno .k { color: #564e48; font-size: 7.4pt; font-weight: 500; }
.slipno .v { font-weight: 600; font-size: 10.6pt; margin-top: 0.3mm; }
.rev { display: inline-block; margin-top: 1.2mm; font-size: 7.2pt; font-weight: 600; background: #fdf3e1; color: #7a4a00; border: 0.5pt solid #ecd3a6; border-radius: 4mm; padding: 0.3mm 2mm; }
.supersede { margin-top: 3mm; font-size: 8pt; color: #5b3b00; background: #fdf6e8; border: 0.6pt solid #ecd3a6; border-radius: 1.6mm; padding: 1.6mm 2.6mm; }
h2 { font-size: 8.6pt; font-weight: 600; color: #241e1a; padding: 0 0 1.2mm; border-bottom: 0.75pt solid #241e1a; margin-bottom: 0.6mm; }
.section { margin-top: 5mm; }
.details { display: grid; grid-template-columns: 1fr 1fr; column-gap: 9mm; }
.kv { display: grid; grid-template-columns: 30mm 1fr; column-gap: 3mm; align-content: start; }
.kv dt, .kv dd { padding: 1mm 0; border-bottom: 0.5pt solid #ece8e3; }
.kv dt { color: #564e48; }
.kv dd { font-weight: 500; color: #241e1a; min-width: 0; overflow-wrap: anywhere; }
.legal { margin-top: 1.6mm; font-size: 7.4pt; color: #564e48; }
.money { display: grid; grid-template-columns: 1fr 1fr; column-gap: 9mm; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: 8.6pt; font-weight: 600; color: #241e1a; padding: 0 0 1.2mm; border-bottom: 0.75pt solid #241e1a; }
th.amt, td.amt { text-align: right; white-space: nowrap; }
td { padding: 1.15mm 0; border-bottom: 0.5pt solid #ece8e3; vertical-align: top; color: #241e1a; }
td.zero { color: #564e48; }
tr.total td { border-top: 0.75pt solid #241e1a; border-bottom: none; padding-top: 1.8mm; padding-bottom: 0.4mm; font-weight: 600; }
tr.filler td { border-bottom-color: transparent; }
.net { margin-top: 5mm; background: #c43e01; color: #ffffff; border-radius: 2.4mm; padding: 3.4mm 5mm; }
.net .row { display: flex; justify-content: space-between; align-items: center; gap: 8mm; }
.net .label { font-weight: 600; font-size: 11.4pt; color: #ffffff; }
.net .sub { color: #ffffff; font-size: 7.8pt; margin-top: 0.4mm; }
.net .fig { font-weight: 600; font-size: 22pt; letter-spacing: -0.015em; line-height: 1; color: #ffffff; }
.words { margin-top: 2.2mm; padding-top: 1.8mm; border-top: 0.6pt solid #e9a07c; display: flex; gap: 2.4mm; color: #ffffff; }
.words .k { white-space: nowrap; }
.words .v { font-weight: 600; }
.pkr { margin-top: 2.6mm; color: #3d3530; font-size: 7.8pt; background: #f6f3f0; border-radius: 1.6mm; padding: 1.9mm 3mm; }
.pkr .tag { font-weight: 600; color: #241e1a; }
.pkr strong { color: #241e1a; font-weight: 600; }
.pair { display: grid; grid-template-columns: 1fr 1fr; column-gap: 9mm; }
.stats { display: grid; grid-template-columns: repeat(2, 1fr); column-gap: 4mm; margin-top: 0.4mm; }
.stat { border-bottom: 0.5pt solid #ece8e3; padding: 1.2mm 0; }
.stat .k { color: #564e48; font-size: 7.4pt; line-height: 1.3; }
.stat .v { font-weight: 600; font-size: 10pt; margin-top: 0.2mm; color: #241e1a; }
.formula { margin-top: 2.6mm; color: #564e48; font-size: 7.6pt; }
.spacer { flex: 1; min-height: 4mm; }
.note { color: #564e48; font-size: 7.4pt; line-height: 1.5; max-width: 176mm; }
.sign { display: flex; justify-content: space-between; align-items: flex-start; margin-top: 3.4mm; }
.sig { width: 64mm; }
.sig .art { height: 13mm; display: flex; align-items: flex-end; gap: 3mm; }
.sig .art img.signature { max-height: 14mm; max-width: 40mm; }
.sig .art img.stamp { max-height: 15mm; max-width: 22mm; opacity: 0.92; }
.sig .line { border-top: 0.75pt solid #241e1a; padding-top: 1.4mm; }
.sig .name { font-weight: 600; }
.sig .cap { color: #564e48; font-size: 7.6pt; }
.sig.right { text-align: right; }
.sig.right .art { justify-content: flex-end; }
.verify { margin-top: 3.8mm; padding-top: 2.2mm; border-top: 0.6pt solid #e5e1dc; display: flex; justify-content: space-between; gap: 6mm; color: #564e48; font-size: 7.2pt; }
.verify strong { color: #241e1a; font-weight: 600; letter-spacing: 0.03em; }
/* Long slips (all lines shown, revisions): smaller type, tighter rows and one row of figures so it stays one page. */
.dense { font-size: 8pt; padding-top: 9mm; padding-bottom: 8mm; }
.dense .top { padding-bottom: 2.4mm; }
.dense .contact { font-size: 7pt; line-height: 1.4; }
.dense .title { margin-top: 3mm; }
.dense h1 { font-size: 17pt; }
.dense .standfirst { font-size: 8.8pt; }
.dense .supersede { margin-top: 2mm; padding: 1.1mm 2.6mm; }
.dense h2, .dense th { padding-bottom: 0.8mm; font-size: 8pt; }
.dense .kv dt, .dense .kv dd { padding: 0.4mm 0; }
.dense .legal { display: none; }
.dense td { padding: 0.35mm 0; }
.dense tr.total td { padding-top: 1mm; padding-bottom: 0.2mm; }
.dense .section { margin-top: 3mm; }
.dense .net { margin-top: 3mm; padding: 2mm 4mm; }
.dense .net .fig { font-size: 17pt; }
.dense .words { margin-top: 1.2mm; padding-top: 1.1mm; }
.dense .pkr { margin-top: 1.8mm; padding: 1.2mm 2.8mm; font-size: 7.4pt; }
.dense .stats { grid-template-columns: repeat(4, 1fr); column-gap: 2.4mm; }
.dense .stat { padding: 0.8mm 0; }
.dense .stat .k { font-size: 6.8pt; }
.dense .stat .v { font-size: 8.8pt; }
.dense .formula { margin-top: 1.6mm; }
.dense .sign { margin-top: 2mm; }
.dense .sig .art { height: 9mm; }
.dense .verify { margin-top: 2.4mm; padding-top: 1.4mm; }
`;

function lineRows(lines: SlipLine[], showZero: boolean, pad: number, usd: (minor: number) => string): RawHtml {
  const shown = showZero ? lines : lines.filter((l) => l.amount !== 0);
  const rows = shown.map((l) => html`<tr><td>${l.label}</td><td class="amt${l.amount === 0 ? " zero" : ""}">${usd(l.amount)}</td></tr>`);
  const fillers = Array.from({ length: Math.max(0, pad - Math.max(1, shown.length)) }, () => raw(`<tr class="filler" aria-hidden="true"><td>&nbsp;</td><td></td></tr>`));
  if (shown.length === 0) rows.push(html`<tr><td class="zero">None this period</td><td class="amt zero">${usd(0)}</td></tr>`);
  return html`${rows}${fillers}`;
}

function visibleCount(lines: SlipLine[], showZero: boolean) {
  return Math.max(1, showZero ? lines.length : lines.filter((l) => l.amount !== 0).length);
}

/** Build the complete slip document. */
export function renderSlipHtml(s: SlipSnapshot, assets: SlipAssets): string {
  const currency = asCurrency(s.currency);
  const usd = amountIn(currency);
  // Older slips carry no payout currency: they were all paid out in PKR.
  const payoutCurrency = asCurrency(s.pkr?.currency ?? "PKR");
  const payoutText = (minor: number) => fmtMoneyCode(money(minor, payoutCurrency));
  const crossBorder = payoutCurrency !== currency;
  const via = (p: NonNullable<SlipSnapshot["pkr"]>) =>
    `${crossBorder ? ` at the effective rate of ${p.rate} ${payoutCurrency}/${currency}` : ""} via ${RAIL_LABELS[p.rail] ?? p.rail} on ${slipDate(p.transferredOn)}, ref ${p.reference}`;
  const showZero = s.show.zeroLines;
  const rows = Math.max(visibleCount(s.earnings, showZero), visibleCount(s.deductions, showZero));
  const signature = s.show.signature ? safeImageDataUrl(s.signatory.signatureImage) : null;
  const stamp = s.show.signature ? safeImageDataUrl(s.signatory.stampImage) : null;
  const logo = safeImageDataUrl(assets.logoDataUrl);

  const left: [string, string | null][] = [
    ["Employee ID", s.employee.code],
    ["Employee name", s.employee.name],
    ["Designation", s.employee.designation],
    ["Department", s.employee.department],
    ["Date of joining", slipDate(s.employee.dateOfJoining)],
    ["Work location", s.employee.workLocation],
  ];
  if (s.show.bankDetails) {
    left.push(["Bank name", s.employee.bankName ?? "—"]);
    left.push(["Account / IBAN", s.employee.accountMasked ?? "—"]);
  }
  const right: [string, string | null][] = [
    ["Payslip no.", s.payslipNo],
    ["Pay period", s.period.label],
    ["Pay date", slipDate(s.payDate)],
    ["Employment type", s.employee.employmentType],
    ["Payment mode", s.employee.paymentMode],
    ["Currency", `${currency} (${currencyInfo(currency).name})`],
  ];

  const kv = (items: [string, string | null][]) => html`<dl class="kv">${items.map(([k, v]) => html`<dt>${k}</dt><dd>${v ?? "—"}</dd>`)}</dl>`;

  const body = html`<main class="page${rows > 5 || s.supersedes ? " dense" : ""}">
  <header class="top">
    ${logo ? html`<img class="logo" src="${logo}" alt="${s.company.name}">` : html`<strong>${s.company.name}</strong>`}
    <address class="contact">
      ${s.company.email}<br>${s.company.phone}<br>${s.company.address}<br>${s.company.website}
    </address>
  </header>

  <section class="title" aria-label="Payslip">
    <div>
      <h1>${s.title}</h1>
      <p class="standfirst">For the pay period of ${s.period.label} · pay date ${slipDate(s.payDate)}</p>
    </div>
    <div class="slipno">
      <div class="k">Payslip no.</div>
      <div class="v">${s.payslipNo}</div>
      ${s.revision > 0 ? html`<span class="rev">Revision ${s.revision}</span>` : ""}
    </div>
  </section>
  ${s.supersedes ? html`<p class="supersede">Supersedes payslip ${s.supersedes.payslipNo}. Reason for correction: ${s.supersedes.reason}</p>` : ""}

  <section class="section" aria-labelledby="emp-h">
    <h2 id="emp-h">Employee details</h2>
    <div class="details">${kv(left)}${kv(right)}</div>
    <p class="legal">The legal name above is the name on the employee’s identity document and appears on salary slips, contracts and HR letters only.</p>
  </section>

  <section class="section money" aria-label="Earnings and deductions">
    <table>
      <thead><tr><th scope="col">Earnings</th><th scope="col" class="amt">Amount, ${currency}</th></tr></thead>
      <tbody>
        ${lineRows(s.earnings, showZero, rows, usd)}
        <tr class="total"><td>Gross earnings</td><td class="amt">${usd(s.totals.gross)}</td></tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th scope="col">Deductions</th><th scope="col" class="amt">Amount, ${currency}</th></tr></thead>
      <tbody>
        ${lineRows(s.deductions, showZero, rows, usd)}
        <tr class="total"><td>Total deductions</td><td class="amt">${usd(s.totals.deductions)}</td></tr>
      </tbody>
    </table>
  </section>

  <section class="net" aria-label="Net pay">
    <div class="row">
      <div>
        <div class="label">Net pay · take-home</div>
        <div class="sub">Gross earnings less total deductions</div>
      </div>
      <div class="fig">${usd(s.totals.net, true)}</div>
    </div>
    <p class="words"><span class="k">Net pay in words</span><span class="v">${s.netInWords}</span></p>
  </section>
  ${
    s.show.pkrReference && s.pkr && s.settlement
      ? html`<p class="pkr"><span class="tag">For reference only.</span> The original net pay of ${usd(s.settlement.originalNet, true)} was disbursed as <strong>${payoutText(s.pkr.amount)}</strong>${via(s.pkr)}. This revision changes net pay by <strong>${s.settlement.usdDifference < 0 ? "−" : "+"}${usd(Math.abs(s.settlement.usdDifference), true)}</strong>; the difference is settled separately and is not part of that transfer. The slip currency is ${currency}.</p>`
      : s.show.pkrReference && s.pkr
        ? html`<p class="pkr"><span class="tag">For reference only.</span> Disbursed as <strong>${payoutText(s.pkr.amount)}</strong>${via(s.pkr)}. The slip currency is ${currency}.</p>`
        : ""
  }

  ${
    s.show.attendance || s.show.ytd
      ? html`<div class="section pair">
    ${
      s.show.attendance
        ? html`<section aria-labelledby="att-h"><h2 id="att-h">Attendance and leave</h2><div class="stats">
      <div class="stat"><div class="k">Total working days</div><div class="v">${s.attendance.workingDays}</div></div>
      <div class="stat"><div class="k">Unpaid leave days</div><div class="v">${formatDays(s.attendance.lopDaysTenths)}</div></div>
      <div class="stat"><div class="k">Days paid</div><div class="v">${formatDays(s.attendance.paidDaysTenths)}</div></div>
      <div class="stat"><div class="k">Leave balance, days</div><div class="v">${formatDays(s.attendance.leaveBalanceTenths)}</div></div>
    </div></section>`
        : html`<div></div>`
    }
    ${
      s.show.ytd
        ? html`<section aria-labelledby="ytd-h"><h2 id="ytd-h">Year to date, ${s.ytd.year}</h2><div class="stats">
      <div class="stat"><div class="k">YTD gross earnings</div><div class="v">${usd(s.ytd.gross, true)}</div></div>
      <div class="stat"><div class="k">YTD total deductions</div><div class="v">${usd(s.ytd.deductions, true)}</div></div>
      <div class="stat"><div class="k">YTD net pay</div><div class="v">${usd(s.ytd.net, true)}</div></div>
      <div class="stat"><div class="k">YTD income tax withheld</div><div class="v">${usd(s.ytd.tax, true)}</div></div>
    </div></section>`
        : html`<div></div>`
    }
  </div>`
      : ""
  }
  ${s.lopFormula ? html`<p class="formula">${s.lopFormula}</p>` : ""}
  ${s.payNote ? html`<p class="formula">${s.payNote}</p>` : ""}

  <div class="spacer"></div>
  <p class="note">${s.footerNote}</p>

  ${
    s.show.signature
      ? html`<section class="sign" aria-label="Signatures">
    <div class="sig"><div class="art"></div><div class="line"><div class="cap">Employee signature</div></div></div>
    <div class="sig right">
      <div class="art">${stamp ? html`<img class="stamp" src="${stamp}" alt="Company stamp">` : ""}${signature ? html`<img class="signature" src="${signature}" alt="Signature of ${s.signatory.name}">` : ""}</div>
      <div class="line"><div class="name">${s.signatory.name}</div><div class="cap">${s.signatory.title}</div></div>
    </div>
  </section>`
      : ""
  }

  <footer class="verify">
    <span>Payslip <strong>${s.payslipNo}</strong> · Verification code <strong>${raw("{{VERIFY_CODE}}")}</strong></span>
    <span>Issued ${slipDate(s.issuedAt)} · ${s.company.legalName} · ${s.templateVersion}</span>
  </footer>
</main>`;

  return documentHtml({ title: `${s.title} ${s.payslipNo}`, css: `${assets.fontCss}\n${CSS}`, body });
}

/** Insert the verification code (derived from the snapshot hash, so not part of it). */
export function withVerifyCode(document: string, code: string): string {
  return document.replace("{{VERIFY_CODE}}", code.replace(/[^A-Z0-9-]/gi, ""));
}

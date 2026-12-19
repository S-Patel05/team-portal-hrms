import "server-only";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import { assertWritable, authorize, can, whereScoped } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { employeesWithPermission } from "@/platform/approvals";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { enqueueJob } from "@/platform/outbox";
import { convert, asCurrency, amountInWords, fromMajor, money, type Money } from "@/platform/money";
import { fmtMoneyCode } from "@/platform/money/display";
import { createFileUrl, storeFile } from "@/platform/storage";
import { files } from "@/platform/storage/schema";
import { storageDriver } from "@/platform/storage/drivers";
import { maskLast4 } from "@/platform/crypto";
import { employees } from "@/modules/org/schema";
import { legalFullName } from "@/modules/org/names";
import { legalNameSql, legalWithWorkSql } from "@/modules/org/legal-name";
import { ownerSignatory } from "@/platform/authz/owner";
import { brandLogoDataUrl, pageSizeFor, PAGE_SIZES, printFontFaceCss, renderPdf, toDataUrl } from "@/modules/render/service";
import {
  disbursementAcks,
  disbursements,
  payLineTypes,
  payrollItemLines,
  payrollItems,
  payrollRuns,
  payrollSettings,
  remittances,
  salarySlips,
} from "./schema";
import { canonicalJson, formatDays, itemTotals, lopDeduction, payslipNumber, verifyCodeFromHash } from "./calc";
import {
  DEFAULT_SHOW,
  EMPLOYMENT_TYPE_LABELS,
  PAYMENT_MODE_LABELS,
  SLIP_TEMPLATE_VERSION,
  WORK_LOCATION_LABELS,
  monthEnd,
  periodLabel,
  type SlipLine,
  type SlipSnapshot,
} from "./slip";
import { renderSlipHtml, withVerifyCode } from "./slip-template";
import {
  assertLegalNamesVerified,
  assertRunStatus,
  authorizePayroll,
  canPayroll,
  getCompany,
  getPayrollSettingsRow,
  loadRun,
  requirePayrollStaff,
  type PayrollSettingsRow,
} from "./internal";
import { previousRun, runCurrencies, runIsAtLeast } from "./evidence";
import { loadRegion } from "@/modules/settings/region";
import { isCrossBorder, payoutCurrencyOf } from "@/platform/region";
import { payRuleNote } from "./period-pay";


/** Authorized signatory: the payroll setting, defaulting to the Owner's legal name + title (BUILD-CONTRACT §10). */
async function resolveSignatory(settings: { signatoryName: string; signatoryTitle: string }, conn: DbOrTx = db) {
  if (settings.signatoryName.trim() && settings.signatoryTitle.trim()) return { name: settings.signatoryName, title: settings.signatoryTitle };
  const owner = await ownerSignatory(conn);
  return {
    name: settings.signatoryName.trim() || owner?.name || "Authorized signatory",
    title: settings.signatoryTitle.trim() || owner?.title || "",
  };
}

export const RENDER_SLIP_JOB = "payroll.render-slip";
const TAX_CODE = "income_tax";
const LOP_CODE = "lop";

async function readStoredImage(fileId: string | null): Promise<string | null> {
  if (!fileId) return null;
  const [f] = await db.select().from(files).where(eq(files.id, fileId));
  if (!f || f.deletedAt || !f.contentType.startsWith("image/")) return null;
  const obj = await storageDriver().get(f.storageKey);
  const chunks: Buffer[] = [];
  for await (const c of obj.body) chunks.push(Buffer.from(c as Buffer));
  return toDataUrl(f.contentType, Buffer.concat(chunks));
}

function hashSnapshot(s: SlipSnapshot): string {
  return createHash("sha256").update(canonicalJson(s)).digest("hex");
}

interface YtdTotals {
  gross: number;
  deductions: number;
  net: number;
  tax: number;
}

/** Σ of the latest revision of every earlier published slip this calendar year. */
async function ytdBefore(conn: DbOrTx, employeeId: string, periodMonth: string): Promise<YtdTotals> {
  const yearStart = `${periodMonth.slice(0, 4)}-01-01`;
  const rows = await conn
    .selectDistinctOn([salarySlips.periodMonth], {
      gross: salarySlips.grossMinor,
      deductions: salarySlips.deductionsMinor,
      net: salarySlips.netMinor,
      tax: salarySlips.taxMinor,
    })
    .from(salarySlips)
    .where(and(eq(salarySlips.employeeId, employeeId), gte(salarySlips.periodMonth, yearStart), lt(salarySlips.periodMonth, periodMonth)))
    .orderBy(salarySlips.periodMonth, desc(salarySlips.revision));
  return rows.reduce((a, r) => ({ gross: a.gross + r.gross, deductions: a.deductions + r.deductions, net: a.net + r.net, tax: a.tax + r.tax }), {
    gross: 0,
    deductions: 0,
    net: 0,
    tax: 0,
  });
}

interface CatalogueLine {
  id: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  sortOrder: number;
  archived: boolean;
}

async function catalogue(conn: DbOrTx): Promise<CatalogueLine[]> {
  const rows = await conn.select().from(payLineTypes).orderBy(asc(payLineTypes.kind), asc(payLineTypes.sortOrder));
  return rows.map((r) => ({ id: r.id, code: r.code, label: r.label, kind: r.kind, sortOrder: r.sortOrder, archived: Boolean(r.archivedAt) }));
}

/** Catalogue order; archived lines appear only when they carry an amount. */
function slipLines(cat: CatalogueLine[], kind: "earning" | "deduction", amounts: Map<string, number>): SlipLine[] {
  return cat
    .filter((c) => c.kind === kind && (!c.archived || (amounts.get(c.id) ?? 0) !== 0))
    .map((c) => ({ code: c.code, label: c.label, amount: amounts.get(c.id) ?? 0 }));
}

function lopFormulaText(lopTenths: number, workingDays: number, basis: PayrollSettingsRow["lopBasis"]): string | null {
  if (lopTenths <= 0) return null;
  const days = basis === "calendar_30" ? "30 days" : `${workingDays} working days`;
  return `Unpaid leave (LOP) deduction = fixed monthly earnings ÷ ${days} × ${formatDays(lopTenths)} LOP days.`;
}

async function buildSnapshot(
  conn: DbOrTx,
  args: {
    runId: string;
    itemId: string;
    revision: number;
    supersedes: SlipSnapshot["supersedes"];
    overrideAmounts?: Map<string, number>;
    /** The LOP basis the run used (corrections keep the original basis). */
    lopBasis?: PayrollSettingsRow["lopBasis"];
  },
): Promise<{ snapshot: SlipSnapshot; employeeId: string; periodMonth: string; tax: number }> {
  const run = await loadRun(conn, args.runId);
  const [item] = await conn.select().from(payrollItems).where(eq(payrollItems.id, args.itemId));
  if (!item) throw new NotFoundError("Run item not found.");
  // Never freeze a placeholder legal name into a slip (backstop for publish and corrections).
  await assertLegalNamesVerified(conn, [item.employeeId]);
  const [emp] = await conn.select().from(employees).where(eq(employees.id, item.employeeId));
  const lines = await conn.select().from(payrollItemLines).where(eq(payrollItemLines.itemId, item.id));
  const amounts = args.overrideAmounts ?? new Map(lines.map((l) => [l.lineTypeId, l.amountMinor]));
  const cat = await catalogue(conn);
  const settings = await getPayrollSettingsRow(conn);
  const company = await getCompany(conn);
  const earnings = slipLines(cat, "earning", amounts);
  const deductions = slipLines(cat, "deduction", amounts);
  const { base, payout } = runCurrencies(run);
  const totals = itemTotals(
    [
      ...earnings.map((l) => ({ kind: "earning" as const, amount: money(l.amount, base) })),
      ...deductions.map((l) => ({ kind: "deduction" as const, amount: money(l.amount, base) })),
    ],
    base,
  );
  const tax = deductions.find((d) => d.code === TAX_CODE)?.amount ?? 0;
  const [disb] = await conn
    .select({ d: disbursements, rate: remittances.effectiveRate })
    .from(disbursements)
    .innerJoin(remittances, eq(remittances.id, disbursements.remittanceId))
    .where(and(eq(disbursements.itemId, item.id), isNull(disbursements.voidedAt)));
  const prev = await ytdBefore(conn, item.employeeId, run.periodMonth);
  const [signatureImage, stampImage] = await Promise.all([readStoredImage(settings.signatureFileId), readStoredImage(settings.stampFileId)]);
  const rateStr = disb ? `${disb.rate.split(".")[0]}.${(disb.rate.split(".")[1] ?? "").slice(0, 6).padEnd(6, "0")}` : null;
  const lopBasis = args.lopBasis ?? settings.lopBasis;
  // A correction that changes net pay keeps the ORIGINAL transfer as the payout line and states
  // the net-pay difference to settle separately, so the slip never claims a transfer that did not happen.
  const settlement = disb && totals.net.amount !== disb.d.usdNetMinor ? { usdDifference: totals.net.amount - disb.d.usdNetMinor, originalNet: disb.d.usdNetMinor } : null;
  const payNote = await payRuleNote(conn, item.employeeId, run.periodMonth, lopBasis);

  const snapshot: SlipSnapshot = {
    v: 1,
    templateVersion: SLIP_TEMPLATE_VERSION,
    title: settings.slipTitle,
    company: {
      name: company.name,
      legalName: company.legalName,
      email: company.contact.email,
      phone: company.contact.phone,
      address: company.contact.address,
      website: company.contact.website,
    },
    payslipNo: payslipNumber(emp.employeeCode, run.periodMonth, args.revision),
    revision: args.revision,
    supersedes: args.supersedes,
    period: { month: run.periodMonth.slice(0, 7), label: periodLabel(run.periodMonth), from: run.periodMonth, to: monthEnd(run.periodMonth) },
    payDate: run.payDate,
    employee: {
      code: emp.employeeCode,
      // "Employee Name" on the slip = LEGAL name as on the CNIC/passport, frozen at publish
      // (BUILD-CONTRACT §9, SALARY-SLIP-SPEC). Never the work name/pseudonym.
      name: legalFullName(emp),
      designation: emp.designation,
      department: emp.department,
      dateOfJoining: emp.dateOfJoining,
      workLocation: WORK_LOCATION_LABELS[emp.workLocation] ?? emp.workLocation,
      employmentType: EMPLOYMENT_TYPE_LABELS[emp.employmentType] ?? emp.employmentType,
      paymentMode: PAYMENT_MODE_LABELS[emp.paymentMode] ?? emp.paymentMode,
      bankName: emp.bankName,
      accountMasked: emp.bankAccountLast4 ? maskLast4(emp.bankAccountLast4) : null,
    },
    currency: base,
    earnings,
    deductions,
    totals: { gross: totals.gross.amount, deductions: totals.deductions.amount, net: totals.net.amount },
    netInWords: amountInWords(totals.net),
    pkr:
      disb && rateStr
        ? { amount: disb.d.pkrAmountMinor, currency: payout, rate: rateStr, transferredOn: disb.d.transferredOn, reference: disb.d.reference, rail: disb.d.rail }
        : null,
    ...(settlement ? { settlement } : {}),
    attendance: {
      workingDays: item.workingDays,
      lopDaysTenths: item.lopDaysTenths,
      paidDaysTenths: Math.max(0, item.workingDays * 10 - item.lopDaysTenths),
      leaveBalanceTenths: item.leaveBalanceTenths,
    },
    lopFormula: lopFormulaText(item.lopDaysTenths, item.workingDays, lopBasis),
    ...(payNote ? { payNote } : {}),
    ytd: {
      year: Number(run.periodMonth.slice(0, 4)),
      gross: prev.gross + totals.gross.amount,
      deductions: prev.deductions + totals.deductions.amount,
      net: prev.net + totals.net.amount,
      tax: prev.tax + tax,
    },
    footerNote: settings.footerNote,
    signatory: { ...(await resolveSignatory(settings, conn)), signatureImage, stampImage },
    show: { ...DEFAULT_SHOW, ...settings.show },
    issuedAt: new Date().toISOString(),
  };
  return { snapshot, employeeId: item.employeeId, periodMonth: run.periodMonth, tax };
}

async function insertSlip(
  tx: DbOrTx,
  actor: Actor,
  args: { runId: string; itemId: string; snapshot: SlipSnapshot; employeeId: string; periodMonth: string; tax: number; supersedesId: string | null; reason: string | null },
) {
  const sha = hashSnapshot(args.snapshot);
  const [slip] = await tx
    .insert(salarySlips)
    .values({
      runId: args.runId,
      itemId: args.itemId,
      employeeId: args.employeeId,
      periodMonth: args.periodMonth,
      payslipNo: args.snapshot.payslipNo,
      revision: args.snapshot.revision,
      supersedesId: args.supersedesId,
      correctionReason: args.reason,
      netMinor: args.snapshot.totals.net,
      currency: args.snapshot.currency,
      grossMinor: args.snapshot.totals.gross,
      deductionsMinor: args.snapshot.totals.deductions,
      taxMinor: args.tax,
      snapshot: args.snapshot as unknown as Record<string, unknown>,
      snapshotSha256: sha,
      verifyCode: verifyCodeFromHash(sha),
      templateVersion: args.snapshot.templateVersion,
      issuedBy: actor.kind === "user" ? actor.employeeId : null,
    })
    .returning();
  await enqueueJob(tx, RENDER_SLIP_JOB, { slipId: slip.id }, { singletonKey: `slip:${slip.id}` });
  return slip;
}

/** Reconciled → Published: freeze a snapshot per employee and queue one-time PDF renders (PAY-07). */
export async function publishRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.publish");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["reconciled"], "publish slips");
    // Slips publish in period order: each slip freezes a year-to-date total built from the
    // slips already published, so an earlier month must be out first.
    const prev = await previousRun(tx, run.periodMonth);
    if (prev && !runIsAtLeast(prev, "published")) {
      throw new ConflictError(`Publish the ${periodLabel(prev.periodMonth)} slips first. Runs publish in period order so year-to-date totals include every month.`);
    }
    const items = await tx
      .select({ id: payrollItems.id, employeeId: payrollItems.employeeId, code: employees.employeeCode })
      .from(payrollItems)
      .innerJoin(employees, eq(employees.id, payrollItems.employeeId))
      .where(eq(payrollItems.runId, run.id))
      .orderBy(asc(employees.employeeCode));
    await assertLegalNamesVerified(
      tx,
      items.map((i) => i.employeeId),
    );
    let count = 0;
    for (const it of items) {
      const built = await buildSnapshot(tx, { runId: run.id, itemId: it.id, revision: 0, supersedes: null });
      await insertSlip(tx, actor, { runId: run.id, itemId: it.id, ...built, supersedesId: null, reason: null });
      count++;
    }
    await tx.update(payrollRuns).set({ status: "published", publishedAt: new Date(), publishedBy: actor.employeeId }).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.run.publish", { type: "payroll_run", id: run.id }, { slips: count }, { tx, sensitive: true });
    return { slips: count };
  });
}

/** Thrown when another worker holds a slip's render claim; the job retries later. */
export class SlipRenderBusyError extends Error {
  constructor() {
    super("Another worker is rendering this slip; retrying later.");
    this.name = "SlipRenderBusyError";
  }
}

/**
 * Render one slip PDF from its frozen snapshot and attach it ONCE (worker job). Idempotent:
 * a slip that already has a PDF is never re-rendered. Duplicate jobs (at-least-once
 * delivery, retries, concurrency 2) are serialized by a per-slip advisory lock CLAIMED
 * before Chrome starts: the loser throws `SlipRenderBusyError` (pg-boss retries it and the
 * retry finds the PDF), so no second render and no orphan immutable file. Notifies the
 * employee on first render.
 */
export async function renderSlip(slipId: string): Promise<{ rendered: boolean }> {
  const [slip] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipId));
  if (!slip) throw new NotFoundError("Slip not found.");
  if (!slip.pdfFileId) {
    let claimed = false;
    try {
      await db.transaction(async (tx) => {
        const lock = await tx.execute<{ ok: boolean }>(sql`SELECT pg_try_advisory_xact_lock(hashtext(${`kw.slip_render:${slip.id}`})) AS ok`);
        if (!lock.rows[0]?.ok) throw new SlipRenderBusyError();
        claimed = true;
        // Re-read under the claim: a concurrent job may have finished first.
        const [current] = await tx.select({ pdfFileId: salarySlips.pdfFileId }).from(salarySlips).where(eq(salarySlips.id, slip.id));
        if (current?.pdfFileId) return;
        const snapshot = slip.snapshot as unknown as SlipSnapshot;
        const [fontCss, logoDataUrl] = await Promise.all([printFontFaceCss(), brandLogoDataUrl("horizontal-light")]);
        const document = withVerifyCode(renderSlipHtml(snapshot, { fontCss, logoDataUrl }), slip.verifyCode);
        // Payslips are A4 (BUILD-CONTRACT §11), passed explicitly; static print fonts (no Type 3).
        const pdf = await renderPdf(document, { title: `${snapshot.title} ${snapshot.payslipNo}`, format: PAGE_SIZES[pageSizeFor("payslip")].format });
        const file = await storeFile(null, {
          ownerKind: "payroll.slip",
          ownerId: slip.id,
          filename: `${snapshot.payslipNo}.pdf`,
          body: pdf.bytes,
          allowedTypes: ["application/pdf"],
          maxBytes: 20 * 1024 * 1024,
          immutable: true,
          tx,
        });
        await tx
          .update(salarySlips)
          .set({ pdfFileId: file.id, pdfSha256: pdf.sha256, renderedAt: new Date(), renderError: null, renderAttempts: slip.renderAttempts + 1 })
          .where(and(eq(salarySlips.id, slip.id), isNull(salarySlips.pdfFileId)));
        await audit(null, "payroll.slip.render", { type: "salary_slip", id: slip.id }, { pages: pdf.pages, engine: pdf.engine }, { tx });
      });
    } catch (err) {
      if (!claimed) throw err;
      await db
        .update(salarySlips)
        .set({ renderError: String((err as Error)?.message ?? err).slice(0, 500), renderAttempts: slip.renderAttempts + 1 })
        .where(and(eq(salarySlips.id, slip.id), isNull(salarySlips.pdfFileId)));
      throw err;
    }
  }
  const [fresh] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipId));
  if (fresh.pdfFileId && !fresh.notifiedAt) {
    await db.transaction(async (tx) => {
      const updated = await tx
        .update(salarySlips)
        .set({ notifiedAt: new Date() })
        .where(and(eq(salarySlips.id, fresh.id), isNull(salarySlips.notifiedAt)))
        .returning({ id: salarySlips.id });
      if (!updated.length) return;
      const label = periodLabel(fresh.periodMonth);
      await notify(
        {
          to: [fresh.employeeId],
          type: fresh.revision > 0 ? "payroll.slip.revised" : "payroll.slip.ready",
          title: fresh.revision > 0 ? `Your salary slip for ${label} was revised` : `Your salary slip for ${label} is ready`,
          body: fresh.revision > 0 ? "A corrected slip replaces the earlier one. Both stay in your salary history." : "Download it and confirm you received the transfer.",
          href: `/my/salary?slip=${fresh.id}`,
          entity: { type: "salary_slip", id: fresh.id },
          dedupeKey: `slip:${fresh.id}`,
        },
        tx,
      );
    });
  }
  return { rendered: true };
}

export async function retrySlipRender(actor: Actor, slipId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.publish");
  const [slip] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipId));
  if (!slip) throw new NotFoundError("Slip not found.");
  if (slip.pdfFileId) throw new ConflictError("This slip is already rendered.");
  await enqueueJob(db, RENDER_SLIP_JOB, { slipId: slip.id }, { singletonKey: `slip-retry:${slip.id}:${slip.renderAttempts}` });
  await audit(actor, "payroll.slip.render_retry", { type: "salary_slip", id: slip.id });
}

/** Correction = new linked revision; the original stays visible and untouched (PAY-08). */
export async function issueSlipCorrection(actor: Actor, input: { slipId: string; reason: string; lines: { lineTypeId: string; amount: string }[] }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.publish");
  const reason = input.reason?.trim();
  if (!reason || reason.length < 8) throw new DomainError("Explain the correction (at least a short sentence).", { reason: ["Required"] });
  return db.transaction(async (tx) => {
    const [slip] = await tx.select().from(salarySlips).where(eq(salarySlips.id, input.slipId));
    if (!slip) throw new NotFoundError("Slip not found.");
    const run = await loadRun(tx, slip.runId, { forUpdate: true });
    assertRunStatus(run, ["published", "closed"], "correct a slip");
    const [latest] = await tx
      .select()
      .from(salarySlips)
      .where(eq(salarySlips.itemId, slip.itemId))
      .orderBy(desc(salarySlips.revision))
      .limit(1);
    if (latest.id !== slip.id) throw new ConflictError(`Correct the latest revision (${latest.payslipNo}) instead.`);
    const types = await tx.select().from(payLineTypes);
    const amounts = new Map<string, number>();
    const fieldErrors: Record<string, string[]> = {};
    for (const l of input.lines) {
      const t = types.find((x) => x.id === l.lineTypeId);
      // The LOP line is never typed: it is recomputed below from the corrected fixed earnings.
      if (!t || t.code === LOP_CODE || !l.amount?.trim()) continue;
      try {
        const m = fromMajor(l.amount, asCurrency(slip.currency));
        if (m.amount < 0) throw new Error("negative");
        if (m.amount > 0) amounts.set(t.id, m.amount);
      } catch {
        fieldErrors[`line.${t.id}`] = ["Enter an amount like 250.00"];
      }
    }
    if (Object.keys(fieldErrors).length) throw new DomainError("Some amounts are not valid.", fieldErrors);
    const prevSnap = slip.snapshot as unknown as SlipSnapshot;
    // LOP = fixed monthly earnings ÷ basis days × the frozen LOP days, exactly as the slip's
    // printed formula says, using the basis the original slip was computed with.
    const [item] = await tx.select().from(payrollItems).where(eq(payrollItems.id, slip.itemId));
    const settings = await getPayrollSettingsRow(tx);
    const lopType = types.find((t) => t.code === LOP_CODE);
    const lopBaseCodes = new Set(types.filter((t) => t.kind === "earning" && t.lopBase).map((t) => t.code));
    const baseOf = (lines: { code: string; amount: number }[]) =>
      money(
        lines.filter((l) => lopBaseCodes.has(l.code)).reduce((a, l) => a + l.amount, 0),
        asCurrency(slip.currency),
      );
    const prevLop = prevSnap.deductions.find((d) => d.code === LOP_CODE)?.amount ?? 0;
    const prevBase = baseOf(prevSnap.earnings);
    const basis =
      (["working_days", "calendar_30"] as const).find((b) => item.lopDaysTenths > 0 && lopDeduction(prevBase, item.lopDaysTenths, item.workingDays, b).amount === prevLop) ??
      settings.lopBasis;
    if (lopType) {
      const newBase = baseOf(types.filter((t) => amounts.has(t.id)).map((t) => ({ code: t.code, amount: amounts.get(t.id)! })));
      const lop = lopDeduction(newBase, item.lopDaysTenths, item.workingDays, basis);
      if (lop.amount > 0) amounts.set(lopType.id, lop.amount);
      else amounts.delete(lopType.id);
    }
    const built = await buildSnapshot(tx, {
      runId: run.id,
      itemId: slip.itemId,
      revision: slip.revision + 1,
      supersedes: { payslipNo: slip.payslipNo, reason },
      overrideAmounts: amounts,
      lopBasis: basis,
    });
    if (built.snapshot.totals.net < 0) throw new DomainError("Deductions cannot exceed gross earnings.");
    if (canonicalJson([prevSnap.earnings, prevSnap.deductions]) === canonicalJson([built.snapshot.earnings, built.snapshot.deductions])) {
      throw new DomainError("Nothing changed. Adjust at least one amount to issue a correction.");
    }
    const created = await insertSlip(tx, actor, { runId: run.id, itemId: slip.itemId, ...built, supersedesId: slip.id, reason });
    await audit(actor, "payroll.slip.correct", { type: "salary_slip", id: created.id }, { supersedes: slip.id, reason }, { tx, sensitive: true });
    return { id: created.id, payslipNo: created.payslipNo };
  });
}

/** Published → Closed once every slip is rendered and no discrepancy is open. */
export async function closeRun(actor: Actor, runId: string) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.publish");
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, runId, { forUpdate: true });
    assertRunStatus(run, ["published"], "close it");
    const [pending] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(salarySlips)
      .where(and(eq(salarySlips.runId, run.id), isNull(salarySlips.pdfFileId)));
    if (pending.n > 0) throw new DomainError(`${pending.n} slip PDF(s) are still rendering. Close the run once they are ready.`);
    const [open] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(disbursementAcks)
      .innerJoin(disbursements, eq(disbursements.id, disbursementAcks.disbursementId))
      // Open reports, and "received" acks whose stated amount does not match the transfer.
      .where(and(eq(disbursements.runId, run.id), openProblemSql));
    if (open.n > 0) throw new DomainError(`Resolve ${open.n} open discrepancy report(s) before closing the run.`);
    await tx.update(payrollRuns).set({ status: "closed", closedAt: new Date(), closedBy: actor.employeeId }).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.run.close", { type: "payroll_run", id: run.id }, {}, { tx, sensitive: true });
  });
}

// ============================================================ staff views

export interface RunSlipDTO {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  payslipNo: string;
  revision: number;
  supersededBy: string | null;
  correctionReason: string | null;
  net: Money;
  verifyCode: string;
  rendered: boolean;
  renderError: string | null;
  issuedAt: Date;
  ack: { kind: "received" | "discrepancy"; at: Date; resolved: boolean; message: string | null; id: string } | null;
  lines: { lineTypeId: string; label: string; kind: "earning" | "deduction"; amount: number }[];
}

export async function listRunSlips(actor: Actor, runId: string): Promise<RunSlipDTO[]> {
  requirePayrollStaff(actor);
  const rows = await db
    .select({ s: salarySlips, name: legalWithWorkSql(), code: employees.employeeCode })
    .from(salarySlips)
    .innerJoin(employees, eq(employees.id, salarySlips.employeeId))
    .where(eq(salarySlips.runId, runId))
    .orderBy(asc(employees.employeeCode), asc(salarySlips.revision));
  const disb = await db
    .select({ id: disbursements.id, itemId: disbursements.itemId })
    .from(disbursements)
    .where(and(eq(disbursements.runId, runId), isNull(disbursements.voidedAt)));
  const acks = disb.length
    ? await db
        .select()
        .from(disbursementAcks)
        .where(
          inArray(
            disbursementAcks.disbursementId,
            disb.map((d) => d.id),
          ),
        )
        .orderBy(desc(disbursementAcks.createdAt))
    : [];
  const disbByItem = new Map(disb.map((d) => [d.itemId, d.id]));
  const types = await db.select({ id: payLineTypes.id, code: payLineTypes.code }).from(payLineTypes);
  const idByCode = new Map(types.map((t) => [t.code, t.id]));
  const supersededBy = new Map(rows.filter((r) => r.s.supersedesId).map((r) => [r.s.supersedesId!, r.s.payslipNo]));
  return rows.map(({ s, name, code }) => {
    const dId = disbByItem.get(s.itemId);
    const ack = acks.find((a) => a.disbursementId === dId) ?? null;
    const snap = s.snapshot as unknown as SlipSnapshot;
    return {
      id: s.id,
      employeeId: s.employeeId,
      employeeName: name,
      employeeCode: code,
      payslipNo: s.payslipNo,
      revision: s.revision,
      supersededBy: supersededBy.get(s.id) ?? null,
      correctionReason: s.correctionReason,
      net: money(s.netMinor, asCurrency(s.currency)),
      verifyCode: s.verifyCode,
      rendered: Boolean(s.pdfFileId),
      renderError: s.renderError,
      issuedAt: s.issuedAt,
      ack: ack ? { id: ack.id, kind: ack.kind, at: ack.createdAt, resolved: Boolean(ack.resolvedAt), message: ack.message } : null,
      lines: [
        ...snap.earnings.map((l) => ({ lineTypeId: idByCode.get(l.code) ?? l.code, label: l.label, kind: "earning" as const, amount: l.amount })),
        ...snap.deductions.map((l) => ({ lineTypeId: idByCode.get(l.code) ?? l.code, label: l.label, kind: "deduction" as const, amount: l.amount })),
      ],
    };
  });
}

/** Mint a 60-second download URL for a slip PDF (file policy re-checks ownership). */
export async function getSlipDownloadUrl(actor: Actor, slipId: string) {
  const [slip] = await db.select().from(salarySlips).where(eq(salarySlips.id, slipId));
  if (!slip) throw new NotFoundError("Slip not found.");
  if (!slip.pdfFileId) throw new ConflictError("This slip PDF is still being prepared. Try again in a minute.");
  return createFileUrl(actor, slip.pdfFileId);
}

export async function getEvidenceDownloadUrl(actor: Actor, input: { kind: "remittance" | "disbursement"; id: string }) {
  if (input.kind === "remittance") {
    const [r] = await db.select({ f: remittances.proofFileId }).from(remittances).where(eq(remittances.id, input.id));
    if (!r) throw new NotFoundError("Proof not found.");
    return createFileUrl(actor, r.f);
  }
  const [d] = await db.select({ f: disbursements.proofFileId }).from(disbursements).where(eq(disbursements.id, input.id));
  if (!d) throw new NotFoundError("Proof not found.");
  return createFileUrl(actor, d.f);
}

/** Verify a printed slip by payslip number + verification code (payroll staff). */
export async function verifySlip(actor: Actor, input: { payslipNo: string; code: string }) {
  requirePayrollStaff(actor);
  const [slip] = await db
    .select({ s: salarySlips, name: legalNameSql() })
    .from(salarySlips)
    .innerJoin(employees, eq(employees.id, salarySlips.employeeId))
    .where(eq(salarySlips.payslipNo, input.payslipNo.trim().toUpperCase()));
  await auditRead(actor, "payroll.slip.verify", { type: "salary_slip", id: slip?.s.id ?? null }, { payslipNo: input.payslipNo.trim() });
  if (!slip) return { valid: false as const, reason: "No slip has this number." };
  const code = input.code.trim().toUpperCase();
  if (code !== slip.s.verifyCode) return { valid: false as const, reason: "The verification code does not match this slip." };
  const [newer] = await db
    .select({ payslipNo: salarySlips.payslipNo })
    .from(salarySlips)
    .where(and(eq(salarySlips.itemId, slip.s.itemId), sql`${salarySlips.revision} > ${slip.s.revision}`))
    .orderBy(desc(salarySlips.revision))
    .limit(1);
  return {
    valid: true as const,
    payslipNo: slip.s.payslipNo,
    employee: slip.name,
    period: periodLabel(slip.s.periodMonth),
    net: money(slip.s.netMinor, asCurrency(slip.s.currency)),
    issuedAt: slip.s.issuedAt,
    supersededBy: newer?.payslipNo ?? null,
    sha256: slip.s.snapshotSha256,
  };
}

// ============================================================ employee self-service (PAY-09/10)

export interface MySlipDTO {
  id: string;
  /** Legal name printed on the slip (snapshot at publish). Only ever the viewer's own. */
  employeeName: string;
  periodMonth: string;
  periodLabel: string;
  payslipNo: string;
  revision: number;
  supersededBy: string | null;
  correctionReason: string | null;
  gross: Money;
  deductions: Money;
  net: Money;
  issuedAt: Date;
  rendered: boolean;
  payDate: string;
  /** The slip's printed content (presentation only), so the salary page can lay it out as a paper sheet. */
  sheet: {
    verifyCode: string;
    employee: { code: string; designation: string; department: string; bankName: string | null; accountMasked: string | null };
    earnings: { code: string; label: string; amount: number }[];
    deductions: { code: string; label: string; amount: number }[];
    netInWords: string;
    attendance: { workingDays: number; lopDaysTenths: number; paidDaysTenths: number; leaveBalanceTenths: number | null } | null;
    ytd: { year: number; gross: number; deductions: number; net: number; tax: number } | null;
    show: { attendance: boolean; ytd: boolean; bankDetails: boolean; pkrReference: boolean };
  };
  transfer: {
    id: string;
    pkr: Money;
    rate: string;
    transferredOn: string;
    rail: string;
    reference: string;
    acks: { id: string; kind: "received" | "discrepancy"; at: Date; message: string | null; statedPkr: Money | null; resolvedAt: Date | null; resolution: string | null }[];
  } | null;
}

export async function listMySalary(actor: Actor): Promise<MySlipDTO[]> {
  authorize(actor, "salary.self");
  const rows = await db
    .select({ s: salarySlips, payDate: payrollRuns.payDate, payout: payrollRuns.payoutCurrency })
    .from(salarySlips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, salarySlips.runId))
    .where(
      and(
        eq(salarySlips.employeeId, actor.employeeId),
        whereScoped(actor, "salary.self", salarySlips.employeeId),
        isNotNull(salarySlips.pdfFileId),
        inArray(payrollRuns.status, ["published", "closed"]),
      ),
    )
    .orderBy(desc(salarySlips.periodMonth), desc(salarySlips.revision));
  const itemIds = [...new Set(rows.map((r) => r.s.itemId))];
  const disb = itemIds.length
    ? await db
        .select({ d: disbursements, rate: remittances.effectiveRate })
        .from(disbursements)
        .innerJoin(remittances, eq(remittances.id, disbursements.remittanceId))
        .where(and(inArray(disbursements.itemId, itemIds), isNull(disbursements.voidedAt), eq(disbursements.employeeId, actor.employeeId)))
    : [];
  const acks = disb.length
    ? await db
        .select()
        .from(disbursementAcks)
        .where(
          inArray(
            disbursementAcks.disbursementId,
            disb.map((d) => d.d.id),
          ),
        )
        .orderBy(desc(disbursementAcks.createdAt))
    : [];
  const supersededBy = new Map(rows.filter((r) => r.s.supersedesId).map((r) => [r.s.supersedesId!, r.s.payslipNo]));
  await auditRead(actor, "salary.self.read", { type: "employee", id: actor.employeeId }, { slips: rows.length });
  return rows.map(({ s, payDate, payout: payoutCode }) => {
    const payout = asCurrency(payoutCode, asCurrency(s.currency));
    const d = disb.find((x) => x.d.itemId === s.itemId);
    const snap = s.snapshot as unknown as SlipSnapshot;
    return {
      id: s.id,
      employeeName: snap.employee?.name ?? "",
      sheet: {
        verifyCode: s.verifyCode,
        employee: {
          code: snap.employee?.code ?? "",
          designation: snap.employee?.designation ?? "",
          department: snap.employee?.department ?? "",
          bankName: snap.employee?.bankName ?? null,
          accountMasked: snap.employee?.accountMasked ?? null,
        },
        earnings: (snap.earnings ?? []).map((l) => ({ code: l.code, label: l.label, amount: l.amount })),
        deductions: (snap.deductions ?? []).map((l) => ({ code: l.code, label: l.label, amount: l.amount })),
        netInWords: snap.netInWords ?? "",
        attendance: snap.attendance ?? null,
        ytd: snap.ytd ?? null,
        show: {
          attendance: snap.show?.attendance ?? true,
          ytd: snap.show?.ytd ?? true,
          bankDetails: snap.show?.bankDetails ?? true,
          pkrReference: snap.show?.pkrReference ?? true,
        },
      },
      periodMonth: s.periodMonth,
      periodLabel: periodLabel(s.periodMonth),
      payslipNo: s.payslipNo,
      revision: s.revision,
      supersededBy: supersededBy.get(s.id) ?? null,
      correctionReason: s.correctionReason,
      gross: money(s.grossMinor, asCurrency(s.currency)),
      deductions: money(s.deductionsMinor, asCurrency(s.currency)),
      net: money(s.netMinor, asCurrency(s.currency)),
      issuedAt: s.issuedAt,
      rendered: Boolean(s.pdfFileId),
      payDate,
      transfer: d
        ? {
            id: d.d.id,
            pkr: money(d.d.pkrAmountMinor, payout),
            rate: `${d.rate.split(".")[0]}.${(d.rate.split(".")[1] ?? "").slice(0, 6).padEnd(6, "0")}`,
            transferredOn: d.d.transferredOn,
            rail: d.d.rail,
            reference: d.d.reference,
            acks: acks
              .filter((a) => a.disbursementId === d.d.id)
              .map((a) => ({
                id: a.id,
                kind: a.kind,
                at: a.createdAt,
                message: a.message,
                statedPkr: a.statedPkrMinor === null ? null : money(a.statedPkrMinor, payout),
                resolvedAt: a.resolvedAt,
                resolution: a.resolution,
              })),
          }
        : null,
    };
  });
}

/** "I received X" or "Something is wrong" on the employee's own published transfer (PAY-10). */
export async function acknowledgeDisbursement(
  actor: Actor,
  input: { disbursementId: string; kind: "received" | "discrepancy"; statedPkr?: string | null; message?: string | null },
) {
  assertWritable(actor);
  authorize(actor, "salary.self");
  return db.transaction(async (tx) => {
    const [d] = await tx
      .select({ d: disbursements, status: payrollRuns.status, period: payrollRuns.periodMonth, payout: payrollRuns.payoutCurrency })
      .from(disbursements)
      .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
      .where(eq(disbursements.id, input.disbursementId));
    if (!d || d.d.voidedAt) throw new NotFoundError("Transfer not found.");
    if (d.d.employeeId !== actor.employeeId) {
      await audit(actor, "payroll.ack.create", { type: "disbursement", id: input.disbursementId }, {}, { tx, outcome: "denied" });
      throw new ForbiddenError("You can only confirm your own transfers.");
    }
    if (!["published", "closed"].includes(d.status)) throw new ConflictError("This transfer is not published yet.");
    const existing = await tx.select().from(disbursementAcks).where(eq(disbursementAcks.disbursementId, d.d.id));
    if (input.kind === "received" && existing.some((a) => a.kind === "received")) throw new ConflictError("You already confirmed this transfer.");
    // A discrepancy can still be raised after a confirmation (the bank may reverse a credit),
    // but only one open report at a time.
    if (input.kind === "discrepancy" && existing.some((a) => isOpenProblem(a, d.d.pkrAmountMinor))) {
      throw new ConflictError("You already reported a problem with this transfer. Payroll will reply soon.");
    }
    const payout = asCurrency(d.payout);
    let stated: Money | null = null;
    if (input.statedPkr?.trim()) {
      try {
        stated = fromMajor(input.statedPkr, payout);
        if (stated.amount < 0) throw new Error("neg");
      } catch {
        throw new DomainError(`Enter the ${payout} amount you received, like 280150.`, { statedPkr: ["Invalid amount"] });
      }
    }
    let message = input.message?.trim() || null;
    if (input.kind === "discrepancy" && !message) throw new DomainError("Describe what is wrong so payroll can check it.", { message: ["Required"] });
    let kind: "received" | "discrepancy" = input.kind;
    if (input.kind === "received") {
      stated = stated ?? money(d.d.pkrAmountMinor, payout);
      // "I received X" with a DIFFERENT X is the independent check PAY-10 exists for
      // (PITFALLS C5): record it as a discrepancy and alert payroll and the owner.
      if (stated.amount !== d.d.pkrAmountMinor) {
        kind = "discrepancy";
        const fact = `I received ${fmtMoneyCode(stated)}, but the transfer is recorded as ${fmtMoneyCode(money(d.d.pkrAmountMinor, payout))}.`;
        message = message ? `${fact} ${message}` : fact;
      }
    }
    const [ack] = await tx
      .insert(disbursementAcks)
      .values({ disbursementId: d.d.id, employeeId: actor.employeeId, kind, statedPkrMinor: stated?.amount ?? null, message })
      .returning();
    await audit(
      actor,
      `payroll.ack.${kind}`,
      { type: "disbursement", id: d.d.id },
      { ackId: ack.id, statedDiffers: input.kind === "received" && kind === "discrepancy" },
      { tx, sensitive: true },
    );
    const label = periodLabel(d.period);
    if (kind === "discrepancy") {
      const staff = [...new Set([...(await employeesWithPermission("payroll.disburse", tx)), ...(await employeesWithPermission("payroll.approve", tx))])];
      await notify(
        {
          to: staff,
          type: "payroll.discrepancy.raised",
          title: `${actor.name} reported a problem with their ${label} transfer`,
          body: message ?? undefined,
          href: `/payroll/runs/${d.d.runId}?tab=slips`,
          entity: { type: "disbursement", id: d.d.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    } else if (d.d.recordedBy) {
      await notify(
        {
          to: [d.d.recordedBy],
          type: "payroll.disbursement.acknowledged",
          title: `${actor.name} confirmed receiving their ${label} transfer`,
          href: `/payroll/runs/${d.d.runId}?tab=slips`,
          entity: { type: "disbursement", id: d.d.id },
          actorId: actor.employeeId,
        },
        tx,
      );
    }
    return { id: ack.id, kind };
  });
}

/**
 * An acknowledgement payroll must still look at: an unresolved discrepancy, or a (legacy)
 * "received" whose stated amount differs from the recorded transfer.
 */
function isOpenProblem(a: { kind: "received" | "discrepancy"; resolvedAt: Date | null; statedPkrMinor: number | null }, pkrAmountMinor: number): boolean {
  if (a.resolvedAt) return false;
  return a.kind === "discrepancy" || (a.statedPkrMinor !== null && a.statedPkrMinor !== pkrAmountMinor);
}

/** SQL twin of `isOpenProblem` (acks joined to their disbursement). */
const openProblemSql = sql`${disbursementAcks.resolvedAt} IS NULL AND (${disbursementAcks.kind} = 'discrepancy' OR (${disbursementAcks.statedPkrMinor} IS NOT NULL AND ${disbursementAcks.statedPkrMinor} <> ${disbursements.pkrAmountMinor}))`;

export async function resolveDiscrepancy(actor: Actor, input: { ackId: string; resolution: string }) {
  assertWritable(actor);
  if (!canPayroll(actor, "payroll.disburse") && !canPayroll(actor, "payroll.approve")) throw new ForbiddenError("Only payroll staff can resolve discrepancies.");
  const resolution = input.resolution?.trim();
  if (!resolution) throw new DomainError("Write the resolution the employee will see.", { resolution: ["Required"] });
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ ack: disbursementAcks, pkr: disbursements.pkrAmountMinor })
      .from(disbursementAcks)
      .innerJoin(disbursements, eq(disbursements.id, disbursementAcks.disbursementId))
      .where(eq(disbursementAcks.id, input.ackId))
      .for("update", { of: disbursementAcks });
    const ack = row?.ack;
    if (!ack || (ack.kind !== "discrepancy" && !isOpenProblem(ack, row.pkr))) throw new NotFoundError("Discrepancy not found.");
    if (ack.resolvedAt) throw new ConflictError("This discrepancy is already resolved.");
    await tx.update(disbursementAcks).set({ resolvedAt: new Date(), resolvedBy: actor.employeeId, resolution }).where(eq(disbursementAcks.id, ack.id));
    await audit(actor, "payroll.discrepancy.resolve", { type: "disbursement_ack", id: ack.id }, {}, { tx, sensitive: true });
    await notify(
      {
        to: [ack.employeeId],
        type: "payroll.discrepancy.resolved",
        title: "Payroll replied to your transfer report",
        body: resolution,
        href: "/my/salary",
        entity: { type: "disbursement_ack", id: ack.id },
        actorId: actor.employeeId,
      },
      tx,
    );
  });
}

/** Open discrepancy reports across runs (payroll staff dashboard/queue). */
export async function listOpenDiscrepancies(actor: Actor) {
  requirePayrollStaff(actor);
  return db
    .select({
      id: disbursementAcks.id,
      message: disbursementAcks.message,
      createdAt: disbursementAcks.createdAt,
      employeeName: legalWithWorkSql(),
      runId: disbursements.runId,
      periodMonth: payrollRuns.periodMonth,
    })
    .from(disbursementAcks)
    .innerJoin(disbursements, eq(disbursements.id, disbursementAcks.disbursementId))
    .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
    .innerJoin(employees, eq(employees.id, disbursementAcks.employeeId))
    .where(openProblemSql)
    .orderBy(desc(disbursementAcks.createdAt));
}

/** HTML preview of the slip layout with current settings (sandboxed iframe on the settings page). */
export async function previewSlipHtml(actor: Actor): Promise<string> {
  requirePayrollStaff(actor);
  const settings = await getPayrollSettingsRow();
  const [latest] = await db.select().from(salarySlips).where(isNotNull(salarySlips.pdfFileId)).orderBy(desc(salarySlips.issuedAt)).limit(1);
  const company = await getCompany();
  const [signatureImage, stampImage] = await Promise.all([readStoredImage(settings.signatureFileId), readStoredImage(settings.stampFileId)]);
  const base = latest ? (latest.snapshot as unknown as SlipSnapshot) : null;
  const cat = await catalogue(db);
  // The sample follows the company currencies; the payout line uses an illustrative rate.
  const region = await loadRegion();
  const slipCurrency = region.baseCurrency;
  const samplePayout = isCrossBorder(region) ? { amount: convert(money(100_000, slipCurrency), "10.000000", payoutCurrencyOf(region), "half-up").amount, currency: payoutCurrencyOf(region), rate: "10.000000" } : null;
  const sample: SlipSnapshot = {
    ...(base ?? {
      v: 1,
      templateVersion: SLIP_TEMPLATE_VERSION,
      // Clearly fictitious sample: never a real person's name, code or bank details.
      payslipNo: "EMP-000-202611",
      revision: 0,
      supersedes: null,
      period: { month: "2026-11", label: "November 2026", from: "2026-11-01", to: "2026-11-30" },
      payDate: "2026-11-30",
      employee: {
        code: "EMP-000",
        name: "Sample Employee",
        designation: "Software Engineer",
        department: "Technical Delivery",
        dateOfJoining: "2026-01-01",
        workLocation: "Remote",
        employmentType: "Full Time",
        paymentMode: "Bank Transfer",
        bankName: "Example Bank",
        accountMasked: "•••• 0000",
      },
      currency: slipCurrency,
      earnings: slipLines(cat, "earning", new Map(cat.filter((c) => c.code === "basic").map((c) => [c.id, 100_000]))),
      deductions: slipLines(cat, "deduction", new Map()),
      totals: { gross: 100_000, deductions: 0, net: 100_000 },
      netInWords: amountInWords(money(100_000, slipCurrency)),
      pkr: samplePayout ? { ...samplePayout, transferredOn: "2026-11-28", reference: "BT-2611-0042", rail: "bank_transfer" } : null,
      attendance: { workingDays: 21, lopDaysTenths: 0, paidDaysTenths: 210, leaveBalanceTenths: 120 },
      lopFormula: null,
      ytd: { year: 2026, gross: 1_100_000, deductions: 0, net: 1_100_000, tax: 0 },
      issuedAt: new Date().toISOString(),
    }),
    title: settings.slipTitle,
    company: { name: company.name, legalName: company.legalName, ...company.contact },
    footerNote: settings.footerNote,
    signatory: { ...(await resolveSignatory(settings)), signatureImage, stampImage },
    show: { ...DEFAULT_SHOW, ...settings.show },
  };
  const [fontCss, logoDataUrl] = await Promise.all([printFontFaceCss(), brandLogoDataUrl("horizontal-light")]);
  return withVerifyCode(renderSlipHtml(sample, { fontCss, logoDataUrl }), latest?.verifyCode ?? "PREV-IEW0-00");
}

/** Upload the signatory's signature or the company e-stamp for slips (PAY-11). */
export async function uploadSlipAsset(actor: Actor, kind: "signature" | "stamp", file: { filename: string; body: Buffer } | null) {
  assertWritable(actor);
  if (!can(actor, "settings.manage") && !can(actor, "compensation.manage")) throw new ForbiddenError("Only admins can change the salary slip layout.");
  if (!file) throw new DomainError("Choose an image file.", { file: ["Required"] });
  await getPayrollSettingsRow();
  return db.transaction(async (tx) => {
    const stored = await storeFile(actor, {
      ownerKind: "payroll.slip-asset",
      ownerId: kind,
      filename: file.filename,
      body: file.body,
      allowedTypes: ["image/png", "image/jpeg", "image/webp"],
      maxBytes: 1024 * 1024,
      tx,
    });
    await tx
      .update(payrollSettings)
      .set(kind === "signature" ? { signatureFileId: stored.id, updatedBy: actor.employeeId } : { stampFileId: stored.id, updatedBy: actor.employeeId })
      .where(eq(payrollSettings.id, "payroll"));
    await audit(actor, `payroll.slip_asset.${kind}`, { type: "payroll_settings", id: "payroll" }, { fileId: stored.id }, { tx });
    return { fileId: stored.id };
  });
}

export async function removeSlipAsset(actor: Actor, kind: "signature" | "stamp") {
  assertWritable(actor);
  if (!can(actor, "settings.manage") && !can(actor, "compensation.manage")) throw new ForbiddenError("Only admins can change the salary slip layout.");
  await db
    .update(payrollSettings)
    .set(kind === "signature" ? { signatureFileId: null } : { stampFileId: null })
    .where(eq(payrollSettings.id, "payroll"));
  await audit(actor, `payroll.slip_asset.${kind}.remove`, { type: "payroll_settings", id: "payroll" });
}

/** Most recent rendered slip for the dashboard widget. */
export async function latestMySlip(actor: Actor) {
  if (!can(actor, "salary.self")) return null;
  const [row] = await db
    .select({ id: salarySlips.id, periodMonth: salarySlips.periodMonth, net: salarySlips.netMinor, currency: salarySlips.currency, payout: payrollRuns.payoutCurrency, payslipNo: salarySlips.payslipNo, itemId: salarySlips.itemId })
    .from(salarySlips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, salarySlips.runId))
    .where(and(eq(salarySlips.employeeId, actor.employeeId), isNotNull(salarySlips.pdfFileId), inArray(payrollRuns.status, ["published", "closed"])))
    .orderBy(desc(salarySlips.periodMonth), desc(salarySlips.revision))
    .limit(1);
  if (!row) return null;
  const [d] = await db
    .select({ id: disbursements.id, pkr: disbursements.pkrAmountMinor })
    .from(disbursements)
    .where(and(eq(disbursements.itemId, row.itemId), isNull(disbursements.voidedAt)));
  const acked = d ? (await db.select({ id: disbursementAcks.id }).from(disbursementAcks).where(eq(disbursementAcks.disbursementId, d.id))).length > 0 : false;
  const { currency, payout, ...rest } = row;
  return { ...rest, periodLabel: periodLabel(row.periodMonth), net: money(row.net, asCurrency(currency)), pkr: d ? money(d.pkr, asCurrency(payout, asCurrency(currency))) : null, acknowledged: acked };
}

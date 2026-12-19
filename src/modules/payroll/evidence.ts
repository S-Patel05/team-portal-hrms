import "server-only";
import { and, desc, eq, isNull, lt } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { audit, auditRead } from "@/platform/audit";
import { assertWritable } from "@/platform/authz/policy";
import type { Actor } from "@/platform/authz/actor";
import { employeesWithPermission } from "@/platform/approvals";
import { ConflictError, DomainError, NotFoundError } from "@/platform/errors";
import { notify } from "@/platform/notifications";
import { fmtMoneyCode } from "@/platform/money/display";
import { fromMajor, isCurrency, isWholeUnitCurrency, money, subtract, sum, zero, type Currency, type Money } from "@/platform/money";
import { storeFile } from "@/platform/storage";
import { files } from "@/platform/storage/schema";
import { employees } from "@/modules/org/schema";
import { legalNameSql } from "@/modules/org/legal-name";
import {
  disbursements,
  payrollItems,
  payrollReconciliations,
  payrollRuns,
  remittances,
  type disbursementRailEnum,
} from "./schema";
import { effectiveRate, expectedPayout, impliedRate, rateDeviationBps, reconcile, statusIndex, type ReconLine } from "./calc";
import { periodLabel } from "./slip";
import { assertRunStatus, authorizePayroll, getPayrollSettingsRow, loadRun, requirePayrollStaff, type RunRow } from "./internal";

/** Whole-unit rounding moves one expected transfer by at most half a unit (50 minor units). */
const ROUNDING_PER_ITEM_MINOR = 50;
/** Funding differences up to one unit come from the 6-dp run rate, not from the transfer. */
const FUNDING_TOLERANCE_MINOR = 100;

/** The two currencies a run was created with: net pay (base) and what salaries are paid out in. */
export function runCurrencies(run: Pick<RunRow, "currency" | "payoutCurrency">): { base: Currency; payout: Currency } {
  const base = isCurrency(run.currency) ? run.currency : "USD";
  const payout = isCurrency(run.payoutCurrency) ? run.payoutCurrency : base;
  return { base, payout };
}

/** "PKR 280,150" in validation messages. */
const amountText = (m: Money) => fmtMoneyCode(m);

/** Proofs: PDFs or images of the bank confirmation. */
export const PROOF_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const PROOF_MAX = 10 * 1024 * 1024;

export type Rail = (typeof disbursementRailEnum.enumValues)[number];

function normalizeRate(rate: string): string {
  const [w, f = ""] = rate.split(".");
  return `${w}.${f.slice(0, 6).padEnd(6, "0")}`;
}

function parseAmount(value: string | undefined | null, currency: Currency, field: string, opts: { allowZero?: boolean } = {}): Money {
  try {
    const m = fromMajor(value?.trim() || (opts.allowZero ? "0" : ""), currency);
    if (m.amount < 0 || (!opts.allowZero && m.amount === 0)) throw new Error("range");
    return m;
  } catch {
    throw new DomainError("Some amounts are not valid.", { [field]: [opts.allowZero ? "Enter zero or more" : "Enter an amount greater than zero"] });
  }
}

function parseOptionalRate(value: string | null | undefined, field: string): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (!/^\d{1,6}(\.\d{1,10})?$/.test(v)) throw new DomainError("Rates are decimal numbers like 280.15.", { [field]: ["Invalid rate"] });
  return v;
}

function isoDate(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) throw new DomainError("Pick a date.", { [field]: ["Required"] });
  return value;
}

// ============================================================ remittance (PAY-04)

export interface RemittanceInput {
  runId: string;
  sentOn: string;
  usdSent: string;
  usdFees: string;
  receivedOn: string;
  pkrReceived: string;
  pkrFees: string;
  bankReference: string;
  purposeCode?: string | null;
  prcNumber?: string | null;
  bankQuotedRate?: string | null;
  referenceRate?: string | null;
  senderLabel?: string | null;
  recipientLabel?: string | null;
  notes?: string | null;
}

/**
 * Record the money that funds a run (L1) with proof; the effective rate is derived, never typed.
 * Cross-border runs record what was sent, the fees, what arrived and when. A same-currency run
 * (payout currency = base currency) is a simple "funds ready" confirmation: the received amount and
 * date default to the amount and date given, fees to zero and the reference is optional (rate 1).
 */
export async function recordRemittance(actor: Actor, input: RemittanceInput, proof: { filename: string; body: Buffer } | null) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.disburse");
  if (!proof) throw new DomainError("Upload the proof of the transfer (bank confirmation).", { proof: ["Required"] });
  const { base, payout } = runCurrencies(await loadRun(db, input.runId));
  const domestic = base === payout;
  if (domestic) {
    input = {
      ...input,
      usdFees: input.usdFees?.trim() || "0",
      pkrFees: input.pkrFees?.trim() || "0",
      receivedOn: input.receivedOn?.trim() || input.sentOn,
      bankReference: input.bankReference?.trim() || "Funds confirmed",
    };
  }
  const usdSent = parseAmount(input.usdSent, base, "usdSent");
  const usdFees = parseAmount(input.usdFees, base, "usdFees", { allowZero: true });
  const pkrReceived = domestic && !input.pkrReceived?.trim() ? subtract(usdSent, usdFees) : parseAmount(input.pkrReceived, payout, "pkrReceived");
  const pkrFees = parseAmount(input.pkrFees, payout, "pkrFees", { allowZero: true });
  if (usdFees.amount >= usdSent.amount) throw new DomainError(`Sender fees must be less than the ${base} sent.`, { usdFees: ["Too high"] });
  const sentOn = isoDate(input.sentOn, "sentOn");
  const receivedOn = isoDate(input.receivedOn, "receivedOn");
  if (receivedOn < sentOn) throw new DomainError(`The ${payout} cannot arrive before the ${base} was sent.`, { receivedOn: ["Before the send date"] });
  const bankReference = input.bankReference?.trim();
  if (!bankReference) throw new DomainError("Add the bank reference.", { bankReference: ["Required"] });
  const rate = effectiveRate(pkrReceived, usdSent, usdFees);

  return db.transaction(async (tx) => {
    const run = await loadRun(tx, input.runId, { forUpdate: true });
    assertRunStatus(run, ["approved"], "record the remittance");
    const file = await storeFile(actor, {
      ownerKind: "payroll.remittance-proof",
      ownerId: run.id,
      filename: proof.filename,
      body: proof.body,
      allowedTypes: PROOF_TYPES,
      maxBytes: PROOF_MAX,
      immutable: true,
      tx,
    });
    const [rem] = await tx
      .insert(remittances)
      .values({
        runId: run.id,
        sentOn,
        usdSentMinor: usdSent.amount,
        usdFeesMinor: usdFees.amount,
        receivedOn,
        pkrReceivedMinor: pkrReceived.amount,
        pkrFeesMinor: pkrFees.amount,
        effectiveRate: rate,
        bankReference,
        purposeCode: input.purposeCode?.trim() || null,
        prcNumber: input.prcNumber?.trim() || null,
        bankQuotedRate: parseOptionalRate(input.bankQuotedRate, "bankQuotedRate"),
        referenceRate: parseOptionalRate(input.referenceRate, "referenceRate"),
        senderLabel: input.senderLabel?.trim() || null,
        recipientLabel: input.recipientLabel?.trim() || null,
        proofFileId: file.id,
        notes: input.notes?.trim() || null,
        recordedBy: actor.employeeId,
      })
      .returning();
    await tx.update(payrollRuns).set({ status: "funded", fundedAt: new Date() }).where(eq(payrollRuns.id, run.id));
    await audit(
      actor,
      "payroll.remittance.record",
      { type: "remittance", id: rem.id },
      { runId: run.id, proofFileId: file.id, fields: ["usdSent", "usdFees", "pkrReceived", "pkrFees", "bankReference"] },
      { tx, sensitive: true },
    );
    return { id: rem.id, effectiveRate: normalizeRate(rate) };
  });
}

/** Undo a mistaken remittance entry before any disbursement (the row and proof are kept, marked void). */
export async function voidRemittance(actor: Actor, input: { remittanceId: string; reason: string }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.disburse");
  if (!input.reason?.trim()) throw new DomainError("Say why this remittance entry is being voided.", { reason: ["Required"] });
  return db.transaction(async (tx) => {
    const [rem] = await tx.select().from(remittances).where(eq(remittances.id, input.remittanceId)).for("update");
    if (!rem || rem.voidedAt) throw new NotFoundError("Remittance not found.");
    const run = await loadRun(tx, rem.runId, { forUpdate: true });
    assertRunStatus(run, ["funded"], "void the remittance");
    await tx.update(remittances).set({ voidedAt: new Date(), voidedBy: actor.employeeId, voidReason: input.reason.trim() }).where(eq(remittances.id, rem.id));
    await tx.update(payrollRuns).set({ status: "approved", fundedAt: null }).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.remittance.void", { type: "remittance", id: rem.id }, { runId: run.id, reason: input.reason.trim() }, { tx, sensitive: true });
  });
}

async function activeRemittance(conn: DbOrTx, runId: string) {
  const [rem] = await conn
    .select()
    .from(remittances)
    .where(and(eq(remittances.runId, runId), isNull(remittances.voidedAt)));
  return rem ?? null;
}

// ============================================================ disbursements (PAY-05)

export interface DisbursementInput {
  itemId: string;
  pkrAmount: string;
  fees: string;
  transferredOn: string;
  rail: Rail;
  reference: string;
  varianceNote?: string | null;
  duplicateProofReason?: string | null;
}

/** Record one employee's payout transfer at the run rate with proof (L2). */
export async function recordDisbursement(actor: Actor, input: DisbursementInput, proof: { filename: string; body: Buffer } | null) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.disburse");
  if (!proof) throw new DomainError("Upload the proof of transfer.", { proof: ["Required"] });
  const [owner] = await db.select({ runId: payrollItems.runId }).from(payrollItems).where(eq(payrollItems.id, input.itemId));
  if (!owner) throw new NotFoundError("Run item not found.");
  const { base, payout } = runCurrencies(await loadRun(db, owner.runId));
  const pkrPaid = parseAmount(input.pkrAmount, payout, "pkrAmount");
  const fees = parseAmount(input.fees, payout, "fees", { allowZero: true });
  const transferredOn = isoDate(input.transferredOn, "transferredOn");
  const reference = input.reference?.trim();
  if (!reference) throw new DomainError("Add the transfer reference.", { reference: ["Required"] });

  return db.transaction(async (tx) => {
    const [item] = await tx.select().from(payrollItems).where(eq(payrollItems.id, input.itemId));
    if (!item) throw new NotFoundError("Run item not found.");
    const run = await loadRun(tx, item.runId, { forUpdate: true });
    assertRunStatus(run, ["funded", "disbursing"], "record transfers");
    if (item.netMinor === 0) throw new ConflictError("This person's net pay for the period is zero, so there is nothing to transfer.");
    const rem = await activeRemittance(tx, run.id);
    if (!rem) throw new ConflictError("Record the remittance before paying employees.");
    const [existing] = await tx
      .select({ id: disbursements.id })
      .from(disbursements)
      .where(and(eq(disbursements.itemId, item.id), isNull(disbursements.voidedAt)));
    if (existing) throw new ConflictError("A transfer is already recorded for this person. Void it first to correct it.");
    if (transferredOn < rem.receivedOn) throw new DomainError("The transfer date is before the remittance arrived.", { transferredOn: ["Before the remittance"] });

    const usdNet = money(item.netMinor, base);
    const expected = expectedPayout(usdNet, rem.effectiveRate, payout);
    const varianceNote = input.varianceNote?.trim() || null;
    if (pkrPaid.amount !== expected.amount && !varianceNote) {
      throw new DomainError(`The run rate gives ${amountText(expected)}. Explain the difference to record a different amount.`, {
        varianceNote: ["Required when the amount differs from the expected amount"],
      });
    }

    // Duplicate-proof detection across employees and periods (PITFALLS C5).
    const { createHash } = await import("node:crypto");
    const sha = createHash("sha256").update(proof.body).digest("hex");
    const dup = await tx
      .select({ id: disbursements.id })
      .from(disbursements)
      .innerJoin(files, eq(files.id, disbursements.proofFileId))
      .where(and(eq(files.sha256, sha), isNull(disbursements.voidedAt)))
      .limit(1);
    const duplicateProofReason = input.duplicateProofReason?.trim() || null;
    if (dup.length && !duplicateProofReason) {
      throw new DomainError("This proof file was already used for another transfer. Upload the correct proof, or explain why it is shared.", {
        duplicateProofReason: ["Required when reusing a proof"],
      });
    }

    const file = await storeFile(actor, {
      ownerKind: "payroll.disbursement-proof",
      ownerId: item.id,
      filename: proof.filename,
      body: proof.body,
      allowedTypes: PROOF_TYPES,
      maxBytes: PROOF_MAX,
      immutable: true,
      tx,
    });
    const [d] = await tx
      .insert(disbursements)
      .values({
        runId: run.id,
        itemId: item.id,
        employeeId: item.employeeId,
        remittanceId: rem.id,
        usdNetMinor: usdNet.amount,
        expectedPkrMinor: expected.amount,
        pkrAmountMinor: pkrPaid.amount,
        rateUsed: impliedRate(pkrPaid, usdNet),
        feesMinor: fees.amount,
        transferredOn,
        rail: input.rail,
        reference,
        proofFileId: file.id,
        varianceNote,
        duplicateProofReason: dup.length ? duplicateProofReason : null,
        recordedBy: actor.employeeId,
      })
      .returning();
    if (run.status === "funded") await tx.update(payrollRuns).set({ status: "disbursing", disbursingAt: new Date() }).where(eq(payrollRuns.id, run.id));
    await audit(
      actor,
      "payroll.disbursement.record",
      { type: "disbursement", id: d.id },
      { runId: run.id, employeeId: item.employeeId, variance: pkrPaid.amount !== expected.amount, duplicateProof: dup.length > 0, fields: ["pkrAmount", "fees", "rail", "reference"] },
      { tx, sensitive: true },
    );
    return { id: d.id };
  });
}

export async function voidDisbursement(actor: Actor, input: { disbursementId: string; reason: string }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.disburse");
  if (!input.reason?.trim()) throw new DomainError("Say why this transfer record is being voided.", { reason: ["Required"] });
  return db.transaction(async (tx) => {
    const [d] = await tx.select().from(disbursements).where(eq(disbursements.id, input.disbursementId)).for("update");
    if (!d || d.voidedAt) throw new NotFoundError("Transfer not found.");
    const run = await loadRun(tx, d.runId, { forUpdate: true });
    assertRunStatus(run, ["disbursing"], "void a transfer");
    await tx.update(disbursements).set({ voidedAt: new Date(), voidedBy: actor.employeeId, voidReason: input.reason.trim() }).where(eq(disbursements.id, d.id));
    // With no transfer left the run is simply funded again, so a mistyped remittance (which
    // fixes the run rate) can still be voided and re-entered.
    const [stillActive] = await tx
      .select({ id: disbursements.id })
      .from(disbursements)
      .where(and(eq(disbursements.runId, run.id), isNull(disbursements.voidedAt)))
      .limit(1);
    if (!stillActive) await tx.update(payrollRuns).set({ status: "funded", disbursingAt: null }).where(eq(payrollRuns.id, run.id));
    await audit(
      actor,
      "payroll.disbursement.void",
      { type: "disbursement", id: d.id },
      { runId: run.id, reason: input.reason.trim(), runBackToFunded: !stillActive },
      { tx, sensitive: true },
    );
  });
}

// ============================================================ evidence view

export interface DisbursementDTO {
  id: string;
  itemId: string;
  employeeId: string;
  usdNet: Money;
  expected: Money;
  paid: Money;
  rateUsed: string;
  deviationBps: number;
  fees: Money;
  transferredOn: string;
  rail: Rail;
  reference: string;
  proofFileId: string;
  varianceNote: string | null;
  duplicateProofReason: string | null;
  recordedByName: string | null;
  createdAt: Date;
  voided: boolean;
  voidReason: string | null;
  locked: boolean;
}

export interface RemittanceDTO {
  id: string;
  sentOn: string;
  usdSent: Money;
  usdFees: Money;
  receivedOn: string;
  pkrReceived: Money;
  pkrFees: Money;
  effectiveRate: string;
  bankReference: string;
  purposeCode: string | null;
  prcNumber: string | null;
  bankQuotedRate: string | null;
  referenceRate: string | null;
  senderLabel: string | null;
  recipientLabel: string | null;
  proofFileId: string;
  notes: string | null;
  recordedByName: string | null;
  createdAt: Date;
  voided: boolean;
  voidReason: string | null;
  locked: boolean;
}

export interface ReconGate {
  key: string;
  label: string;
  ok: boolean;
  detail?: string;
}

/** The run for the latest period before `periodMonth` (the one this run's float carries on from). */
export async function previousRun(conn: DbOrTx, periodMonth: string): Promise<RunRow | null> {
  const [prev] = await conn.select().from(payrollRuns).where(lt(payrollRuns.periodMonth, periodMonth)).orderBy(desc(payrollRuns.periodMonth)).limit(1);
  return prev ?? null;
}

/** Has the run reached `status` (or later) in the lifecycle? */
export function runIsAtLeast(run: Pick<RunRow, "status">, status: RunRow["status"]): boolean {
  return statusIndex(run.status) >= statusIndex(status);
}

/**
 * Opening float (payout currency) = closing balance of the IMMEDIATELY previous run, which must be
 * reconciled first (periods reconcile in order, so the float is never counted twice). With no
 * earlier run, the configured opening float. While the previous run is still open the value
 * shown is provisional (latest reconciled closing) and reconciliation is blocked.
 */
async function openingBalance(conn: DbOrTx, periodMonth: string, payout: Currency): Promise<{ opening: Money; waitingFor: RunRow | null }> {
  const prev = await previousRun(conn, periodMonth);
  const waitingFor = prev && !runIsAtLeast(prev, "reconciled") ? prev : null;
  const [rec] = await conn
    .select({ closing: payrollReconciliations.closingBalanceMinor, currency: payrollReconciliations.currency })
    .from(payrollReconciliations)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payrollReconciliations.runId))
    .where(lt(payrollRuns.periodMonth, periodMonth))
    .orderBy(desc(payrollRuns.periodMonth))
    .limit(1);
  // A float is held in one currency: when the payout currency changed, the new currency starts at zero.
  if (rec) return { opening: rec.currency === payout ? money(rec.closing, payout) : zero(payout), waitingFor };
  const s = await getPayrollSettingsRow(conn);
  return { opening: money(s.openingFloatMinor, payout), waitingFor };
}

async function computeEvidence(conn: DbOrTx, runId: string) {
  const run = await loadRun(conn, runId);
  const { base, payout } = runCurrencies(run);
  const settings = await getPayrollSettingsRow(conn);
  const items = await conn
    .select({ id: payrollItems.id, employeeId: payrollItems.employeeId, net: payrollItems.netMinor })
    .from(payrollItems)
    .where(eq(payrollItems.runId, run.id));
  const remRows = await conn
    // Remittance evidence is a financial record: legal names (BUILD-CONTRACT §9).
    .select({ r: remittances, by: legalNameSql() })
    .from(remittances)
    .leftJoin(employees, eq(employees.id, remittances.recordedBy))
    .where(eq(remittances.runId, run.id))
    .orderBy(desc(remittances.createdAt));
  const disbRows = await conn
    .select({ d: disbursements, by: legalNameSql() })
    .from(disbursements)
    .leftJoin(employees, eq(employees.id, disbursements.recordedBy))
    .where(eq(disbursements.runId, run.id))
    .orderBy(desc(disbursements.createdAt));
  const [recon] = await conn.select().from(payrollReconciliations).where(eq(payrollReconciliations.runId, run.id));

  const remittancesDTO: RemittanceDTO[] = remRows.map(({ r, by }) => ({
    id: r.id,
    sentOn: r.sentOn,
    usdSent: money(r.usdSentMinor, base),
    usdFees: money(r.usdFeesMinor, base),
    receivedOn: r.receivedOn,
    pkrReceived: money(r.pkrReceivedMinor, payout),
    pkrFees: money(r.pkrFeesMinor, payout),
    effectiveRate: normalizeRate(r.effectiveRate),
    bankReference: r.bankReference,
    purposeCode: r.purposeCode,
    prcNumber: r.prcNumber,
    bankQuotedRate: r.bankQuotedRate,
    referenceRate: r.referenceRate,
    senderLabel: r.senderLabel,
    recipientLabel: r.recipientLabel,
    proofFileId: r.proofFileId,
    notes: r.notes,
    recordedByName: by,
    createdAt: r.createdAt,
    voided: Boolean(r.voidedAt),
    voidReason: r.voidReason,
    locked: Boolean(r.lockedAt),
  }));
  const active = remittancesDTO.find((r) => !r.voided) ?? null;
  const disbDTO: DisbursementDTO[] = disbRows.map(({ d, by }) => ({
    id: d.id,
    itemId: d.itemId,
    employeeId: d.employeeId,
    usdNet: money(d.usdNetMinor, base),
    expected: money(d.expectedPkrMinor, payout),
    paid: money(d.pkrAmountMinor, payout),
    rateUsed: normalizeRate(d.rateUsed),
    deviationBps: active ? rateDeviationBps(active.effectiveRate, d.rateUsed) : 0,
    fees: money(d.feesMinor, payout),
    transferredOn: d.transferredOn,
    rail: d.rail,
    reference: d.reference,
    proofFileId: d.proofFileId,
    varianceNote: d.varianceNote,
    duplicateProofReason: d.duplicateProofReason,
    recordedByName: by,
    createdAt: d.createdAt,
    voided: Boolean(d.voidedAt),
    voidReason: d.voidReason,
    locked: Boolean(d.lockedAt),
  }));
  const activeDisb = disbDTO.filter((d) => !d.voided);
  const carried = recon ? { opening: money(recon.openingBalanceMinor, payout), waitingFor: null } : await openingBalance(conn, run.periodMonth, payout);
  const opening = carried.opening;
  // Zero-net items (e.g. a full month of unpaid leave) need no transfer and no proof.
  const payable = items.filter((i) => i.net > 0);

  let lines: ReconLine[] = [];
  let closing: Money | null = null;
  let identityHolds = true;
  let remainderOk = true;
  let fundingToExplain: Money | null = null;
  if (active) {
    const r = reconcile({
      runNet: sum(
        items.map((i) => money(i.net, base)),
        base,
      ),
      itemNets: items.map((i) => money(i.net, base)),
      sent: active.usdSent,
      senderFees: active.usdFees,
      received: active.pkrReceived,
      receivingFees: active.pkrFees,
      rate: active.effectiveRate,
      openingBalance: opening,
      disbursements: activeDisb.map((d) => ({ expected: d.expected, paid: d.paid, fees: d.fees })),
    });
    lines = r.lines;
    closing = r.closingBalance;
    identityHolds = r.identityHolds;
    // Real cross-check: whole-unit rounding moves each payable line by at most half a unit
    // (other currencies round to the minor unit: at most one per line).
    const perItem = isWholeUnitCurrency(payout) ? ROUNDING_PER_ITEM_MINOR : 1;
    remainderOk = Math.abs(r.roundingRemainder.amount) <= perItem * Math.max(1, payable.length) + 1;
    // A funding surplus or shortfall beyond rate rounding changes the manager's float: it
    // must be explained in writing at sign-off (PAY-06), never absorbed silently.
    if (Math.abs(r.fundingSurplus.amount) > FUNDING_TOLERANCE_MINOR) fundingToExplain = r.fundingSurplus;
  }

  const disbursedItems = new Set(activeDisb.map((d) => d.itemId));
  const missing = payable.filter((i) => !disbursedItems.has(i.id)).length;
  const unexplained = activeDisb.filter((d) => d.paid.amount !== d.expected.amount && !d.varianceNote).length;
  const deviating = activeDisb.filter((d) => d.deviationBps > settings.rateDeviationBps && !d.varianceNote).length;
  const zeroNet = items.length - payable.length;
  const gates: ReconGate[] = [
    ...(carried.waitingFor
      ? [
          {
            key: "previous",
            label: `The ${periodLabel(carried.waitingFor.periodMonth)} run is reconciled first`,
            ok: false,
            detail: "Runs reconcile in period order, so each month's float carries on from the one before.",
          },
        ]
      : []),
    { key: "remittance", label: "Remittance recorded with proof", ok: Boolean(active) },
    {
      key: "all_paid",
      label: "Every employee has a recorded transfer with proof",
      ok: Boolean(active) && missing === 0,
      detail: missing ? `${missing} still to pay` : zeroNet ? `${zeroNet} with zero net pay need no transfer` : undefined,
    },
    { key: "variance", label: "Every amount that differs from the run rate is explained", ok: unexplained === 0 && deviating === 0, detail: unexplained + deviating ? `${unexplained + deviating} unexplained` : undefined },
    { key: "float", label: "Closing float is not negative", ok: closing ? closing.amount >= 0 : false },
    {
      key: "identity",
      label: `Every ${payout} difference is attributed to a named row`,
      ok: identityHolds && remainderOk,
      detail: remainderOk ? undefined : "The rounding remainder is larger than rounding can explain.",
    },
  ];

  return {
    run,
    settings,
    remittances: remittancesDTO,
    activeRemittance: active,
    disbursements: disbDTO,
    reconciliation: {
      opening,
      lines,
      closing,
      gates,
      /** Non-null when the sign-off notes must explain a funding surplus/shortfall. */
      fundingToExplain: recon ? null : fundingToExplain,
      signedOff: recon
        ? {
            stated: money(recon.statedClosingBalanceMinor, payout),
            closing: money(recon.closingBalanceMinor, payout),
            notes: recon.notes,
            at: recon.createdAt,
          }
        : null,
    },
  };
}

export async function getRunEvidence(actor: Actor, runId: string) {
  requirePayrollStaff(actor);
  const e = await computeEvidence(db, runId);
  await auditRead(actor, "payroll.evidence.read", { type: "payroll_run", id: runId });
  return { remittances: e.remittances, activeRemittance: e.activeRemittance, disbursements: e.disbursements, reconciliation: e.reconciliation, rateDeviationBps: e.settings.rateDeviationBps };
}

/** Sign off reconciliation (PAY-06): hard gate — no unexplained difference may remain. */
export async function reconcileRun(actor: Actor, input: { runId: string; statedClosing: string; notes?: string | null }) {
  assertWritable(actor);
  authorizePayroll(actor, "payroll.disburse");
  const { payout } = runCurrencies(await loadRun(db, input.runId));
  let stated: Money;
  try {
    stated = fromMajor(input.statedClosing, payout);
  } catch {
    throw new DomainError(`Enter the ${payout} balance you hold after all transfers.`, { statedClosing: ["Enter an amount like 1250"] });
  }
  return db.transaction(async (tx) => {
    const run = await loadRun(tx, input.runId, { forUpdate: true });
    assertRunStatus(run, ["disbursing"], "reconcile it");
    const e = await computeEvidence(tx, run.id);
    const failing = e.reconciliation.gates.filter((g) => !g.ok);
    if (failing.length) throw new DomainError(`Reconciliation is blocked: ${failing.map((g) => g.label.charAt(0).toLowerCase() + g.label.slice(1)).join("; ")}.`);
    const notes = input.notes?.trim() || null;
    const funding = e.reconciliation.fundingToExplain;
    if (funding && !notes) {
      const what = funding.amount < 0 ? "shortfall" : "surplus";
      throw new DomainError(
        `The remittance leaves a funding ${what} of ${amountText(money(Math.abs(funding.amount), funding.currency))} against net payroll at the run rate. Explain it in the notes so the owner can see where the float went.`,
        { notes: [`Explain the funding ${what}`] },
      );
    }
    const closing = e.reconciliation.closing!;
    if (stated.amount !== closing.amount) {
      throw new DomainError(
        `The balance you hold differs from the computed carry-over by ${amountText(money(stated.amount - closing.amount, closing.currency))}. Find the difference (a missed fee or transfer) before reconciling.`,
        { statedClosing: ["Does not tie out"] },
      );
    }
    const now = new Date();
    await tx.insert(payrollReconciliations).values({
      runId: run.id,
      openingBalanceMinor: e.reconciliation.opening.amount,
      closingBalanceMinor: closing.amount,
      statedClosingBalanceMinor: stated.amount,
      currency: closing.currency,
      snapshot: {
        rate: e.activeRemittance!.effectiveRate,
        lines: e.reconciliation.lines.map((l) => ({ key: l.key, label: l.label, amount: l.amount.amount, currency: l.amount.currency })),
      },
      notes,
      reconciledBy: actor.employeeId,
    });
    await tx.update(remittances).set({ lockedAt: now }).where(and(eq(remittances.runId, run.id), isNull(remittances.lockedAt)));
    await tx.update(disbursements).set({ lockedAt: now }).where(and(eq(disbursements.runId, run.id), isNull(disbursements.lockedAt)));
    await tx.update(payrollRuns).set({ status: "reconciled", reconciledAt: now, reconciledBy: actor.employeeId }).where(eq(payrollRuns.id, run.id));
    await audit(actor, "payroll.run.reconcile", { type: "payroll_run", id: run.id }, { gates: e.reconciliation.gates.length }, { tx, sensitive: true });
    const publishers = await employeesWithPermission("payroll.publish", tx, { excludeId: actor.employeeId });
    await notify(
      {
        to: publishers,
        type: "payroll.run.reconciled",
        title: `Payroll for ${periodLabel(run.periodMonth)} is reconciled and ready to publish`,
        href: `/payroll/runs/${run.id}`,
        entity: { type: "payroll_run", id: run.id },
        actorId: actor.employeeId,
      },
      tx,
    );
  });
}

import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, type DbOrTx } from "@/platform/db/client";
import { disbursements, payrollRuns, remittances } from "./schema";

/**
 * Read-only feed of payroll money movements for the company cash book (FINX-05/06). Finance
 * posts these into its ledger idempotently; payroll stays the source of truth. No names, no bank
 * details: amounts, dates and references only. Callers are finance services that have already
 * authorized a Super Admin (or the system actor).
 */
export interface RemittanceFeedRow {
  id: string;
  runId: string;
  periodMonth: string;
  sentOn: string;
  receivedOn: string;
  usdSentMinor: number;
  usdFeesMinor: number;
  pkrReceivedMinor: number;
  pkrFeesMinor: number;
  effectiveRate: string;
  bankReference: string;
  /** The run's base and payout currencies. */
  currency: string;
  payoutCurrency: string;
}

export async function listRemittancesForLedger(conn: DbOrTx = db): Promise<RemittanceFeedRow[]> {
  return conn
    .select({
      id: remittances.id,
      runId: remittances.runId,
      periodMonth: payrollRuns.periodMonth,
      sentOn: remittances.sentOn,
      receivedOn: remittances.receivedOn,
      usdSentMinor: remittances.usdSentMinor,
      usdFeesMinor: remittances.usdFeesMinor,
      pkrReceivedMinor: remittances.pkrReceivedMinor,
      pkrFeesMinor: remittances.pkrFeesMinor,
      effectiveRate: sql<string>`${remittances.effectiveRate}::text`,
      bankReference: remittances.bankReference,
      currency: payrollRuns.currency,
      payoutCurrency: payrollRuns.payoutCurrency,
    })
    .from(remittances)
    .innerJoin(payrollRuns, eq(payrollRuns.id, remittances.runId))
    .where(isNull(remittances.voidedAt))
    .orderBy(remittances.sentOn);
}

export interface DisbursementTotalRow {
  runId: string;
  periodMonth: string;
  /** The last transfer date of the run (the cash book shows one line per run). */
  paidOn: string;
  people: number;
  pkrMinor: number;
  feesMinor: number;
  usdNetMinor: number;
  /** The run's payout currency. */
  payoutCurrency: string;
}

/** Salaries paid out per run (non-voided disbursements), summed. */
export async function listDisbursementTotalsForLedger(conn: DbOrTx = db): Promise<DisbursementTotalRow[]> {
  const rows = await conn
    .select({
      runId: disbursements.runId,
      periodMonth: payrollRuns.periodMonth,
      paidOn: sql<string>`max(${disbursements.transferredOn})::text`,
      people: sql<number>`count(distinct ${disbursements.employeeId})::int`,
      pkrMinor: sql<string>`coalesce(sum(${disbursements.pkrAmountMinor}), 0)::text`,
      feesMinor: sql<string>`coalesce(sum(${disbursements.feesMinor}), 0)::text`,
      usdNetMinor: sql<string>`coalesce(sum(${disbursements.usdNetMinor}), 0)::text`,
      payoutCurrency: payrollRuns.payoutCurrency,
    })
    .from(disbursements)
    .innerJoin(payrollRuns, eq(payrollRuns.id, disbursements.runId))
    .where(and(isNull(disbursements.voidedAt)))
    .groupBy(disbursements.runId, payrollRuns.periodMonth, payrollRuns.payoutCurrency)
    .orderBy(payrollRuns.periodMonth);
  return rows.map((r) => ({ ...r, pkrMinor: Number(r.pkrMinor), feesMinor: Number(r.feesMinor), usdNetMinor: Number(r.usdNetMinor) }));
}

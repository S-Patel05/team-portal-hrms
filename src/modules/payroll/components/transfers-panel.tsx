"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DataTable, dataTableColumns } from "@/components/shell/data-table";
import { MoneyText } from "@/components/shell/money-text";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { currencyInfo, fromMajor, isWholeUnitCurrency, money, type Currency, type MoneyDTO } from "@/platform/money";
import { toast } from "sonner";
import { getEvidenceUrlAction, recordDisbursementAction, voidDisbursementAction } from "../actions";
import { expectedPayout } from "../calc";
import { RAIL_LABELS } from "../slip";
import { DownloadButton, FormAlert, FormRow, SubmitButton, useActionSubmit } from "./form-kit";
import { inputAmount, isoDateLabel, moneyCode as payoutText, splitPayrollName } from "./format";

/** "Rupees" / "Euros": the plural unit name for copy. */
const unitWord = (c: Currency) => currencyInfo(c).unit[1].split(" ").pop() ?? c;
/** Expected payout for a row's net pay at the run rate. */
const expectedFor = (net: MoneyDTO, rate: string, payout: Currency) => expectedPayout(money(net.amount, net.currency), rate, payout);

export interface TransferRowDTO {
  itemId: string;
  name: string;
  employeeCode: string;
  bankName: string | null;
  accountLast4: string | null;
  net: MoneyDTO;
  disbursement: {
    id: string;
    expected: MoneyDTO;
    paid: MoneyDTO;
    rateUsed: string;
    deviationBps: number;
    fees: MoneyDTO;
    transferredOn: string;
    rail: string;
    reference: string;
    varianceNote: string | null;
    duplicateProofReason: string | null;
    recordedByName: string | null;
    locked: boolean;
  } | null;
  voided: { id: string; reason: string | null; paid: MoneyDTO }[];
}

const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

function RecordDialog({ runId, row, rate, today, payout, onClose }: { runId: string; row: TransferRowDTO; rate: string; today: string; payout: Currency; onClose: () => void }) {
  const expected = expectedFor(row.net, rate, payout);
  const [amount, setAmount] = useState(inputAmount(expected).replace(/\.00$/, ""));
  const { run, pending, errors, formError } = useActionSubmit();
  let differs = false;
  try {
    differs = fromMajor(amount || "0", payout).amount !== expected.amount;
  } catch {
    differs = true;
  }
  const needsDupReason = Boolean(errors.duplicateProofReason);

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("runId", runId);
        fd.set("itemId", row.itemId);
        void run(() => recordDisbursementAction(fd), { success: `Transfer to ${row.name} recorded`, onSuccess: onClose });
      }}
    >
      <DialogHeader>
        <DialogTitle>Record transfer to {row.name}</DialogTitle>
        <DialogDescription>
          Net pay <MoneyText value={row.net} className="text-ink" /> at the run rate {rate} is <strong className="tabular font-medium text-ink">{payoutText(expected)}</strong>
          {isWholeUnitCurrency(payout) ? ` in whole ${unitWord(payout).toLowerCase()}` : ""}.
          {row.bankName ? ` Pay to ${row.bankName}${row.accountLast4 ? ` ····${row.accountLast4}` : ""}.` : ""}
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow label={`${unitWord(payout)} sent (${payout})`} htmlFor="pkrAmount" error={errors.pkrAmount}>
          <Input id="pkrAmount" name="pkrAmount" inputMode="decimal" className="tabular" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormRow>
        <FormRow label={`Transfer fee (${payout})`} htmlFor="fees" error={errors.fees} hint="Company cost, paid from the paying account">
          <Input id="fees" name="fees" inputMode="decimal" className="tabular" defaultValue="0" />
        </FormRow>
        <FormRow label="Transferred on" htmlFor="transferredOn" error={errors.transferredOn}>
          <Input id="transferredOn" name="transferredOn" type="date" required defaultValue={today} />
        </FormRow>
        <FormRow label="Sent by" htmlFor="rail">
          <Select name="rail" defaultValue="bank_transfer">
            <SelectTrigger id="rail" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(RAIL_LABELS).map(([k, v]) => (
                <SelectItem key={k} value={k}>
                  {v}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormRow>
        <FormRow label="Bank reference" htmlFor="reference" error={errors.reference}>
          <Input id="reference" name="reference" required />
        </FormRow>
        <FormRow label="Proof of transfer" htmlFor="tproof" error={errors.proof} hint="PDF or screenshot of the confirmation">
          <Input id="tproof" name="proof" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required />
        </FormRow>
      </div>
      {differs && (
        <FormRow label="Why is the amount different from this month’s rate?" htmlFor="varianceNote" error={errors.varianceNote} hint="Shown in the balance check as a rate difference">
          <Textarea id="varianceNote" name="varianceNote" rows={2} required />
        </FormRow>
      )}
      {needsDupReason && (
        <FormRow label="Why is this proof shared with another transfer?" htmlFor="duplicateProofReason" error={errors.duplicateProofReason}>
          <Textarea id="duplicateProofReason" name="duplicateProofReason" rows={2} />
        </FormRow>
      )}
      <FormAlert message={Object.keys(errors).length ? null : formError} />
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onClose}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node">
          Record transfer
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}

/**
 * Payout transfers per person (§11.8): a progress figure row with a 6px Ink meter, then an operate
 * table. The first unpaid person's "Record transfer" is the one node; the rest are outline.
 */
export function TransfersPanel({
  runId,
  rows,
  rate,
  canRecord,
  thresholdBps,
  today,
  payout,
}: {
  runId: string;
  /** The run's payout currency (frozen on the run). */
  payout: Currency;
  rows: TransferRowDTO[];
  rate: string | null;
  canRecord: boolean;
  thresholdBps: number;
  today: string;
}) {
  const [recording, setRecording] = useState<TransferRowDTO | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const paid = rows.filter((r) => r.disbursement).length;
  // Zero net pay (e.g. a full month of unpaid leave): nothing to transfer, no proof needed.
  const payable = rows.filter((r) => r.net.amount > 0).length;
  const firstDue = rows.find((r) => !r.disbursement && r.net.amount > 0)?.itemId ?? null;
  const pct = payable ? Math.round((paid / payable) * 100) : 0;

  const columns = useMemo(() => {
    const col = dataTableColumns<TransferRowDTO>();
    return col.columns([
      col.accessor("name", {
        header: "Person",
        cell: (c) => {
          const r = c.row.original;
          return (
            <div className="min-w-44 py-1">
              <p className="truncate font-semibold text-ink">{splitPayrollName(r.name).work}</p>
              <p className="truncate mt-0.5 text-meta text-ink-2">Name on slip: {splitPayrollName(r.name).legal}</p>
              <p className="truncate mt-0.5 text-cell text-ink-muted">
                {r.employeeCode} · {r.bankName ?? "No bank on file"}
                {r.accountLast4 ? ` ····${r.accountLast4}` : ""}
              </p>
            </div>
          );
        },
      }),
      col.accessor((r) => r.net.amount, { id: "net", header: "Take-home", cell: (c) => <MoneyText value={c.row.original.net} /> }),
      col.display({
        id: "expected",
        header: `Expected in ${payout}`,
        cell: (c) => {
          const r = c.row.original;
          const expected = r.disbursement ? r.disbursement.expected : rate ? expectedFor(r.net, rate, payout) : null;
          return <span className="tabular text-ink-muted">{expected ? payoutText(expected) : "—"}</span>;
        },
      }),
      col.accessor((r) => r.disbursement?.paid.amount ?? -1, {
        id: "paid",
        header: `Paid in ${payout}`,
        cell: (c) => {
          const r = c.row.original;
          const d = r.disbursement;
          if (d) {
            const diff = d.paid.amount - d.expected.amount;
            return (
              <span className="inline-flex items-center gap-2">
                <span className="tabular font-medium text-ink">{payoutText(d.paid)}</span>
                {diff !== 0 && (
                  <span className="inline-flex items-center gap-1 text-micro font-normal text-warn">
                    <StateGlyph shape="half" color="warn" size={8} />
                    {diff > 0 ? "+" : "−"}
                    {payoutText({ amount: Math.abs(diff), currency: payout })}
                  </span>
                )}
              </span>
            );
          }
          if (r.net.amount === 0) return <span className="text-ink-muted">nothing to send</span>;
          return <StatusBadge tone={r.itemId === firstDue ? "wait" : "neutral"}>Not paid yet</StatusBadge>;
        },
      }),
      col.display({
        id: "transfer",
        header: "Transfer",
        cell: (c) => {
          const r = c.row.original;
          const d = r.disbursement;
          if (d)
            return (
              <div className="py-1 text-micro font-normal">
                <p className="text-ink">
                  {RAIL_LABELS[d.rail] ?? d.rail} · {isoDateLabel(d.transferredOn)} · <span className="tabular">{d.reference}</span>
                </p>
                <p className="text-ink-muted">
                  Rate used {d.rateUsed}
                  {d.fees.amount ? ` · fee ${payoutText(d.fees)}` : ""}
                  {d.recordedByName ? ` · by ${d.recordedByName}` : ""}
                </p>
                {d.deviationBps > thresholdBps && (
                  <p className="flex items-center gap-1 text-warn">
                    <StateGlyph shape="half" color="warn" size={8} />
                    Rate deviates {(d.deviationBps / 100).toFixed(2)}% from the run rate
                  </p>
                )}
                {d.varianceNote && <p className="text-ink-muted">Note · {d.varianceNote}</p>}
                {d.duplicateProofReason && <p className="text-ink-muted">Shared proof · {d.duplicateProofReason}</p>}
              </div>
            );
          if (r.voided.length) return <span className="text-micro font-normal text-ink-muted">{r.voided.length} voided {r.voided.length === 1 ? "entry" : "entries"}</span>;
          return null;
        },
      }),
      col.display({
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: (c) => {
          const r = c.row.original;
          const d = r.disbursement;
          return (
            <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
              {d ? (
                <>
                  <DownloadButton getUrl={getEvidenceUrlAction.bind(null, { kind: "disbursement", id: d.id })} label="See proof" icon="file" size="sm" variant="ghost" />
                  {canRecord && !d.locked && (
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="quiet" className="text-ink-muted" aria-label={`Void transfer to ${r.name}`}>
                          Void
                        </Button>
                      }
                      title={`Cancel the transfer record for ${r.name}?`}
                      description="For a typing mistake. The record and its proof stay on file, marked cancelled. Then record the transfer again."
                      confirmLabel="Void record"
                      destructive
                      onConfirm={async () => {
                        const res = await voidDisbursementAction({ runId, disbursementId: d.id, reason: voidReason });
                        if (!res.ok) {
                          toast.error(res.error.message);
                          return false;
                        }
                        toast.success("Transfer record cancelled");
                        setVoidReason("");
                      }}
                    >
                      <FormRow label="Reason" htmlFor={`void-${d.id}`} required>
                        <Input id={`void-${d.id}`} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} />
                      </FormRow>
                    </ConfirmDialog>
                  )}
                </>
              ) : r.net.amount === 0 ? null : canRecord && rate ? (
                <Button size="sm" variant={r.itemId === firstDue ? "node" : "outline"} className={r.itemId === firstDue ? NODE_ON_PHONE : undefined} onClick={() => setRecording(r)}>
                  Record transfer
                </Button>
              ) : null}
            </div>
          );
        },
      }),
    ]);
  }, [canRecord, firstDue, payout, rate, runId, thresholdBps, voidReason]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-4 text-body">
            <span className="text-ink-muted">Paid</span>
            <span className="tabular text-ink">
              <span className="font-medium">{paid}</span> of {payable}
              {rows.length > payable ? <span className="text-ink-muted"> · {rows.length - payable} with zero net need no transfer</span> : null}
            </span>
          </p>
          <div className="mt-2 h-1.5 w-full rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={payable} aria-valuenow={paid} aria-label="Transfers recorded">
            <div className="h-full rounded-full bg-ok-dot transition-[width] duration-(--dur-lift) ease-out" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <p className="text-cell text-ink-muted">{rate ? `Run rate ${rate} ${payout} per ${rows[0]?.net.currency ?? ""} · amounts default to net pay at this rate${isWholeUnitCurrency(payout) ? ` in whole ${unitWord(payout).toLowerCase()}` : ""}` : "Transfers open once the money in is recorded"}</p>
      </div>
      <DataTable
        columns={columns}
        data={rows}
        caption={`${payout} transfers per person`}
        stickyHeader={false}
        getRowId={(r) => r.itemId}
        pageSize={50}
        mobileCard={(r) => {
          const d = r.disbursement;
          return (
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block truncate text-body font-medium text-ink">{r.name}</span>
                <span className="mt-0.5 block text-cell text-ink-muted">
                  {r.bankName ?? "No bank on file"}
                  {r.accountLast4 ? ` ····${r.accountLast4}` : ""}
                </span>
                <span className="mt-1 block">
                  {d ? (
                    <StatusBadge tone="success">Paid {isoDateLabel(d.transferredOn)}</StatusBadge>
                  ) : r.net.amount === 0 ? (
                    <StatusBadge tone="muted">Nothing to send</StatusBadge>
                  ) : (
                    <StatusBadge tone={r.itemId === firstDue ? "wait" : "neutral"}>Not paid yet</StatusBadge>
                  )}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1.5">
                <span className="tabular text-body text-ink">{d ? payoutText(d.paid) : rate ? payoutText(expectedFor(r.net, rate, payout)) : "—"}</span>
                {d ? (
                  <DownloadButton getUrl={getEvidenceUrlAction.bind(null, { kind: "disbursement", id: d.id })} label="See proof" icon="file" size="sm" variant="ghost" />
                ) : canRecord && rate && r.net.amount > 0 ? (
                  <Button size="sm" variant="outline" onClick={() => setRecording(r)}>
                    Record
                  </Button>
                ) : null}
              </span>
            </div>
          );
        }}
      />
      <Dialog open={recording !== null} onOpenChange={(o) => !o && setRecording(null)}>
        <DialogContent className="sm:max-w-xl">{recording && rate && <RecordDialog runId={runId} row={recording} rate={rate} today={today} payout={payout} onClose={() => setRecording(null)} />}</DialogContent>
      </Dialog>
    </div>
  );
}

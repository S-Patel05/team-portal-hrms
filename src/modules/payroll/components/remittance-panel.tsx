"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MoneyText } from "@/components/shell/money-text";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { currencyInfo, fromMajor, type Currency, type MoneyDTO } from "@/platform/money";
import { toast } from "sonner";
import { getEvidenceUrlAction, recordRemittanceAction, voidRemittanceAction } from "../actions";
import { effectiveRate } from "../calc";
import { DownloadButton, FormAlert, FormRow, SubmitButton, useActionSubmit, useSubmitChord } from "./form-kit";
import { isoDateLabel, moneyCode } from "./format";

export interface RemittanceViewDTO {
  id: string;
  sentOn: string;
  usdSent: MoneyDTO;
  usdFees: MoneyDTO;
  receivedOn: string;
  pkrReceived: MoneyDTO;
  pkrFees: MoneyDTO;
  effectiveRate: string;
  bankReference: string;
  purposeCode: string | null;
  prcNumber: string | null;
  bankQuotedRate: string | null;
  referenceRate: string | null;
  senderLabel: string | null;
  recipientLabel: string | null;
  notes: string | null;
  recordedByName: string | null;
  voided: boolean;
  voidReason: string | null;
  locked: boolean;
}

/** "Rupees" / "Euros": the plural unit name for copy. */
const unitWord = (c: Currency) => currencyInfo(c).unit[1].split(" ").pop() ?? c;

function derive(usdSent: string, usdFees: string, pkr: string, base: Currency, payout: Currency): string | null {
  try {
    return effectiveRate(fromMajor(pkr, payout), fromMajor(usdSent, base), fromMajor(usdFees || "0", base));
  } catch {
    return null;
  }
}

/** The recorded remittance as a figure (the derived rate) over ledger rows (§5.3). */
export function RemittanceView({ r, runId, canVoid }: { r: RemittanceViewDTO; runId: string; canVoid: boolean }) {
  const [reason, setReason] = useState("");
  return (
    <div className={r.voided ? "opacity-70" : undefined}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-baseline gap-2">
            <span className="kw-figure-sm text-ink">{r.effectiveRate}</span>
            <span className="text-cell text-ink-muted">
              {r.pkrReceived.currency} per {r.usdSent.currency} · derived
            </span>
          </p>
          <p className="mt-2 text-cell text-ink-muted">
            {moneyCode(r.pkrReceived)} received ÷ <MoneyText value={{ amount: r.usdSent.amount - r.usdFees.amount, currency: r.usdSent.currency }} className="text-ink" /> converted ({r.usdSent.currency} sent less sender fees)
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {r.voided ? <StatusBadge tone="muted">Cancelled</StatusBadge> : r.locked ? <StatusBadge tone="success">Locked after the balance check</StatusBadge> : <StatusBadge tone="info">Recorded</StatusBadge>}
          <DownloadButton getUrl={getEvidenceUrlAction.bind(null, { kind: "remittance", id: r.id })} label="Proof of transfer" icon="file" variant="outline" />
          {canVoid && !r.voided && !r.locked && (
            <ConfirmDialog
              trigger={
                <Button variant="quiet" size="sm">
                  Void entry
                </Button>
              }
              title="Cancel this record of money in?"
              description="Only for a typing mistake before anyone is paid. The record and its proof stay on file, marked cancelled, and the month goes back to Approved."
              confirmLabel="Cancel this record"
              destructive
              onConfirm={async () => {
                const res = await voidRemittanceAction({ runId, remittanceId: r.id, reason });
                if (!res.ok) {
                  toast.error(res.error.message);
                  return false;
                }
                toast.success("Record cancelled", { description: "The month is back at Approved." });
              }}
            >
              <FormRow label="Reason" htmlFor="void-rem-reason" required>
                <Input id="void-rem-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
              </FormRow>
            </ConfirmDialog>
          )}
        </div>
      </div>
      <div className="mt-5 grid gap-x-10 md:grid-cols-2">
        <Ledger>
          <LedgerRow label={`${r.usdSent.currency} sent`} value={<MoneyText value={r.usdSent} />} meta={`Sent ${isoDateLabel(r.sentOn)}${r.senderLabel ? ` · from ${r.senderLabel}` : ""}`} lines={2} />
          <LedgerRow label="Sending fees" value={<MoneyText value={r.usdFees} />} meta="Company cost, never taken from anyone’s pay" lines={2} />
          <LedgerRow label={`${unitWord(r.pkrReceived.currency)} that arrived (${r.pkrReceived.currency})`} value={<span className="tabular font-medium">{moneyCode(r.pkrReceived)}</span>} meta={`Credited ${isoDateLabel(r.receivedOn)}${r.recipientLabel ? ` · to ${r.recipientLabel}` : ""}`} lines={2} />
          <LedgerRow label="Receiving-bank charges" value={<span className="tabular">{moneyCode(r.pkrFees)}</span>} />
        </Ledger>
        <Ledger>
          <LedgerRow label="Bank reference" value={<span className="tabular">{r.bankReference}</span>} />
          <LedgerRow label="Purpose code" value={r.purposeCode ?? <span className="text-ink-muted">—</span>} />
          <LedgerRow label="Remittance certificate number" value={r.prcNumber ?? <span className="text-ink-muted">—</span>} />
          <LedgerRow label="Bank-quoted rate" meta="A note only; never used for amounts" lines={2} value={<span className="tabular">{r.bankQuotedRate ?? "—"}</span>} />
          <LedgerRow label="Reference rate" meta="A note only" lines={2} value={<span className="tabular">{r.referenceRate ?? "—"}</span>} />
          <LedgerRow label="Recorded by" value={r.recordedByName ?? <span className="text-ink-muted">—</span>} />
        </Ledger>
      </div>
      {(r.notes || r.voided) && (
        <p className="mt-4 border-t border-line pt-3 text-cell text-ink-muted">
          {r.voided ? `Voided · ${r.voidReason ?? "no reason given"}` : r.notes}
        </p>
      )}
    </div>
  );
}

const DEFAULT_SENDER_FEE_MINOR = 2_500;
const toMinor = (v: string) => {
  const n = Number(v.replace(/,/g, "").trim());
  return v.trim() && Number.isFinite(n) ? Math.round(n * 100) : null;
};
const fmtUsd = (minor: number) => (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The run rate is payout received ÷ (base sent − sender fees), so the amount sent defaults to net
 * payroll PLUS the sender fee: then the converted amount exactly covers net pay and nothing is
 * silently taken from the payout float. Anything less is flagged before it is recorded. One column, the
 * derived rate as a live figure row, the one node in the sticky action bar.
 */
export function RemittanceForm(props: { runId: string; suggestedUsd: string; today: string; base: Currency; payout: Currency }) {
  return props.base === props.payout ? <FundsReadyForm {...props} /> : <CrossBorderRemittanceForm {...props} />;
}

/**
 * Same-currency payroll (no cross-border transfer): one "funds ready" confirmation. No rate, no
 * receiving fees; the amount defaults to net payroll and the reference is optional.
 */
function FundsReadyForm({ runId, suggestedUsd, today, base }: { runId: string; suggestedUsd: string; today: string; base: Currency }) {
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const netMinor = toMinor(suggestedUsd) ?? 0;
  const [amount, setAmount] = useState(fmtUsd(netMinor).replace(/,/g, ""));
  const { run, pending, errors, formError } = useActionSubmit();
  const amountMinor = toMinor(amount);
  const shortBy = amountMinor !== null ? netMinor - amountMinor : 0;
  return (
    <form
      ref={formRef}
      className="max-w-[560px] space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("runId", runId);
        fd.set("usdFees", "0");
        fd.set("pkrFees", "0");
        fd.set("receivedOn", String(fd.get("sentOn") ?? ""));
        fd.set("pkrReceived", String(fd.get("usdSent") ?? ""));
        void run(() => recordRemittanceAction(fd), { success: "Funds confirmed" });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow label={`Funds ready (${base})`} htmlFor="usdSent" error={errors.usdSent ?? errors.pkrReceived} hint={`Take-home pay this month: ${base} ${fmtUsd(netMinor)}`}>
          <Input id="usdSent" name="usdSent" inputMode="decimal" className="tabular" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormRow>
        <FormRow label="Ready on" htmlFor="sentOn" error={errors.sentOn ?? errors.receivedOn}>
          <Input id="sentOn" name="sentOn" type="date" required defaultValue={today} />
        </FormRow>
        <FormRow label="Reference" htmlFor="bankReference" error={errors.bankReference} optional hint="A bank or internal transfer reference">
          <Input id="bankReference" name="bankReference" />
        </FormRow>
        <FormRow label="Proof" htmlFor="proof" error={errors.proof} hint="Bank confirmation or statement: PDF or image, up to 10 MB">
          <Input id="proof" name="proof" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required />
        </FormRow>
      </div>
      {shortBy > 0 && (
        <p role="status" className="flex items-start gap-2 text-cell text-warn">
          <StateGlyph shape="half" color="warn" size={8} className="mt-1.5" />
          <span>
            {base} {fmtUsd(shortBy)} less than take-home pay. The difference comes from the payout float and must be explained at reconciliation.
          </span>
        </p>
      )}
      <FormRow label="Notes" htmlFor="notes" optional>
        <Textarea id="notes" name="notes" rows={2} />
      </FormRow>
      <FormAlert message={Object.keys(errors).length ? null : formError} />
      <StickyActionBar className="-mx-5 -mb-[1.125rem] rounded-b-md bg-slab/92 px-5 md:-mx-5 md:px-5" state="The month moves to Money arrived.">
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          Confirm funds
        </SubmitButton>
      </StickyActionBar>
    </form>
  );
}

function CrossBorderRemittanceForm({ runId, suggestedUsd, today, base, payout }: { runId: string; suggestedUsd: string; today: string; base: Currency; payout: Currency }) {
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const netMinor = toMinor(suggestedUsd) ?? 0;
  const [usdSent, setUsdSent] = useState(fmtUsd(netMinor + DEFAULT_SENDER_FEE_MINOR).replace(/,/g, ""));
  const [usdFees, setUsdFees] = useState(fmtUsd(DEFAULT_SENDER_FEE_MINOR));
  const [pkr, setPkr] = useState("");
  const { run, pending, errors, formError } = useActionSubmit();
  const rate = derive(usdSent, usdFees, pkr, base, payout);
  const payoutWord = unitWord(payout);
  const sentMinor = toMinor(usdSent);
  const feesMinor = toMinor(usdFees) ?? 0;
  const shortBy = sentMinor !== null ? netMinor - (sentMinor - feesMinor) : 0;

  return (
    <form
      ref={formRef}
      className="max-w-[560px] space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        fd.set("runId", runId);
        void run(() => recordRemittanceAction(fd), { success: "Money in recorded" });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow label={`${base} sent`} htmlFor="usdSent" error={errors.usdSent} hint={`Take-home ${base} ${fmtUsd(netMinor)} plus the sending fee`}>
          <Input id="usdSent" name="usdSent" inputMode="decimal" className="tabular" required value={usdSent} onChange={(e) => setUsdSent(e.target.value)} />
        </FormRow>
        <FormRow label={`Sending fees (${base})`} htmlFor="usdFees" error={errors.usdFees} hint="Company cost">
          <Input id="usdFees" name="usdFees" inputMode="decimal" className="tabular" value={usdFees} onChange={(e) => setUsdFees(e.target.value)} />
        </FormRow>
        <FormRow label="Sent on" htmlFor="sentOn" error={errors.sentOn}>
          <Input id="sentOn" name="sentOn" type="date" required defaultValue={today} />
        </FormRow>
        <FormRow label="Received on" htmlFor="receivedOn" error={errors.receivedOn}>
          <Input id="receivedOn" name="receivedOn" type="date" required defaultValue={today} />
        </FormRow>
        <FormRow label={`${payoutWord} that arrived (${payout})`} htmlFor="pkrReceived" error={errors.pkrReceived} hint="What landed, after any receiving-bank charge">
          <Input id="pkrReceived" name="pkrReceived" inputMode="decimal" className="tabular" required value={pkr} onChange={(e) => setPkr(e.target.value)} />
        </FormRow>
        <FormRow label={`Receiving bank charges (${payout})`} htmlFor="pkrFees" error={errors.pkrFees} optional>
          <Input id="pkrFees" name="pkrFees" inputMode="decimal" className="tabular" defaultValue="0" />
        </FormRow>
      </div>

      <div aria-live="polite" className="border-y border-line py-3">
        <p className="flex items-baseline justify-between gap-4">
          <span className="text-body text-ink-muted">
            {payout} per {base}, worked out
          </span>
          <span className="kw-figure-sm text-ink">{rate ?? "—"}</span>
        </p>
        <p className="mt-1.5 text-cell text-ink-muted">
          {payout} received ÷ ({base} sent − sender fees). You never type the rate.
        </p>
        {shortBy > 0 && (
          <p role="status" className="mt-2 flex items-start gap-2 text-cell text-warn">
            <StateGlyph shape="half" color="warn" size={8} className="mt-1.5" />
            <span>
              After fees, {base} {fmtUsd(shortBy)} less than net payroll is converted. Paying everyone at this rate takes the difference from the {payout} float, which must be explained at reconciliation.
            </span>
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormRow label="Bank reference" htmlFor="bankReference" error={errors.bankReference}>
          <Input id="bankReference" name="bankReference" required />
        </FormRow>
        <FormRow label="Proof of transfer" htmlFor="proof" error={errors.proof} hint="PDF or image, up to 10 MB">
          <Input id="proof" name="proof" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required />
        </FormRow>
        <FormRow label="Purpose code" htmlFor="purposeCode" optional hint="The remittance purpose code your bank asks for, if any">
          <Input id="purposeCode" name="purposeCode" />
        </FormRow>
        <FormRow label="Remittance certificate number" htmlFor="prcNumber" optional hint="If the receiving bank issues one">
          <Input id="prcNumber" name="prcNumber" />
        </FormRow>
        <FormRow label="Bank-quoted rate" htmlFor="bankQuotedRate" optional hint="A note only; never used for amounts" error={errors.bankQuotedRate}>
          <Input id="bankQuotedRate" name="bankQuotedRate" inputMode="decimal" className="tabular" />
        </FormRow>
        <FormRow label="Reference rate" htmlFor="referenceRate" optional hint="For example, the interbank rate that day" error={errors.referenceRate}>
          <Input id="referenceRate" name="referenceRate" inputMode="decimal" className="tabular" />
        </FormRow>
        <FormRow label="Sender account" htmlFor="senderLabel" optional>
          <Input id="senderLabel" name="senderLabel" placeholder="Example Co, operating account ····4471" />
        </FormRow>
        <FormRow label="Receiving account" htmlFor="recipientLabel" optional>
          <Input id="recipientLabel" name="recipientLabel" placeholder="Disbursing account ····2211" />
        </FormRow>
      </div>
      <FormRow label="Notes" htmlFor="notes" optional>
        <Textarea id="notes" name="notes" rows={2} />
      </FormRow>
      <FormAlert message={Object.keys(errors).length ? null : formError} />
      <StickyActionBar className="-mx-5 -mb-[1.125rem] rounded-b-md bg-slab/92 px-5 md:-mx-5 md:px-5" state={rate ? `${rate} ${payout} per ${base}. The month moves to Money arrived.` : `Enter the ${payoutWord.toLowerCase()} that arrived to work out the rate.`}>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          Record money in
        </SubmitButton>
      </StickyActionBar>
    </form>
  );
}

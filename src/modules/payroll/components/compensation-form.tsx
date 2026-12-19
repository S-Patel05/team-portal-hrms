"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { MoneyText } from "@/components/shell/money-text";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { Save } from "lucide-react";
import { fromMajor, money, type Currency } from "@/platform/money";
import { createCompensationAction } from "../actions";
import { itemTotals } from "../calc";
import { AmountRow, FormAlert, FormRow, SubmitButton, useActionSubmit, useSubmitChord } from "./form-kit";
import type { CatalogueDTO } from "./run-items";
import { useRegion } from "@/components/shell/region-context";

function cents(v: string, currency: Currency) {
  try {
    const m = fromMajor(v || "0", currency);
    return m.amount > 0 ? m.amount : 0;
  } catch {
    return 0;
  }
}

const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

/**
 * New effective-dated compensation record (PAY-01). Recurring lines only; one-offs are entered per
 * run. One column ≤ 560px, amounts as ruled rows, totals as live ledger rows, Save as the node
 * in the sticky action bar (§7, §5.12).
 */
export function CompensationForm({ employeeId, catalogue, current, today, personName }: { employeeId: string; catalogue: CatalogueDTO[]; current: Record<string, string>; today: string; personName: string }) {
  const [open, setOpen] = useState(false);
  const recurring = catalogue.filter((c) => c.recurring && c.code !== "lop");
  const [amounts, setAmounts] = useState<Record<string, string>>(current);
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState<"initial" | "raise" | "promotion" | "adjustment" | "correction">(Object.keys(current).length ? "raise" : "initial");
  const [note, setNote] = useState("");
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const { baseCurrency } = useRegion();
  const totals = itemTotals(
    recurring.map((c) => ({ kind: c.kind, amount: money(cents(amounts[c.id] ?? "", baseCurrency), baseCurrency) })),
    baseCurrency,
  );
  useMobileNode(open ? { label: "Save record", icon: Save, onSelect: () => formRef.current?.requestSubmit() } : { label: "Record a change", icon: Save, onSelect: () => setOpen(true) });

  if (!open) {
    return (
      <Button variant="node" className={NODE_ON_PHONE} onClick={() => setOpen(true)}>
        Record a change
      </Button>
    );
  }

  return (
    <form
      ref={formRef}
      className="slab kw-settle max-w-[560px] px-5 pt-4 pb-0"
      style={{ "--i": 1 } as React.CSSProperties}
      aria-labelledby="comp-form-title"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => createCompensationAction({ employeeId, effectiveFrom, reason, note, lines: recurring.map((c) => ({ lineTypeId: c.id, amount: amounts[c.id] ?? "" })) }), {
          success: `Compensation recorded for ${personName}`,
          onSuccess: () => setOpen(false),
        });
      }}
    >
      <h2 id="comp-form-title" className="kw-sub text-ink">
        New compensation record
      </h2>
      <p className="mt-1 text-cell text-ink-muted">{baseCurrency} per month. Payroll uses the latest record effective on or before the month’s last day; history is never overwritten.</p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <FormRow label="Starts on" htmlFor="eff" error={errors.effectiveFrom}>
          <Input id="eff" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} required />
        </FormRow>
        <FormRow label="Reason" htmlFor="reason">
          <Select value={reason} onValueChange={(v) => setReason(v as typeof reason)}>
            <SelectTrigger id="reason" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="initial">Starting pay</SelectItem>
              <SelectItem value="raise">Raise</SelectItem>
              <SelectItem value="promotion">Promotion</SelectItem>
              <SelectItem value="adjustment">Adjustment</SelectItem>
              <SelectItem value="correction">Correction</SelectItem>
            </SelectContent>
          </Select>
        </FormRow>
      </div>
      <div className="mt-6 space-y-6">
        {(["earning", "deduction"] as const).map((kind) => (
          <fieldset key={kind}>
            <legend className="kw-sub kw-sub--dense mb-1 text-ink">{kind === "earning" ? "Recurring earnings" : "Recurring deductions"}</legend>
            <div className="ledger">
              {recurring
                .filter((c) => c.kind === kind)
                .map((c) => (
                  <AmountRow key={c.id} id={`comp-${c.id}`} label={c.label} value={amounts[c.id] ?? ""} error={errors[`line.${c.id}`]} onChange={(v) => setAmounts((a) => ({ ...a, [c.id]: v }))} />
                ))}
            </div>
          </fieldset>
        ))}
      </div>
      <FormRow label="Note" htmlFor="comp-note" optional className="mt-6">
        <Textarea id="comp-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      </FormRow>
      <Ledger className="mt-6 border-t border-line-strong" aria-live="polite">
        <LedgerRow label="Monthly pay before deductions" value={<MoneyText value={totals.gross} />} />
        <LedgerRow label="Recurring deductions" value={<MoneyText value={totals.deductions} />} />
        <LedgerRow label="Usual take-home" value={<MoneyText value={totals.net} className="font-medium" />} />
      </Ledger>
      <FormAlert message={Object.keys(errors).length ? null : formError} />
      <StickyActionBar className="-mx-5 mt-5 rounded-b-md bg-slab/92 px-5 md:-mx-5 md:px-5" state={`Effective ${effectiveFrom || "—"} · ${reason === "initial" ? "initial offer" : reason}`}>
        <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵" className={NODE_ON_PHONE}>
          Save record
        </SubmitButton>
      </StickyActionBar>
    </form>
  );
}

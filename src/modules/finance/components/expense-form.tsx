"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { createExpenseAction, suggestRateAction, updateExpenseAction } from "../actions";
import { FormAlert, FormRow, SubmitButton, useActionSubmit, useSubmitChord } from "@/modules/payroll/components/form-kit";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";

export interface Option {
  id: string;
  name: string;
}

export interface ExpenseDraft {
  id?: string;
  description: string;
  categoryId: string;
  vendorId: string;
  incurredOn: string;
  amount: string;
  /** One of the company's book currencies (company settings). */
  currency: string;
  paymentMethod: string;
  teamId: string;
  fxRate: string;
  notes: string;
}

export const PAYMENT_METHODS: Record<string, string> = {
  card: "Card",
  bank_transfer: "Bank transfer",
  cash: "Cash",
  wise: "Wise",
  cheque: "Cheque",
  other: "Other",
};

const NONE = "__none";

/** Record / edit an expense (FIN-01) in the drawer. The FX rate defaults to the payroll run rate in force on that date. */
export function ExpenseForm({
  draft,
  categories,
  vendors,
  teams,
  threshold,
  onDone,
}: {
  draft: ExpenseDraft;
  categories: Option[];
  vendors: Option[];
  teams: Option[];
  threshold: string;
  onDone: () => void;
}) {
  const [v, setV] = useState(draft);
  const region = useRegion();
  const base = region.baseCurrency;
  const payout = payoutCurrencyOf(region);
  const choices = payout === base ? [base] : [base, payout];
  const [suggested, setSuggested] = useState<string | null>(null);
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const set = <K extends keyof ExpenseDraft>(k: K, val: ExpenseDraft[K]) => setV((x) => ({ ...x, [k]: val }));
  const over = v.currency === base && Number(v.amount.replace(/,/g, "")) > Number(threshold.replace(/,/g, ""));

  useEffect(() => {
    let alive = true;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v.incurredOn)) {
      void suggestRateAction({ date: v.incurredOn }).then((r) => {
        if (alive && r.ok) setSuggested(r.data);
      });
    }
    return () => {
      alive = false;
    };
  }, [v.incurredOn]);

  return (
    <form
      ref={formRef}
      className="flex h-full min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        for (const [k, val] of Object.entries(v)) if (val !== undefined) fd.set(k, String(val === NONE ? "" : val));
        if (v.vendorId === NONE) fd.set("vendorId", "");
        if (v.teamId === NONE) fd.set("teamId", "");
        void run(() => (draft.id ? updateExpenseAction(fd) : createExpenseAction(fd)), {
          success: draft.id ? "Expense updated" : over ? "Expense recorded · sent for approval" : "Expense recorded",
          onSuccess: onDone,
        });
      }}
    >
      <SheetHeader>
        <SheetTitle>{draft.id ? "Edit expense" : "Record an expense"}</SheetTitle>
        <SheetDescription>Stored in its original currency and converted at the rate in force on the day. Above {base} {threshold} it goes to a finance approver before it counts.</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        <FormRow label="Description" htmlFor="description" error={errors.description}>
          <Input id="description" value={v.description} onChange={(e) => set("description", e.target.value)} required />
        </FormRow>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Category" htmlFor="categoryId" error={errors.categoryId}>
            <Select value={v.categoryId} onValueChange={(x) => set("categoryId", x)}>
              <SelectTrigger id="categoryId" className="w-full">
                <SelectValue placeholder="Choose…" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Vendor" htmlFor="vendorId" error={errors.vendorId} optional>
            <Select value={v.vendorId || NONE} onValueChange={(x) => set("vendorId", x)}>
              <SelectTrigger id="vendorId" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>No vendor</SelectItem>
                {vendors.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Amount" htmlFor="amount" error={errors.amount} hint={over ? "Above the threshold · goes to an approver" : undefined}>
            <div className="flex gap-2">
              <Input id="amount" inputMode="decimal" className="tabular" value={v.amount} onChange={(e) => set("amount", e.target.value)} required />
              <Select value={v.currency} onValueChange={(x) => set("currency", x)}>
                <SelectTrigger className="w-24" aria-label="Currency">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </FormRow>
          <FormRow label="Date" htmlFor="incurredOn" error={errors.incurredOn}>
            <Input id="incurredOn" type="date" value={v.incurredOn} onChange={(e) => set("incurredOn", e.target.value)} required />
          </FormRow>
          <FormRow label="Paid by" htmlFor="paymentMethod">
            <Select value={v.paymentMethod} onValueChange={(x) => set("paymentMethod", x)}>
              <SelectTrigger id="paymentMethod" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(PAYMENT_METHODS).map(([k, l]) => (
                  <SelectItem key={k} value={k}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Team" htmlFor="teamId" optional hint="Leave empty for company-wide costs">
            <Select value={v.teamId || NONE} onValueChange={(x) => set("teamId", x)}>
              <SelectTrigger id="teamId" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Company-wide</SelectItem>
                {teams.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormRow>
        </div>
        {payout !== base && (
        <FormRow
          label={`${payout} per ${base}`}
          htmlFor="fxRate"
          optional
          error={errors.fxRate}
          hint={suggested ? `Leave empty to use the payroll run rate in force on that date, ${suggested}.` : "No payroll rate on record yet; enter the rate used."}
        >
          <Input id="fxRate" inputMode="decimal" className="tabular" placeholder={suggested ?? ""} value={v.fxRate} onChange={(e) => set("fxRate", e.target.value)} />
        </FormRow>
        )}
        {!draft.id && (
          <FormRow label="Receipt" htmlFor="receipt" optional error={errors.file} hint="PDF or image, up to 10 MB. Receipts are kept as evidence and cannot be replaced.">
            <Input id="receipt" name="receipt" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" />
          </FormRow>
        )}
        <FormRow label="Notes" htmlFor="notes" optional>
          <Textarea id="notes" rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
        </FormRow>
        <FormAlert message={Object.keys(errors).length ? null : formError} />
      </div>
      <SheetFooter className="flex-row items-center justify-between gap-3 border-t border-line">
        <Button type="button" variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          {draft.id ? "Save changes" : "Record expense"}
        </SubmitButton>
      </SheetFooter>
    </form>
  );
}

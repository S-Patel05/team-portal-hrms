"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState } from "@/components/shell/empty-state";
import { Ledger, LedgerRow } from "@/components/shell/ledger";
import { StatusBadge } from "@/components/shell/status-badge";
import { useMobileNode } from "@/components/shell/mobile-bar";
import { toMajorString, type MoneyDTO } from "@/platform/money";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { generateRecurringNowAction, saveRecurringAction, setRecurringPausedAction } from "../actions";
import { FormAlert, FormRow, SavingLine, SubmitButton, useActionSubmit, useDrawerSide, useSubmitChord } from "@/modules/payroll/components/form-kit";
import { isoDateLabel, monthLabel } from "@/modules/payroll/components/format";
import { PAYMENT_METHODS, type Option } from "./expense-form";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";
import { fmtMoneyCode } from "@/platform/money/display";

export interface RecurringDTO {
  id: string;
  description: string;
  categoryId: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
  teamId: string | null;
  teamName: string | null;
  amount: MoneyDTO;
  paymentMethod: string;
  dayOfMonth: number;
  startMonth: string;
  endMonth: string | null;
  notes: string | null;
  paused: boolean;
  lastGenerated: string | null;
}

type Draft = {
  id?: string;
  description: string;
  categoryId: string;
  vendorId: string;
  amount: string;
  /** One of the company's book currencies (company settings). */
  currency: string;
  paymentMethod: string;
  teamId: string;
  dayOfMonth: string;
  startMonth: string;
  endMonth: string;
  notes: string;
};
const NONE = "__none";
const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

/** The next date this entry is recorded, from today, its day of month and what has already run. */
export function nextRun(r: RecurringDTO, today: string): string | null {
  const [ty, tm, td] = today.split("-").map(Number);
  let y = ty;
  let m = tm;
  const last = r.lastGenerated?.slice(0, 7);
  const thisMonth = `${ty}-${String(tm).padStart(2, "0")}`;
  if (last === thisMonth || td > r.dayOfMonth) {
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  const start = r.startMonth.slice(0, 7);
  let ym = `${y}-${String(m).padStart(2, "0")}`;
  if (ym < start) ym = start;
  if (r.endMonth && ym > r.endMonth.slice(0, 7)) return null;
  return `${ym}-${String(r.dayOfMonth).padStart(2, "0")}`;
}

function RecurringForm({ draft, categories, vendors, teams, onDone }: { draft: Draft; categories: Option[]; vendors: Option[]; teams: Option[]; onDone: () => void }) {
  const region = useRegion();
  const payout = payoutCurrencyOf(region);
  const choices = payout === region.baseCurrency ? [region.baseCurrency] : [region.baseCurrency, payout];
  const [v, setV] = useState(draft);
  const set = <K extends keyof Draft>(k: K, val: Draft[K]) => setV((x) => ({ ...x, [k]: val }));
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  return (
    <form
      ref={formRef}
      className="flex h-full min-h-0 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void run(
          () =>
            saveRecurringAction({
              id: v.id ?? null,
              description: v.description,
              categoryId: v.categoryId,
              vendorId: v.vendorId && v.vendorId !== NONE ? v.vendorId : null,
              amount: v.amount,
              currency: v.currency,
              paymentMethod: v.paymentMethod as "card",
              teamId: v.teamId && v.teamId !== NONE ? v.teamId : null,
              dayOfMonth: Number(v.dayOfMonth),
              startMonth: v.startMonth,
              endMonth: v.endMonth || null,
              notes: v.notes,
            }),
          { success: draft.id ? "Recurring expense updated" : "Recurring expense added", onSuccess: onDone },
        );
      }}
    >
      <SheetHeader>
        <SheetTitle>{draft.id ? "Edit recurring expense" : "New recurring expense"}</SheetTitle>
        <SheetDescription>An entry is recorded on the chosen day each month, at the rate in force that day. Each month is recorded once.</SheetDescription>
      </SheetHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
        <FormRow label="Description" htmlFor="r-desc" error={errors.description}>
          <Input id="r-desc" value={v.description} onChange={(e) => set("description", e.target.value)} required />
        </FormRow>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Category" htmlFor="r-cat" error={errors.categoryId}>
            <Select value={v.categoryId} onValueChange={(x) => set("categoryId", x)}>
              <SelectTrigger id="r-cat" className="w-full">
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
          <FormRow label="Vendor" htmlFor="r-ven" optional>
            <Select value={v.vendorId || NONE} onValueChange={(x) => set("vendorId", x)}>
              <SelectTrigger id="r-ven" className="w-full">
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
          <FormRow label="Amount" htmlFor="r-amt" error={errors.amount}>
            <div className="flex gap-2">
              <Input id="r-amt" inputMode="decimal" className="tabular" value={v.amount} onChange={(e) => set("amount", e.target.value)} required />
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
          <FormRow label="Day of the month" htmlFor="r-day" error={errors.dayOfMonth} hint="1 to 28">
            <Input id="r-day" inputMode="numeric" className="tabular" value={v.dayOfMonth} onChange={(e) => set("dayOfMonth", e.target.value.replace(/\D/g, ""))} />
          </FormRow>
          <FormRow label="Starts" htmlFor="r-start" error={errors.startMonth}>
            <Input id="r-start" type="month" value={v.startMonth} onChange={(e) => set("startMonth", e.target.value)} required />
          </FormRow>
          <FormRow label="Ends" htmlFor="r-end" optional error={errors.endMonth}>
            <Input id="r-end" type="month" value={v.endMonth} onChange={(e) => set("endMonth", e.target.value)} />
          </FormRow>
          <FormRow label="Paid by" htmlFor="r-pay">
            <Select value={v.paymentMethod} onValueChange={(x) => set("paymentMethod", x)}>
              <SelectTrigger id="r-pay" className="w-full">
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
          <FormRow label="Team" htmlFor="r-team" optional>
            <Select value={v.teamId || NONE} onValueChange={(x) => set("teamId", x)}>
              <SelectTrigger id="r-team" className="w-full">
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
        <FormRow label="Notes" htmlFor="r-notes" optional>
          <Textarea id="r-notes" rows={2} value={v.notes} onChange={(e) => set("notes", e.target.value)} />
        </FormRow>
        <FormAlert message={Object.keys(errors).length ? null : formError} />
      </div>
      <SheetFooter className="flex-row items-center justify-between gap-3 border-t border-line">
        <Button type="button" variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          {draft.id ? "Save changes" : "Add recurring expense"}
        </SubmitButton>
      </SheetFooter>
    </form>
  );
}

/** One recurring expense as a ledger row with its next-run figure; pause/resume settles optimistically with a saving line. */
function RecurringRow({ r, today, onEdit }: { r: RecurringDTO; today: string; onEdit: () => void }) {
  const router = useRouter();
  const [paused, setPaused] = useState(r.paused);
  const [saving, setSaving] = useState(false);
  const next = paused ? null : nextRun(r, today);
  const toggle = async () => {
    const to = !paused;
    setPaused(to);
    setSaving(true);
    const res = await setRecurringPausedAction({ id: r.id, paused: to });
    setSaving(false);
    if (!res.ok) {
      setPaused(!to);
      toast.error(res.error.message);
      return;
    }
    router.refresh();
  };
  return (
    <LedgerRow
      lines={2}
      className={cn("relative", paused && "text-ink-muted")}
      label={<span className={cn("font-medium", paused ? "text-ink-muted" : "text-ink")}>{r.description}</span>}
      meta={
        <>
          {r.categoryName}
          {r.vendorName ? ` · ${r.vendorName}` : ""}
          {r.teamName ? ` · ${r.teamName}` : ""} · {PAYMENT_METHODS[r.paymentMethod]} · day {r.dayOfMonth} from {monthLabel(r.startMonth)}
          {r.endMonth ? ` to ${monthLabel(r.endMonth)}` : ""}
          {r.lastGenerated ? ` · last recorded for ${monthLabel(r.lastGenerated, "long")}` : " · not recorded yet"}
        </>
      }
      state={paused ? <StatusBadge tone="muted">Paused</StatusBadge> : next ? <StatusBadge tone="neutral">Next {isoDateLabel(next)}</StatusBadge> : <StatusBadge tone="muted">Ended</StatusBadge>}
      value={<span className="tabular">{fmtMoneyCode(r.amount)}</span>}
      action={
        <span className="flex gap-1">
          <Button size="sm" variant="quiet" aria-label={paused ? `Resume ${r.description}` : `Pause ${r.description}`} aria-disabled={saving || undefined} onClick={toggle}>
            {paused ? "Resume" : "Pause"}
          </Button>
          <Button size="sm" variant="quiet" aria-label={`Edit ${r.description}`} onClick={onEdit}>
            Edit
          </Button>
        </span>
      }
    >
      <SavingLine active={saving} />
    </LedgerRow>
  );
}

export function RecurringView({ rows, categories, vendors, teams, today }: { rows: RecurringDTO[]; categories: Option[]; vendors: Option[]; teams: Option[]; today: string }) {
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const side = useDrawerSide();
  const { baseCurrency } = useRegion();
  const blank: Draft = { description: "", categoryId: "", vendorId: "", amount: "", currency: baseCurrency, paymentMethod: "card", teamId: "", dayOfMonth: "1", startMonth: today.slice(0, 7), endMonth: "", notes: "" };
  useMobileNode({ label: "New recurring expense", icon: Repeat, onSelect: () => setEditing(blank) });
  const toEdit = (r: RecurringDTO): Draft => ({
    id: r.id,
    description: r.description,
    categoryId: r.categoryId,
    vendorId: r.vendorId ?? "",
    amount: toMajorString(r.amount),
    currency: r.amount.currency,
    paymentMethod: r.paymentMethod,
    teamId: r.teamId ?? "",
    dayOfMonth: String(r.dayOfMonth),
    startMonth: r.startMonth.slice(0, 7),
    endMonth: r.endMonth?.slice(0, 7) ?? "",
    notes: r.notes ?? "",
  });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="outline"
          aria-disabled={busy || undefined}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await generateRecurringNowAction({});
            setBusy(false);
            if (!r.ok) toast.error(r.error.message);
            else toast.success(r.data.created ? `${r.data.created} ${r.data.created === 1 ? "entry" : "entries"} recorded` : "Everything due this month is already recorded");
          }}
        >
          Record what is due now
        </Button>
        <Button variant="node" className={NODE_ON_PHONE} onClick={() => setEditing(blank)}>
          New recurring expense
        </Button>
      </div>
      {rows.length === 0 ? (
        <EmptyState piece="upper" title="No recurring expenses yet." description="Add subscriptions, rent and other fixed costs once; each is recorded every month on its day, at the rate in force that day." />
      ) : (
        <div className="slab px-5 py-1">
          <Ledger>
            {rows.map((r) => (
              <RecurringRow key={r.id} r={r} today={today} onEdit={() => setEditing(toEdit(r))} />
            ))}
          </Ledger>
        </div>
      )}
      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent side={side} className={side === "bottom" ? "h-[82dvh]" : "w-full sm:max-w-lg"}>
          {editing && <RecurringForm draft={editing} categories={categories} vendors={vendors} teams={teams} onDone={() => setEditing(null)} />}
        </SheetContent>
      </Sheet>
    </div>
  );
}

"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MoneyText } from "@/components/shell/money-text";
import { cn } from "@/lib/utils";
import { CORE_CURRENCIES, type Currency } from "@/platform/money";
import { saveTierPricingAction } from "../actions";
import {
  DEFAULT_MILESTONES,
  FULL_BP,
  LINE_UNITS,
  LINE_UNIT_LABEL,
  formatBp,
  formatQuantity,
  lineAmount,
  milestoneAmounts,
  minorToMajorInput,
  parseMajor,
  parsePercent,
  parseQuantity,
  validateSheet,
  type LineUnit,
} from "../lib/calc";
import type { TierPricing } from "../lib/dto";
import { useAction } from "./use-action";

interface LineDraft {
  key: string;
  kind: "fee" | "discount";
  label: string;
  description: string;
  quantity: string;
  unit: LineUnit;
  unitPrice: string;
}
interface MilestoneDraft {
  key: string;
  label: string;
  trigger: string;
  percent: string;
}

let seq = 0;
const nextKey = () => `k${++seq}`;

function toLines(t: TierPricing): LineDraft[] {
  return t.lines.map((l) => ({
    key: l.id,
    kind: l.kind,
    label: l.label,
    description: l.description,
    quantity: formatQuantity(l.quantityHundredths),
    unit: l.unit,
    unitPrice: minorToMajorInput(l.unitMinor),
  }));
}

function toMilestones(t: TierPricing): MilestoneDraft[] {
  const src = t.milestones.length ? t.milestones : DEFAULT_MILESTONES.map((m, i) => ({ id: `d${i}`, ...m }));
  return src.map((m) => ({ key: m.id, label: m.label, trigger: m.trigger, percent: String(m.percentBp / 100) }));
}

/** Manager price sheet for one tier: line items, payment milestones, internal note (PROP-03). */
export function TierPriceSheet({ proposalId, tier, canEdit }: { proposalId: string; tier: TierPricing; canEdit: boolean }) {
  const { run, pending, error } = useAction();
  const [currency, setCurrency] = useState<Currency>(tier.currency);
  const [lines, setLines] = useState<LineDraft[]>(() => toLines(tier));
  const [milestones, setMilestones] = useState<MilestoneDraft[]>(() => toMilestones(tier));
  const [note, setNote] = useState(tier.note);
  const [showIssues, setShowIssues] = useState(false);
  const effortDays = tier.effortTenths / 10;

  const parsed = useMemo(() => {
    const ls = lines.map((l) => ({
      kind: l.kind,
      label: l.label,
      description: l.description,
      quantityHundredths: parseQuantity(l.quantity) ?? 0,
      unit: l.unit,
      unitMinor: parseMajor(l.unitPrice) ?? -1,
    }));
    const ms = milestones.map((m) => ({ label: m.label, trigger: m.trigger, percentBp: parsePercent(m.percent) ?? 0 }));
    const issues = validateSheet({ currency, lines: ls, milestones: ms });
    const amounts = ls.map((l) => (l.quantityHundredths > 0 && l.unitMinor >= 0 ? lineAmount(l) : null));
    const total = amounts.reduce<number>((s, a) => s + (a ?? 0), 0);
    const bpSum = ms.reduce((s, m) => s + m.percentBp, 0);
    const msAmounts = bpSum > 0 ? milestoneAmounts(total, currency, ms.map((m) => m.percentBp)) : ms.map(() => 0);
    return { ls, ms, issues, amounts, total, bpSum, msAmounts };
  }, [lines, milestones, currency]);

  const issueFor = (field: string) => (showIssues ? parsed.issues.find((i) => i.field === field)?.message : undefined);
  const dayRate = effortDays > 0 && parsed.total > 0 ? Math.round(parsed.total / effortDays) : null;
  const id = (f: string) => `price-${tier.tierId}-${f}`;

  return (
    <form
      className="space-y-6"
      onSubmit={async (e) => {
        e.preventDefault();
        setShowIssues(true);
        if (parsed.issues.length) return;
        await run(
          saveTierPricingAction,
          { proposalId, tierId: tier.tierId, currency, note, revision: tier.revision, lines: parsed.ls, milestones: parsed.ms },
          { success: `${tier.tierName} prices saved` },
        );
      }}
    >
      <div className="flex flex-col gap-4 border-b border-line pb-5 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="text-cell text-ink-muted">{tier.tierName} total</p>
          <MoneyText amount={parsed.total} currency={currency} className="kw-figure-sm text-ink" />
          <p className="tabular mt-1 text-cell text-ink-muted">
            {tier.weeks} weeks · {formatQuantity(tier.effortTenths * 10)} person-days
            {dayRate !== null && (
              <>
                {" "}
                · effective <MoneyText amount={dayRate} currency={currency} className="font-normal" /> per person-day
              </>
            )}
          </p>
        </div>
        <div className="flex items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={id("currency")}>Currency</Label>
            <Select value={currency} onValueChange={(v) => setCurrency(v as Currency)} disabled={!canEdit}>
              <SelectTrigger id={id("currency")} className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CORE_CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {tier.updatedAt && (
            <p className="flex items-center gap-1 pb-2 text-cell text-ink-muted">
              Revision {tier.revision}
              {tier.updatedByName ? ` by ${tier.updatedByName}` : ""}
            </p>
          )}
        </div>
      </div>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Line items</legend>
        {issueFor("lines") && <p className="text-cell text-bad">{issueFor("lines")}</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[46rem] text-body">
            <thead>
              <tr className="border-b border-line text-cell text-ink-muted">
                <th scope="col" className="w-28 py-2 pr-2 text-left font-medium">
                  Type
                </th>
                <th scope="col" className="py-2 pr-2 text-left font-medium">
                  Item
                </th>
                <th scope="col" className="w-20 py-2 pr-2 text-right font-medium">
                  Qty
                </th>
                <th scope="col" className="w-36 py-2 pr-2 text-left font-medium">
                  Unit
                </th>
                <th scope="col" className="w-32 py-2 pr-2 text-right font-medium">
                  Unit price
                </th>
                <th scope="col" className="w-32 py-2 text-right font-medium">
                  Amount
                </th>
                {canEdit && <th scope="col" className="w-10" aria-label="Remove" />}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const set = (patch: Partial<LineDraft>) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, ...patch } : x)));
                const amount = parsed.amounts[i];
                return (
                  <tr key={l.key} className="border-b border-line align-top">
                    <td className="py-2 pr-2">
                      <Select value={l.kind} onValueChange={(v) => set({ kind: v as LineDraft["kind"] })} disabled={!canEdit}>
                        <SelectTrigger aria-label={`Line ${i + 1} type`} className="h-9 coarse:h-11 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="fee">Fee</SelectItem>
                          <SelectItem value="discount">Discount</SelectItem>
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="space-y-1 py-2 pr-2">
                      <Input aria-label={`Line ${i + 1} label`} className="h-9 coarse:h-11" value={l.label} onChange={(e) => set({ label: e.target.value })} disabled={!canEdit} maxLength={160} aria-invalid={issueFor(`lines.${i}.label`) ? true : undefined} />
                      <Input
                        aria-label={`Line ${i + 1} description`}
                        className="h-7 text-cell text-ink-muted"
                        placeholder="Description (optional)"
                        value={l.description}
                        onChange={(e) => set({ description: e.target.value })}
                        disabled={!canEdit}
                        maxLength={600}
                      />
                      {(issueFor(`lines.${i}.label`) || issueFor(`lines.${i}.quantity`) || issueFor(`lines.${i}.unit`)) && (
                        <p className="text-cell text-bad">{issueFor(`lines.${i}.label`) ?? issueFor(`lines.${i}.quantity`) ?? issueFor(`lines.${i}.unit`)}</p>
                      )}
                    </td>
                    <td className="py-2 pr-2">
                      <Input aria-label={`Line ${i + 1} quantity`} inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" value={l.quantity} onChange={(e) => set({ quantity: e.target.value })} disabled={!canEdit} />
                    </td>
                    <td className="py-2 pr-2">
                      <Select value={l.unit} onValueChange={(v) => set({ unit: v as LineUnit })} disabled={!canEdit}>
                        <SelectTrigger aria-label={`Line ${i + 1} unit`} className="h-9 coarse:h-11 w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LINE_UNITS.map((u) => (
                            <SelectItem key={u} value={u}>
                              {LINE_UNIT_LABEL[u]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="py-2 pr-2">
                      <Input aria-label={`Line ${i + 1} unit price`} inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" value={l.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} disabled={!canEdit} />
                    </td>
                    <td className="py-2 text-right align-middle">{amount === null ? <span className="text-ink-muted">—</span> : <MoneyText amount={amount} currency={currency} />}</td>
                    {canEdit && (
                      <td className="py-2 pl-1 text-right">
                        <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove line ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          <Trash2 />
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" colSpan={5} className="py-3 pr-2 text-right font-semibold">
                  Total
                </th>
                <td className="py-3 text-right">
                  <MoneyText amount={parsed.total} currency={currency} className="font-semibold" />
                </td>
                {canEdit && <td />}
              </tr>
            </tfoot>
          </table>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { key: nextKey(), kind: "fee", label: "", description: "", quantity: "1", unit: "fixed", unitPrice: "" }])}>
              <Plus /> Add line
            </Button>
            {effortDays > 0 && (
              <Button
                type="button"
                variant="quiet"
                size="sm"
                onClick={() =>
                  setLines((ls) => [
                    ...ls,
                    { key: nextKey(), kind: "fee", label: "Build and test", description: "Engineering, QA and release for the in-scope requirements.", quantity: formatQuantity(tier.effortTenths * 10), unit: "person-day", unitPrice: "" },
                  ])
                }
              >
                <Plus /> Add effort line ({formatQuantity(tier.effortTenths * 10)} days)
              </Button>
            )}
          </div>
        )}
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="flex w-full items-baseline justify-between gap-3 kw-sub">
          Payment milestones
          <span className={cn("tabular text-cell font-normal", parsed.bpSum === FULL_BP ? "text-ok-ink" : "text-wait-ink")}>{formatBp(parsed.bpSum)} of 100%</span>
        </legend>
        {issueFor("milestones") && <p className="text-cell text-bad">{issueFor("milestones")}</p>}
        <ol className="space-y-2">
          {milestones.map((m, i) => {
            const set = (patch: Partial<MilestoneDraft>) => setMilestones((ms) => ms.map((x) => (x.key === m.key ? { ...x, ...patch } : x)));
            return (
              <li key={m.key} className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_5.5rem_8rem_2.25rem]">
                <Input aria-label={`Milestone ${i + 1} name`} className="h-9 coarse:h-11" value={m.label} onChange={(e) => set({ label: e.target.value })} disabled={!canEdit} maxLength={120} />
                <Input aria-label={`Milestone ${i + 1} trigger`} className="h-9 coarse:h-11" placeholder="When it is due" value={m.trigger} onChange={(e) => set({ trigger: e.target.value })} disabled={!canEdit} maxLength={200} />
                <div className="relative">
                  <Input aria-label={`Milestone ${i + 1} share in percent`} inputMode="decimal" className="tabular h-9 coarse:h-11 pr-6 text-right" value={m.percent} onChange={(e) => set({ percent: e.target.value })} disabled={!canEdit} />
                  <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-cell text-ink-muted">%</span>
                </div>
                <MoneyText amount={parsed.msAmounts[i] ?? 0} currency={currency} className="text-right" />
                {canEdit ? (
                  <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove milestone ${i + 1}`} onClick={() => setMilestones((ms) => ms.filter((x) => x.key !== m.key))} disabled={milestones.length <= 1}>
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
              </li>
            );
          })}
        </ol>
        {canEdit && milestones.length < 12 && (
          <Button type="button" variant="outline" size="sm" onClick={() => setMilestones((ms) => [...ms, { key: nextKey(), label: "", trigger: "", percent: "" }])}>
            <Plus /> Add milestone
          </Button>
        )}
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor={id("note")}>
          Internal note <span className="font-normal text-ink-muted">(managers only, never shown to the client)</span>
        </Label>
        <Textarea id={id("note")} rows={2} value={note} onChange={(e) => setNote(e.target.value)} disabled={!canEdit} maxLength={2000} />
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-cell text-ink-muted" aria-live="polite">
            {error?.code === "CONFLICT" ? <span className="text-bad">{error.message}</span> : showIssues && parsed.issues.length ? <span className="text-bad">{parsed.issues[0].message}</span> : "Every save is kept in the pricing history."}
          </p>
          <Button type="submit" variant="outline" disabled={pending}>
            Save {tier.tierName} prices
          </Button>
        </div>
      )}
    </form>
  );
}

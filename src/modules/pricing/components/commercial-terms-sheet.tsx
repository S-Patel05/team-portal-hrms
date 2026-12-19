"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CORE_CURRENCIES, type Currency } from "@/platform/money";
import { CLIENT_COST_CADENCES, CLIENT_COST_CADENCE_LABEL, COMMERCIAL_UNIT_LABEL } from "@/modules/exports/commercial-layout";
import { saveCommercialTermsAction } from "../actions";
import { minorToMajorInput, parseMajor } from "../lib/calc";
import { ADDON_UNITS, SUPPORT_UNITS, validateTerms, type AddonUnit, type ClientCostCadence, type CommercialTermsInput, type SupportUnit } from "../lib/terms";
import type { CommercialTermsView } from "../lib/dto";
import { useAction } from "./use-action";

let seq = 0;
const nextKey = () => `t${++seq}`;

interface AddonDraft {
  key: string;
  label: string;
  description: string;
  price: string;
  unit: AddonUnit;
}
interface RateDraft {
  key: string;
  service: string;
  response: string;
  rate: string;
  unit: SupportUnit;
}
interface CostDraft {
  key: string;
  item: string;
  amount: string;
  costNote: string;
  cadence: ClientCostCadence;
}

const intOrNull = (s: string): number | null => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};
const hundredthsOrNull = (s: string): number | null => {
  const t = s.replace("%", "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};
const moneyOrNull = (s: string): number | null => (s.trim() ? (parseMajor(s) ?? NaN) : null);
const lines = (s: string) =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
const str = (n: number | null, div = 1) => (n === null ? "" : String(n / div));

function Field({ id, label, hint, error, children, className }: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className ?? "space-y-1.5"}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-cell text-bad">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-cell text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Proposal-level commercial terms (PROP-03, DOC-STYLE C2): add-ons, support and maintenance, what the price
 * covers, client-paid costs, payment terms and price validity. Printed only in priced copies (manager /
 * client_priced), in the "Commercial terms" section before "Next steps". One save = one revision.
 */
export function CommercialTermsSheet({ proposalId, terms, canEdit }: { proposalId: string; terms: CommercialTermsView; canEdit: boolean }) {
  const { run, pending, error } = useAction();
  const [currency, setCurrency] = useState<Currency>((CORE_CURRENCIES as readonly string[]).includes(terms.currency) ? (terms.currency as Currency) : "USD");
  const [v, setV] = useState({
    paymentDueDays: str(terms.paymentDueDays),
    latePaymentSuspendDays: str(terms.latePaymentSuspendDays),
    delayPenalty: terms.delayPenaltyPerDayMinor === null ? "" : minorToMajorInput(terms.delayPenaltyPerDayMinor),
    delayCap: str(terms.delayPenaltyCapBp, 100),
    pricesValidUntil: terms.pricesValidUntil ?? "",
    addonValidityMonths: str(terms.addonValidityMonths),
    freeSupportDays: str(terms.freeSupportDays),
    freeFixHours: str(terms.freeFixHundredthHours, 100),
    included: terms.included.join("\n"),
    excluded: terms.excluded.join("\n"),
    note: terms.note,
  });
  const [deposit, setDeposit] = useState(terms.depositNonRefundable);
  const [addons, setAddons] = useState<AddonDraft[]>(() => terms.addons.map((a) => ({ key: nextKey(), label: a.label, description: a.description, price: minorToMajorInput(a.amountMinor), unit: a.unit })));
  const [rates, setRates] = useState<RateDraft[]>(() => terms.supportRates.map((r) => ({ key: nextKey(), service: r.service, response: r.response, rate: r.rateMinor === null ? "" : minorToMajorInput(r.rateMinor), unit: r.unit })));
  const [costs, setCosts] = useState<CostDraft[]>(() =>
    terms.clientCosts.map((c) => ({ key: nextKey(), item: c.item, amount: c.amountMinor === null ? "" : minorToMajorInput(c.amountMinor), costNote: c.costNote, cadence: c.cadence })),
  );
  const [showIssues, setShowIssues] = useState(false);

  const parsed = useMemo(() => {
    const input: CommercialTermsInput = {
      currency,
      note: v.note,
      paymentDueDays: intOrNull(v.paymentDueDays),
      latePaymentSuspendDays: intOrNull(v.latePaymentSuspendDays),
      depositNonRefundable: deposit,
      delayPenaltyPerDayMinor: moneyOrNull(v.delayPenalty),
      delayPenaltyCapBp: hundredthsOrNull(v.delayCap),
      pricesValidUntil: v.pricesValidUntil || null,
      addonValidityMonths: intOrNull(v.addonValidityMonths),
      freeSupportDays: intOrNull(v.freeSupportDays),
      freeFixHundredthHours: hundredthsOrNull(v.freeFixHours),
      addons: addons.map((a) => ({ label: a.label, description: a.description, amountMinor: parseMajor(a.price) ?? -1, unit: a.unit })),
      supportRates: rates.map((r) => ({ service: r.service, response: r.response, rateMinor: moneyOrNull(r.rate), unit: r.unit })),
      included: lines(v.included),
      excluded: lines(v.excluded),
      clientCosts: costs.map((c) => ({ item: c.item, amountMinor: moneyOrNull(c.amount), costNote: c.costNote, cadence: c.cadence })),
    };
    return { input, issues: validateTerms(input) };
  }, [currency, v, deposit, addons, rates, costs]);

  const issueFor = (field: string) => (showIssues ? parsed.issues.find((i) => i.field === field || i.field.startsWith(`${field}.`))?.message : undefined);
  const id = (f: string) => `terms-${f}`;
  const text = (k: keyof typeof v, label: string, opts: { hint?: string; field?: string; inputMode?: "numeric" | "decimal"; suffix?: string; type?: string; className?: string } = {}) => {
    const err = issueFor(opts.field ?? k);
    return (
      <Field id={id(k)} label={label} hint={opts.hint} error={err} className={opts.className}>
        <div className="relative">
          <Input
            id={id(k)}
            type={opts.type ?? "text"}
            inputMode={opts.inputMode}
            className={opts.suffix ? "tabular pr-14" : opts.inputMode ? "tabular" : undefined}
            value={v[k]}
            onChange={(e) => setV({ ...v, [k]: e.target.value })}
            disabled={!canEdit}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? `${id(k)}-error` : opts.hint ? `${id(k)}-hint` : undefined}
          />
          {opts.suffix && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-cell text-ink-muted">{opts.suffix}</span>}
        </div>
      </Field>
    );
  };

  return (
    <form
      className="space-y-8"
      onSubmit={async (e) => {
        e.preventDefault();
        setShowIssues(true);
        if (parsed.issues.length) return;
        await run(saveCommercialTermsAction, { proposalId, revision: terms.revision, ...parsed.input }, { success: "Commercial terms saved" });
      }}
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <p className="max-w-2xl text-cell text-ink-muted">
          Printed only in the manager copy and in client copies that include pricing, as the &ldquo;Commercial terms&rdquo; section just before &ldquo;Next steps&rdquo;. Leave a field empty to leave it out of the document.
        </p>
        <div className="flex items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={id("currency")}>Currency</Label>
            <Select value={currency} onValueChange={(c) => setCurrency(c as Currency)} disabled={!canEdit}>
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
          {terms.updatedAt && (
            <p className="flex items-center gap-1 pb-2 text-cell text-ink-muted">
              Revision {terms.revision}
              {terms.updatedByName ? ` by ${terms.updatedByName}` : ""}
            </p>
          )}
        </div>
      </div>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Payment terms</legend>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {text("paymentDueDays", "Invoices due within", { inputMode: "numeric", suffix: "bus. days" })}
          {text("latePaymentSuspendDays", "Work pauses when late by", { inputMode: "numeric", suffix: "days" })}
          {text("delayPenalty", "Delay reduction per day", { field: "delayPenaltyPerDayMinor", inputMode: "decimal", suffix: currency, hint: "supplier-caused delays only." })}
          {text("delayCap", "Reduction capped at", { field: "delayPenaltyCapBp", inputMode: "decimal", suffix: "% of total" })}
        </div>
        <label className="flex items-center gap-2 text-body">
          <Checkbox checked={deposit} onCheckedChange={(c) => setDeposit(c === true)} disabled={!canEdit} />
          The first payment is non-refundable once work has started
        </label>
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Price validity</legend>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {text("pricesValidUntil", "Prices valid until", { type: "date", hint: "The proposal's own validity is set on its options page." })}
          {text("addonValidityMonths", "Add-on prices hold for", { inputMode: "numeric", suffix: "months" })}
        </div>
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Optional add-ons</legend>
        {issueFor("addons") && <p className="text-cell text-bad">{issueFor("addons")}</p>}
        {addons.length === 0 && <p className="text-cell text-ink-muted">No add-ons. Modules that are not in any option can be priced here for later.</p>}
        <ol className="space-y-2">
          {addons.map((a, i) => {
            const set = (patch: Partial<AddonDraft>) => setAddons((xs) => xs.map((x) => (x.key === a.key ? { ...x, ...patch } : x)));
            const err = issueFor(`addons.${i}`);
            return (
              <li key={a.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_8rem_9rem_2.25rem]">
                <Input aria-label={`Add-on ${i + 1} name`} placeholder="Add-on" className="h-9 coarse:h-11" value={a.label} onChange={(e) => set({ label: e.target.value })} disabled={!canEdit} maxLength={160} />
                <Input aria-label={`Add-on ${i + 1} description`} placeholder="What it adds" className="h-9 coarse:h-11" value={a.description} onChange={(e) => set({ description: e.target.value })} disabled={!canEdit} maxLength={600} />
                <Input aria-label={`Add-on ${i + 1} price`} placeholder="Price" inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" value={a.price} onChange={(e) => set({ price: e.target.value })} disabled={!canEdit} />
                <Select value={a.unit} onValueChange={(u) => set({ unit: u as AddonUnit })} disabled={!canEdit}>
                  <SelectTrigger aria-label={`Add-on ${i + 1} charged`} className="h-9 coarse:h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADDON_UNITS.map((u) => (
                      <SelectItem key={u} value={u}>
                        {u === "fixed" ? "Fixed" : COMMERCIAL_UNIT_LABEL[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canEdit ? (
                  <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove add-on ${i + 1}`} onClick={() => setAddons((xs) => xs.filter((x) => x.key !== a.key))}>
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
                {err && <p className="text-cell text-bad sm:col-span-5">{err}</p>}
              </li>
            );
          })}
        </ol>
        {canEdit && (
          <Button type="button" variant="outline" size="sm" onClick={() => setAddons((xs) => [...xs, { key: nextKey(), label: "", description: "", price: "", unit: "fixed" }])}>
            <Plus /> Add add-on
          </Button>
        )}
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Support and maintenance</legend>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {text("freeSupportDays", "Support included after go-live", { inputMode: "numeric", suffix: "days" })}
          {text("freeFixHours", "Free fixes under", { field: "freeFixHundredthHours", inputMode: "decimal", suffix: "hours" })}
        </div>
        {issueFor("supportRates") && <p className="text-cell text-bad">{issueFor("supportRates")}</p>}
        <ol className="space-y-2">
          {rates.map((r, i) => {
            const set = (patch: Partial<RateDraft>) => setRates((xs) => xs.map((x) => (x.key === r.key ? { ...x, ...patch } : x)));
            const err = issueFor(`supportRates.${i}`);
            return (
              <li key={r.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_8rem_9rem_2.25rem]">
                <Input aria-label={`Support rate ${i + 1} service`} placeholder="Service" className="h-9 coarse:h-11" value={r.service} onChange={(e) => set({ service: e.target.value })} disabled={!canEdit} maxLength={160} />
                <Input aria-label={`Support rate ${i + 1} response`} placeholder="Response time" className="h-9 coarse:h-11" value={r.response} onChange={(e) => set({ response: e.target.value })} disabled={!canEdit} maxLength={120} />
                <Input aria-label={`Support rate ${i + 1} rate`} placeholder="Quoted" inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" value={r.rate} onChange={(e) => set({ rate: e.target.value })} disabled={!canEdit} />
                <Select value={r.unit} onValueChange={(u) => set({ unit: u as SupportUnit })} disabled={!canEdit}>
                  <SelectTrigger aria-label={`Support rate ${i + 1} charged`} className="h-9 coarse:h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORT_UNITS.map((u) => (
                      <SelectItem key={u} value={u}>
                        {u === "fixed" ? "Fixed" : COMMERCIAL_UNIT_LABEL[u]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canEdit ? (
                  <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove support rate ${i + 1}`} onClick={() => setRates((xs) => xs.filter((x) => x.key !== r.key))}>
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
                {err && <p className="text-cell text-bad sm:col-span-5">{err}</p>}
              </li>
            );
          })}
        </ol>
        {canEdit && (
          <Button type="button" variant="outline" size="sm" onClick={() => setRates((xs) => [...xs, { key: nextKey(), service: "", response: "", rate: "", unit: "per_incident" }])}>
            <Plus /> Add rate
          </Button>
        )}
        <p className="text-cell text-ink-muted">Leave a rate empty to print &ldquo;Quoted per statement of work&rdquo;.</p>
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">What the price covers</legend>
        <div className="grid gap-4 md:grid-cols-2">
          <Field id={id("included")} label="Included in every option" hint="One item per line." error={issueFor("included")}>
            <Textarea id={id("included")} rows={4} value={v.included} onChange={(e) => setV({ ...v, included: e.target.value })} disabled={!canEdit} />
          </Field>
          <Field id={id("excluded")} label="Not included" hint="One item per line." error={issueFor("excluded")}>
            <Textarea id={id("excluded")} rows={4} value={v.excluded} onChange={(e) => setV({ ...v, excluded: e.target.value })} disabled={!canEdit} />
          </Field>
        </div>
      </fieldset>

      <fieldset className="min-w-0 space-y-3">
        <legend className="kw-sub">Costs the client pays directly</legend>
        {issueFor("clientCosts") && <p className="text-cell text-bad">{issueFor("clientCosts")}</p>}
        {costs.length === 0 && <p className="text-cell text-ink-muted">Third-party services the client is billed for (hosting, APIs, domains). Not our fees.</p>}
        <ol className="space-y-2">
          {costs.map((c, i) => {
            const set = (patch: Partial<CostDraft>) => setCosts((xs) => xs.map((x) => (x.key === c.key ? { ...x, ...patch } : x)));
            const err = issueFor(`clientCosts.${i}`);
            return (
              <li key={c.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1.3fr)_8rem_minmax(0,1fr)_9rem_2.25rem]">
                <Input aria-label={`Client cost ${i + 1} item`} placeholder="Service" className="h-9 coarse:h-11" value={c.item} onChange={(e) => set({ item: e.target.value })} disabled={!canEdit} maxLength={160} />
                <Input aria-label={`Client cost ${i + 1} typical cost`} placeholder="Typical cost" inputMode="decimal" className="tabular h-9 coarse:h-11 text-right" value={c.amount} onChange={(e) => set({ amount: e.target.value })} disabled={!canEdit} />
                <Input aria-label={`Client cost ${i + 1} note`} placeholder="Note, e.g. Free tier" className="h-9 coarse:h-11" value={c.costNote} onChange={(e) => set({ costNote: e.target.value })} disabled={!canEdit} maxLength={120} />
                <Select value={c.cadence} onValueChange={(x) => set({ cadence: x as ClientCostCadence })} disabled={!canEdit}>
                  <SelectTrigger aria-label={`Client cost ${i + 1} how often`} className="h-9 coarse:h-11 w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CLIENT_COST_CADENCES.map((x) => (
                      <SelectItem key={x} value={x}>
                        {CLIENT_COST_CADENCE_LABEL[x]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {canEdit ? (
                  <Button type="button" variant="quiet" size="icon-sm" aria-label={`Remove client cost ${i + 1}`} onClick={() => setCosts((xs) => xs.filter((x) => x.key !== c.key))}>
                    <Trash2 />
                  </Button>
                ) : (
                  <span />
                )}
                {err && <p className="text-cell text-bad sm:col-span-5">{err}</p>}
              </li>
            );
          })}
        </ol>
        {canEdit && (
          <Button type="button" variant="outline" size="sm" onClick={() => setCosts((xs) => [...xs, { key: nextKey(), item: "", amount: "", costNote: "", cadence: "monthly" }])}>
            <Plus /> Add cost
          </Button>
        )}
      </fieldset>

      <Field id={id("note")} label="Internal note (managers only, never printed)">
        <Textarea id={id("note")} rows={2} value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} disabled={!canEdit} maxLength={2000} />
      </Field>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <p className="text-cell text-ink-muted" aria-live="polite">
            {error?.code === "CONFLICT" ? (
              <span className="text-bad">{error.message}</span>
            ) : showIssues && parsed.issues.length ? (
              <span className="text-bad">{parsed.issues[0].message}</span>
            ) : (
              "Every save is kept in the pricing history."
            )}
          </p>
          <Button type="submit" variant="outline" disabled={pending}>
            Save commercial terms
          </Button>
        </div>
      )}
    </form>
  );
}

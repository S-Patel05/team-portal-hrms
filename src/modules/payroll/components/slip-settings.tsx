"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FileUpload } from "@/components/shell/file-upload";
import { StateGlyph } from "@/components/shell/glyphs";
import { StatusBadge } from "@/components/shell/status-badge";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { MoneyText } from "@/components/shell/money-text";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import type { MoneyDTO } from "@/platform/money";
import { cn } from "@/lib/utils";
import { createLineTypeAction, removeSlipAssetAction, updateLineTypeAction, updatePayrollSettingsAction, uploadSlipAssetAction, verifySlipAction } from "../actions";
import type { SlipShowFlags } from "../schema";
import { FormAlert, FormRow, SavingLine, SubmitButton, useActionSubmit, useSubmitChord } from "./form-kit";
import { isoDateLabel } from "./format";
import { useRegion } from "@/components/shell/region-context";
import { payoutCurrencyOf } from "@/platform/region";

export interface SettingsDTO {
  slipTitle: string;
  footerNote: string;
  signatoryName: string;
  signatoryTitle: string;
  hasSignature: boolean;
  hasStamp: boolean;
  show: SlipShowFlags;
  lopBasis: "working_days" | "calendar_30";
  rateDeviationBps: number;
  openingFloat: string;
}

const SHOW_LABELS: [keyof SlipShowFlags, string, string][] = [
  ["zeroLines", "Every catalogue line", "Off: only non-zero earnings and deductions print"],
  ["attendance", "Attendance and leave summary", "Working days, unpaid days, days paid, leave balance"],
  ["ytd", "Year-to-date summary", "From published slips in the calendar year"],
  ["pkrReference", "Payout reference line", "Amount paid out, effective rate, date and reference of the transfer"],
  ["bankDetails", "Bank name and masked account", "Only the last four digits ever print"],
  ["signature", "Signature block", "Employee line, signatory, signature and e-stamp"],
];

const NODE_ON_PHONE = "max-md:bg-primary max-md:text-primary-foreground max-md:before:bg-primary-foreground/90";

/** The slip layout form: one column ≤ 560px, sections as a ruled switch list, Save as the node in the sticky bar. */
export function SlipLayoutForm({ initial, canEdit }: { initial: SettingsDTO; canEdit: boolean }) {
  const [s, setS] = useState(initial);
  // The opening float is held in the payout currency (company settings).
  const openingCurrency = payoutCurrencyOf(useRegion());
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const { run, pending, errors, formError } = useActionSubmit();
  const formRef = useRef<HTMLFormElement>(null);
  useSubmitChord(formRef);
  const set = <K extends keyof SettingsDTO>(k: K, v: SettingsDTO[K]) => setS((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);
  return (
    <form
      ref={formRef}
      className="max-w-[560px]"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => updatePayrollSettingsAction({ ...s }), {
          success: "Slip layout saved · new slips use it; published slips never change",
          onSuccess: () => setSavedAt(new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: false })),
        });
      }}
    >
      <fieldset disabled={!canEdit} className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Slip title" htmlFor="slipTitle" error={errors.slipTitle}>
            <Input id="slipTitle" value={s.slipTitle} onChange={(e) => set("slipTitle", e.target.value)} />
          </FormRow>
          <FormRow label="How unpaid leave is worked out" htmlFor="lopBasis" hint="Printed on the slip whenever unpaid leave applies">
            <Select value={s.lopBasis} onValueChange={(v) => set("lopBasis", v as SettingsDTO["lopBasis"])} disabled={!canEdit}>
              <SelectTrigger id="lopBasis" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="working_days">Monthly pay ÷ working days</SelectItem>
                <SelectItem value="calendar_30">Monthly pay ÷ 30 days</SelectItem>
              </SelectContent>
            </Select>
          </FormRow>
          <FormRow label="Signed by" htmlFor="signatoryName" error={errors.signatoryName}>
            <Input id="signatoryName" value={s.signatoryName} onChange={(e) => set("signatoryName", e.target.value)} />
          </FormRow>
          <FormRow label="Their job title" htmlFor="signatoryTitle" error={errors.signatoryTitle}>
            <Input id="signatoryTitle" value={s.signatoryTitle} onChange={(e) => set("signatoryTitle", e.target.value)} />
          </FormRow>
        </div>
        <FormRow label="Note at the bottom of the slip" htmlFor="footerNote" error={errors.footerNote}>
          <Textarea id="footerNote" rows={3} value={s.footerNote} onChange={(e) => set("footerNote", e.target.value)} />
        </FormRow>
        <fieldset>
          <legend className="kw-sub kw-sub--dense mb-1 text-ink">Sections on the slip</legend>
          <div className="ledger">
            {SHOW_LABELS.map(([key, label, hint]) => (
              <label key={key} className="ledger-row ledger-row--two cursor-pointer">
                <span className="min-w-0">
                  <span className="block truncate text-body text-ink">{label}</span>
                  <span className="mt-0.5 block truncate text-cell text-ink-muted">{hint}</span>
                </span>
                <Switch checked={s.show[key]} onCheckedChange={(v) => set("show", { ...s.show, [key]: v })} aria-label={label} />
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormRow label="Warn when a transfer’s rate is off by (hundredths of a percent)" htmlFor="bps" hint="100 means 1%. Transfers further from the month’s rate are flagged." error={errors.rateDeviationBps}>
            <Input id="bps" inputMode="numeric" className="tabular" value={String(s.rateDeviationBps)} onChange={(e) => set("rateDeviationBps", Number(e.target.value.replace(/\D/g, "")) || 0)} />
          </FormRow>
          <FormRow label={`Balance in the paying account at the start (${openingCurrency})`} htmlFor="float" hint="What the paying account held before the first balance check." error={errors.openingFloat}>
            <Input id="float" inputMode="decimal" className="tabular" value={s.openingFloat} onChange={(e) => set("openingFloat", e.target.value)} />
          </FormRow>
        </div>
      </fieldset>
      <FormAlert message={Object.keys(errors).length ? null : formError} />
      {canEdit && (
        <StickyActionBar className="-mx-5 -mb-[1.125rem] rounded-b-md bg-slab/92 px-5 md:-mx-5 md:px-5" state={dirty ? "Unsaved changes · published slips never change" : savedAt ? `Saved ${savedAt} · new slips use this layout` : "Published slips are frozen; only new slips take this layout"}>
          <SubmitButton pending={pending} variant="node" chord="⌘↵" className={NODE_ON_PHONE} disabled={!dirty}>
            Save slip layout
          </SubmitButton>
        </StickyActionBar>
      )}
    </form>
  );
}

/** Signature and e-stamp as two ledger rows with an On file / None word, the upload underneath. */
export function SlipAssets({ hasSignature, hasStamp, canEdit }: { hasSignature: boolean; hasStamp: boolean; canEdit: boolean }) {
  return (
    <div className="ledger">
      {(
        [
          ["signature", "Signature image", hasSignature, "Transparent PNG works best, up to 1 MB"],
          ["stamp", "Company e-stamp", hasStamp, "Round seal as PNG, up to 1 MB"],
        ] as const
      ).map(([kind, label, has, hint]) => (
        <div key={kind} className="py-3">
          <div className="flex items-center justify-between gap-4">
            <p className="text-body text-ink">{label}</p>
            {has ? <StatusBadge tone="success">On file</StatusBadge> : <StatusBadge tone="muted">Not added</StatusBadge>}
          </div>
          {canEdit && (
            <div className="mt-3 space-y-2">
              <FileUpload action={uploadSlipAssetAction} extraFields={{ kind }} accept="image/png,image/jpeg,image/webp" maxBytes={1024 * 1024} label={has ? `Replace ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`} hint={hint} onUploaded={() => toast.success(`${label} saved`)} />
              {has && (
                <Button
                  type="button"
                  size="sm"
                  variant="quiet"
                  onClick={async () => {
                    const r = await removeSlipAssetAction({ kind });
                    if (r.ok) toast.success(`${label} removed from future slips`);
                    else toast.error(r.error.message);
                  }}
                >
                  Stop printing it
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export interface LineTypeRowDTO {
  id: string;
  code: string;
  label: string;
  kind: "earning" | "deduction";
  sortOrder: number;
  taxable: boolean;
  recurring: boolean;
  lopBase: boolean;
  system: boolean;
  archived: boolean;
}

function LineRow({ l, canEdit }: { l: LineTypeRowDTO; canEdit: boolean }) {
  const [label, setLabel] = useState(l.label);
  const [order, setOrder] = useState(String(l.sortOrder));
  const [lopBase, setLopBase] = useState(l.lopBase);
  const [archived, setArchived] = useState(l.archived);
  const dirty = label !== l.label || order !== String(l.sortOrder) || lopBase !== l.lopBase || archived !== l.archived;
  const { run, pending } = useActionSubmit();
  return (
    <TableRow className={cn("relative fine:hover:bg-transparent", archived && "text-ink-muted")}>
      <TableCell className="h-10 pl-5">
        <Input aria-label={`Label for ${l.code}`} value={label} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} className="h-8 max-w-72" />
      </TableCell>
      <TableCell className="h-10">
        <Input aria-label={`Order for ${l.label}`} value={order} disabled={!canEdit} inputMode="numeric" onChange={(e) => setOrder(e.target.value.replace(/\D/g, ""))} className="tabular h-8 w-16" />
      </TableCell>
      <TableCell className="h-10 text-cell text-ink-muted">
        {l.recurring ? "Compensation" : "Per run"}
        {l.system ? " · required" : ""}
      </TableCell>
      <TableCell className="h-10">{l.kind === "earning" ? <Switch checked={lopBase} disabled={!canEdit} onCheckedChange={setLopBase} aria-label={`${l.label} counts toward the unpaid-leave base`} /> : <span className="text-cell text-ink-muted">—</span>}</TableCell>
      <TableCell className="h-10">
        <Switch checked={!archived} disabled={!canEdit || l.system} onCheckedChange={(v) => setArchived(!v)} aria-label={`${l.label} active`} />
      </TableCell>
      <TableCell className="h-10 pr-5 text-right">
        {canEdit && dirty && (
          <SubmitButton type="button" size="sm" variant="outline" pending={pending} onClick={() => void run(() => updateLineTypeAction({ id: l.id, label, sortOrder: Number(order) || 0, taxable: l.taxable, lopBase, archived }), { success: `${label} saved` })}>
            Save
          </SubmitButton>
        )}
        <SavingLine active={pending} />
      </TableCell>
    </TableRow>
  );
}

/** The catalogue as two operate tables (32–40px rows) with inline inputs; a one-line add form underneath. */
export function LineCatalogue({ lines, canEdit }: { lines: LineTypeRowDTO[]; canEdit: boolean }) {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<"earning" | "deduction">("earning");
  const [recurring, setRecurring] = useState(false);
  const { run, pending, errors } = useActionSubmit();
  return (
    <div className="space-y-6">
      {(["earning", "deduction"] as const).map((k) => (
        <div key={k} className="-mx-5 overflow-x-auto">
          <h3 className="kw-sub kw-sub--dense px-5 pb-1 text-ink">{k === "earning" ? "Earnings" : "Deductions"}</h3>
          <Table>
            <caption className="sr-only">{k === "earning" ? "Earning lines" : "Deduction lines"}</caption>
            <TableHeader>
              <TableRow className="fine:hover:bg-transparent">
                <TableHead className="pl-5">Label on the slip</TableHead>
                <TableHead>Order</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Counts for unpaid leave</TableHead>
                <TableHead>Active</TableHead>
                <TableHead className="pr-5">
                  <span className="sr-only">Save</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines
                .filter((l) => l.kind === k)
                .map((l) => (
                  <LineRow key={l.id} l={l} canEdit={canEdit} />
                ))}
            </TableBody>
          </Table>
        </div>
      ))}
      {canEdit && (
        <form
          className="flex flex-wrap items-end gap-3 border-t border-line pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => createLineTypeAction({ label, kind, recurring, taxable: false }), { success: `${label} added to the catalogue`, onSuccess: () => setLabel("") });
          }}
        >
          <FormRow label="New line" htmlFor="new-line" error={errors.label} className="min-w-56 flex-1">
            <Input id="new-line" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Shift allowance" />
          </FormRow>
          <FormRow label="Kind" htmlFor="new-line-kind">
            <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
              <SelectTrigger id="new-line-kind" className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="earning">Earning</SelectItem>
                <SelectItem value="deduction">Deduction</SelectItem>
              </SelectContent>
            </Select>
          </FormRow>
          <label className="flex h-9 items-center gap-2 text-body text-ink coarse:h-11">
            <Switch checked={recurring} onCheckedChange={setRecurring} /> Part of compensation
          </label>
          <SubmitButton pending={pending} variant="outline">
            Add line
          </SubmitButton>
        </form>
      )}
    </div>
  );
}

export function VerifySlip() {
  const [no, setNo] = useState("");
  const [code, setCode] = useState("");
  const [result, setResult] = useState<
    | { valid: true; payslipNo: string; employee: string; period: string; net: MoneyDTO; issuedAt: Date; supersededBy: string | null }
    | { valid: false; reason: string }
    | null
  >(null);
  const { run, pending } = useActionSubmit();
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => verifySlipAction({ payslipNo: no, code }), { onSuccess: (r) => setResult(r), refresh: false });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <FormRow label="Salary slip number" htmlFor="v-no">
          <Input id="v-no" value={no} onChange={(e) => setNo(e.target.value)} placeholder="EMP-002-202610" required className="tabular" />
        </FormRow>
        <FormRow label="Check code" htmlFor="v-code">
          <Input id="v-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="288F-E079-1F" required className="tabular" />
        </FormRow>
        <SubmitButton pending={pending} variant="outline">
          Verify
        </SubmitButton>
      </div>
      {result && (
        <p role="status" className="flex min-h-10 items-start gap-2 border-t border-line pt-3 text-body">
          <StateGlyph shape={result.valid ? "tick" : "slash"} color={result.valid ? "ok" : "bad"} size={10} className="mt-1.5" />
          {result.valid ? (
            <span className="text-ink">
              <span className="text-ok">Genuine.</span> {result.payslipNo} for {result.employee}, {result.period}, take-home <MoneyText value={result.net} />, issued {isoDateLabel(new Date(result.issuedAt).toISOString())}.
              {result.supersededBy && ` Superseded by ${result.supersededBy}.`}
            </span>
          ) : (
            <span className="text-bad">{result.reason}</span>
          )}
        </p>
      )}
    </form>
  );
}

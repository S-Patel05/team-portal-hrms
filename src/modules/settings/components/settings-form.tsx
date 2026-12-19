"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ImageIcon } from "lucide-react";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { TwoClocks } from "@/components/shell/live-clock";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { FileUpload } from "@/components/shell/file-upload";
import { FormField, NativeSelect, useAction } from "@/modules/org/components/form-bits";
import { FIELD_LABELS, SELF_EDITABLE_FIELD_KEYS, WEEKDAYS, type SelfEditableField } from "@/modules/org/fields";
import { CURRENCY_CODES } from "@/platform/money";
import { currencyLabel, defaultZoneOf, officeZones, type OrgTimeZone } from "@/platform/region";
import { TimeZonesEditor } from "./time-zones-editor";
import { removeLogoAction, updateCompanySettingsAction, uploadLogoAction } from "../actions";

export interface SettingsValues {
  name: string;
  legalName: string;
  tagline: string;
  contact: { email: string; phone: string; address: string; website: string };
  workWeek: number[];
  /** The company's zones in order; exactly one is the default. */
  timeZones: OrgTimeZone[];
  baseCurrency: string;
  /** "" = salaries are paid in the base currency. */
  payoutCurrency: string;
  workspaceDomain: string;
  fiscalYearStartMonth: number;
  selfEditableFields: SelfEditableField[];
  defaultWorkStart: string;
  defaultWorkEnd: string;
  defaultQuietStart: string;
  defaultQuietEnd: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A settings group on a rule (DIRECTION.md §11.13): Sub head, one line in Cell Muted, fields below. */
function Group({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="slab min-w-0 p-5 md:p-6">
      <legend className="float-left w-full text-[1rem] leading-snug font-semibold text-ink">{title}</legend>
      {description && <p className="mt-1 max-w-[60ch] text-ui text-ink-muted">{description}</p>}
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/** Weekday toggle: the outline tag, checked = Slab 2 fill + Ink text. */
function DayChip({ on, label, long, onChange }: { on: boolean; label: string; long: string; onChange: (on: boolean) => void }) {
  return (
    <label className={cn("flex h-9 cursor-pointer items-center gap-2 rounded-sm border px-2.5 text-ui font-medium coarse:h-11", on ? "border-signal/50 bg-signal-soft text-ink" : "border-line-strong bg-slab text-ink-muted")}>
      <Checkbox checked={on} onCheckedChange={(c) => onChange(c === true)} aria-label={long} />
      {label}
    </label>
  );
}

export function LogoSettings({ logoUrl }: { logoUrl: string | null }) {
  const router = useRouter();
  const { run, pending } = useAction();
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-sm border border-line-strong bg-slab-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {logoUrl ? <img src={logoUrl} alt="Current company logo" className="max-h-full max-w-full object-contain p-2" /> : <ImageIcon className="size-6 text-ink-muted" aria-hidden />}
      </div>
      <div className="flex-1 space-y-2">
        <FileUpload
          action={uploadLogoAction}
          accept="image/png,image/jpeg,image/webp"
          maxBytes={2 * 1024 * 1024}
          label={logoUrl ? "Replace the logo" : "Upload the logo"}
          hint="PNG, JPG or WebP · up to 2 MB · square or wide works best"
          onUploaded={() => {
            toast.success("Logo updated");
            router.refresh();
          }}
        />
        {logoUrl && (
          <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => removeLogoAction({}), { success: "Logo removed" })}>
            Remove logo
          </Button>
        )}
        <p className="text-cell text-ink-muted">Used in the portal and emails. Branded exports use the versioned Brand &amp; legal kit.</p>
      </div>
    </div>
  );
}

export function SettingsForm({ initial }: { initial: SettingsValues }) {
  const { run, pending, errorFor, formError, fieldErrors } = useAction();
  const [v, setV] = useState<SettingsValues>(initial);
  const set = <K extends keyof SettingsValues>(k: K, value: SettingsValues[K]) => setV((p) => ({ ...p, [k]: value }));
  const setContact = (k: keyof SettingsValues["contact"], value: string) => setV((p) => ({ ...p, contact: { ...p.contact, [k]: value } }));
  const toggleDay = (d: number, on: boolean) => set("workWeek", on ? [...v.workWeek, d].sort() : v.workWeek.filter((x) => x !== d));
  const toggleField = (f: SelfEditableField, on: boolean) => set("selfEditableFields", on ? [...v.selfEditableFields, f] : v.selfEditableFields.filter((x) => x !== f));
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const errors = Object.keys(fieldErrors).length;

  return (
    <form
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => updateCompanySettingsAction(v), { success: "Settings saved" });
      }}
    >
      <Group title="Company" description="Shown on salary slips, emails and the sign-in page.">
        <FormField label="Trading name" htmlFor="s-name" error={errorFor("name")} required>
          <Input id="s-name" value={v.name} onChange={(e) => set("name", e.target.value)} />
        </FormField>
        <FormField label="Legal name" htmlFor="s-legal" error={errorFor("legalName")} required>
          <Input id="s-legal" value={v.legalName} onChange={(e) => set("legalName", e.target.value)} />
        </FormField>
        <FormField label="Tagline" htmlFor="s-tag" error={errorFor("tagline")} className="sm:col-span-2">
          <Input id="s-tag" value={v.tagline} onChange={(e) => set("tagline", e.target.value)} />
        </FormField>
        <FormField label="Email" htmlFor="s-email" error={errorFor("contact.email")}>
          <Input id="s-email" type="email" value={v.contact.email} onChange={(e) => setContact("email", e.target.value)} />
        </FormField>
        <FormField label="Phone" htmlFor="s-phone" error={errorFor("contact.phone")}>
          <Input id="s-phone" type="tel" value={v.contact.phone} onChange={(e) => setContact("phone", e.target.value)} />
        </FormField>
        <FormField label="Website" htmlFor="s-web" error={errorFor("contact.website")}>
          <Input id="s-web" value={v.contact.website} onChange={(e) => setContact("website", e.target.value)} />
        </FormField>
        <FormField label="Address" htmlFor="s-addr" error={errorFor("contact.address")}>
          <Input id="s-addr" value={v.contact.address} onChange={(e) => setContact("address", e.target.value)} />
        </FormField>
      </Group>

      <Group title="Work week and time zones" description="Defaults for new people, leave day counts and the dashboard clocks.">
        <div className="sm:col-span-2">
          <p className="mb-2 text-ui text-ink">Working days</p>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((d) => (
              <DayChip key={d.iso} on={v.workWeek.includes(d.iso)} label={d.short} long={d.long} onChange={(c) => toggleDay(d.iso, c === true)} />
            ))}
          </div>
          {errorFor("workWeek") && (
            <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-cell text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {errorFor("workWeek")}
            </p>
          )}
        </div>
        <TimeZonesEditor value={v.timeZones} onChange={(next) => set("timeZones", next)} error={errorFor("timeZones")} />
        {v.timeZones.length > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-cell text-ink-muted sm:col-span-2">
            Right now: <TwoClocks zones={officeZones({ timeZones: v.timeZones, defaultTimezone: defaultZoneOf(v.timeZones) })} max={v.timeZones.length} className="flex-wrap text-cell" />
          </p>
        )}
        <FormField label="Default start" htmlFor="s-ws" error={errorFor("defaultWorkStart")}>
          <Input id="s-ws" type="time" value={v.defaultWorkStart} onChange={(e) => set("defaultWorkStart", e.target.value)} />
        </FormField>
        <FormField label="Default end" htmlFor="s-we" error={errorFor("defaultWorkEnd")}>
          <Input id="s-we" type="time" value={v.defaultWorkEnd} onChange={(e) => set("defaultWorkEnd", e.target.value)} />
        </FormField>
        <FormField label="Default quiet hours from" htmlFor="s-qs" error={errorFor("defaultQuietStart")} description="Each person can change their own.">
          <Input id="s-qs" type="time" value={v.defaultQuietStart} onChange={(e) => set("defaultQuietStart", e.target.value)} />
        </FormField>
        <FormField label="Until" htmlFor="s-qe" error={errorFor("defaultQuietEnd")}>
          <Input id="s-qe" type="time" value={v.defaultQuietEnd} onChange={(e) => set("defaultQuietEnd", e.target.value)} />
        </FormField>
        <FormField label="Financial year starts" htmlFor="s-fy" error={errorFor("fiscalYearStartMonth")}>
          <NativeSelect id="s-fy" value={v.fiscalYearStartMonth} onChange={(e) => set("fiscalYearStartMonth", Number(e.target.value))}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </Group>

      <Group title="Currencies" description="Salaries, prices and the books are kept in the base currency. Set a payout currency only when salaries are sent across borders and paid out in another currency.">
        <FormField label="Base currency" htmlFor="s-cur" error={errorFor("baseCurrency")} description="The contract currency. Amounts already recorded keep their own currency.">
          <NativeSelect id="s-cur" value={v.baseCurrency} onChange={(e) => set("baseCurrency", e.target.value)}>
            {CURRENCY_CODES.map((c) => (
              <option key={c} value={c}>
                {currencyLabel(c)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Payroll payout currency" htmlFor="s-pay" error={errorFor("payoutCurrency")} description="Optional. Used by new payroll runs; each run keeps the currencies it started with.">
          <NativeSelect id="s-pay" value={v.payoutCurrency} onChange={(e) => set("payoutCurrency", e.target.value)}>
            <option value="">Same as the base currency</option>
            {CURRENCY_CODES.filter((c) => c !== v.baseCurrency).map((c) => (
              <option key={c} value={c}>
                {currencyLabel(c)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </Group>

      <Group title="Sign-in" description="Only Google accounts on this Workspace domain sign in directly; personal accounts need an allowlist entry.">
        <FormField label="Workspace domain" htmlFor="s-domain" error={errorFor("workspaceDomain")} description="Changing this affects who can sign in. Coordinate with your Google Workspace admin.">
          <Input id="s-domain" value={v.workspaceDomain} onChange={(e) => set("workspaceDomain", e.target.value)} />
        </FormField>
      </Group>

      <Group title="Self-service profile" description="Fields employees may change on their own profile. Everything else goes to the People team as a change request.">
        <div className="grid grid-cols-1 gap-1 sm:col-span-2 sm:grid-cols-2">
          {SELF_EDITABLE_FIELD_KEYS.map((f) => (
            <label key={f} className="flex min-h-9 items-center gap-2.5 text-body text-ink">
              <Checkbox checked={v.selfEditableFields.includes(f)} onCheckedChange={(c) => toggleField(f, c === true)} />
              {FIELD_LABELS[f] ?? f}
            </label>
          ))}
        </div>
      </Group>

      <StickyActionBar
        state={
          errors ? (
            <span className="flex items-center gap-1.5 text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {errors} {errors === 1 ? "setting needs" : "settings need"} attention
            </span>
          ) : formError ? (
            <span className="flex items-center gap-1.5 text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {formError}
            </span>
          ) : dirty ? (
            "Unsaved changes · every change is audited"
          ) : (
            "Saved · every change is audited"
          )
        }
      >
        <Button type="button" variant="outline" disabled={pending || !dirty} onClick={() => setV(initial)}>
          Discard
        </Button>
        {/* Ink below md: the phone bar already carries the one orange node (DIRECTION.md §3.3, §10). */}
        <Button type="submit" variant="node" disabled={pending || !dirty} className="max-md:bg-primary max-md:text-primary-foreground max-md:shadow-node max-md:before:bg-primary-foreground/90">
          {pending && <Spinner data-icon="inline-start" />}
          Save settings
        </Button>
      </StickyActionBar>
    </form>
  );
}

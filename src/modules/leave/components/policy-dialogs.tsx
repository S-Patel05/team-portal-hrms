"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { createLeaveTypeAction, updateLeaveTypeAction, updatePolicyAction } from "../actions";
import type { AccrualMethod } from "../schema";
import { needsLaunchReview } from "../review";
import { TYPE_COLORS } from "./leave-ui";

export interface PolicyFormValues {
  accrualMethod: AccrualMethod;
  annualDays: string;
  unlimited: boolean;
  carryOverCapDays: string;
  carryOverExpiryMonths: string;
  halfDayAllowed: boolean;
  minNoticeDays: string;
  maxBackdateDays: string;
  maxConsecutiveDays: string;
  requiresAttachment: boolean;
  attachmentAfterDays: string;
  prorateJoiners: boolean;
  note: string;
}

export interface PolicySnapshot {
  accrualMethod: AccrualMethod;
  annualUnits: number;
  unlimited: boolean;
  carryOverCapUnits: number;
  carryOverExpiryMonths: number | null;
  halfDayAllowed: boolean;
  minNoticeDays: number;
  maxBackdateDays: number;
  maxConsecutiveUnits: number | null;
  requiresAttachment: boolean;
  attachmentAfterUnits: number | null;
  prorateJoiners: boolean;
  note: string | null;
  effectiveFrom: string;
}

const d = (units: number | null) => (units === null ? "" : String(units / 2));

export function policyToForm(p: PolicySnapshot | null): PolicyFormValues {
  return {
    accrualMethod: p?.accrualMethod ?? "yearly",
    annualDays: d(p?.annualUnits ?? 0),
    unlimited: p?.unlimited ?? false,
    carryOverCapDays: d(p?.carryOverCapUnits ?? 0),
    carryOverExpiryMonths: p?.carryOverExpiryMonths ? String(p.carryOverExpiryMonths) : "",
    halfDayAllowed: p?.halfDayAllowed ?? true,
    minNoticeDays: String(p?.minNoticeDays ?? 0),
    maxBackdateDays: String(p?.maxBackdateDays ?? 0),
    maxConsecutiveDays: d(p?.maxConsecutiveUnits ?? null),
    requiresAttachment: p?.requiresAttachment ?? false,
    attachmentAfterDays: d(p?.attachmentAfterUnits ?? null),
    prorateJoiners: p?.prorateJoiners ?? true,
    // Saving a reviewed version drops the production setup's "Review before launch" marker.
    note: p?.note && !needsLaunchReview(p.note) ? p.note : "",
  };
}

function formToPayload(v: PolicyFormValues) {
  const num = (s: string) => Number(s || 0);
  const opt = (s: string) => (s.trim() === "" ? null : Number(s));
  return {
    accrualMethod: v.accrualMethod,
    annualDays: num(v.annualDays),
    unlimited: v.unlimited,
    carryOverCapDays: num(v.carryOverCapDays),
    carryOverExpiryMonths: opt(v.carryOverExpiryMonths),
    halfDayAllowed: v.halfDayAllowed,
    minNoticeDays: num(v.minNoticeDays),
    maxBackdateDays: num(v.maxBackdateDays),
    maxConsecutiveDays: opt(v.maxConsecutiveDays),
    requiresAttachment: v.requiresAttachment,
    attachmentAfterDays: opt(v.attachmentAfterDays),
    prorateJoiners: v.prorateJoiners,
    note: v.note.trim() || null,
  };
}

function NumberField({ id, label, hint, value, onChange, step = "0.5", suffix, error, disabled }: { id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; step?: string; suffix?: string; error?: string; disabled?: boolean }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" inputMode="decimal" min={0} step={step} value={value} onChange={(e) => onChange(e.target.value)} className="w-28" aria-invalid={!!error || undefined} aria-describedby={hint ? `${id}-hint` : undefined} disabled={disabled} />
        {suffix && <span className="text-sm text-muted-foreground">{suffix}</span>}
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-cell text-ink-muted">
          {hint}
        </p>
      )}
      {error && <p className="text-cell text-bad">{error}</p>}
    </div>
  );
}

function SwitchRow({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-cell text-ink-muted">{hint}</p>}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Policy fields (shared by "Change policy" and "New leave type"). Values are in days. */
export function PolicyFields({ values, onChange, errors }: { values: PolicyFormValues; onChange: (v: PolicyFormValues) => void; errors: Record<string, string[]> }) {
  const id = useId();
  const set = <K extends keyof PolicyFormValues>(k: K, val: PolicyFormValues[K]) => onChange({ ...values, [k]: val });
  const err = (k: string) => errors[`policy.${k}`]?.[0] ?? errors[k]?.[0];
  return (
    <div className="space-y-5">
      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold">Entitlement</legend>
        <SwitchRow id={`${id}-unl`} label="No balance limit" hint="For unpaid leave. Requests are still approved and recorded." checked={values.unlimited} onChange={(v) => set("unlimited", v)} />
        {!values.unlimited && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-acc`}>Accrual</Label>
              <Select value={values.accrualMethod} onValueChange={(v) => set("accrualMethod", v as AccrualMethod)}>
                <SelectTrigger id={`${id}-acc`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="monthly">Monthly, on the 1st</SelectItem>
                  <SelectItem value="yearly">Yearly, on 1 January</SelectItem>
                  <SelectItem value="none">None (admin grants only)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <NumberField id={`${id}-days`} label="Days per year" value={values.annualDays} onChange={(v) => set("annualDays", v)} suffix="days" error={err("annualDays") ?? err("annualUnits")} disabled={values.accrualMethod === "none"} />
          </div>
        )}
        {!values.unlimited && values.accrualMethod !== "none" && (
          <SwitchRow id={`${id}-pro`} label="Pro-rate for people who join mid-year" hint="Joined on or before the 15th: that month counts. Later: from next month." checked={values.prorateJoiners} onChange={(v) => set("prorateJoiners", v)} />
        )}
      </fieldset>

      {!values.unlimited && (
        <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <legend className="mb-1 text-sm font-semibold">Year end</legend>
          <NumberField id={`${id}-cap`} label="Carry over at most" hint="0 means unused days lapse on 31 December." value={values.carryOverCapDays} onChange={(v) => set("carryOverCapDays", v)} suffix="days" error={err("carryOverCapDays")} />
          <NumberField
            id={`${id}-exp`}
            label="Carried days expire after"
            hint="Leave empty to keep them all year. Carried days are used first."
            value={values.carryOverExpiryMonths}
            onChange={(v) => set("carryOverExpiryMonths", v)}
            step="1"
            suffix="months"
            error={err("carryOverExpiryMonths")}
            disabled={Number(values.carryOverCapDays || 0) === 0}
          />
        </fieldset>
      )}

      <fieldset className="space-y-4">
        <legend className="mb-1 text-sm font-semibold">Requests</legend>
        <SwitchRow id={`${id}-half`} label="Half days allowed" checked={values.halfDayAllowed} onChange={(v) => set("halfDayAllowed", v)} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <NumberField id={`${id}-notice`} label="Notice" value={values.minNoticeDays} onChange={(v) => set("minNoticeDays", v)} step="1" suffix="days" error={err("minNoticeDays")} />
          <NumberField id={`${id}-back`} label="Can record after the fact" value={values.maxBackdateDays} onChange={(v) => set("maxBackdateDays", v)} step="1" suffix="days" error={err("maxBackdateDays")} />
          <NumberField id={`${id}-max`} label="Longest request" hint="Empty = no limit" value={values.maxConsecutiveDays} onChange={(v) => set("maxConsecutiveDays", v)} suffix="days" error={err("maxConsecutiveDays") ?? err("maxConsecutiveUnits")} />
        </div>
        <SwitchRow id={`${id}-att`} label="Supporting document required" hint="For example a medical certificate." checked={values.requiresAttachment} onChange={(v) => set("requiresAttachment", v)} />
        {values.requiresAttachment && (
          <NumberField id={`${id}-attafter`} label="Only for requests longer than" hint="Empty = every request." value={values.attachmentAfterDays} onChange={(v) => set("attachmentAfterDays", v)} suffix="days" error={err("attachmentAfterDays")} />
        )}
      </fieldset>

      <div className="space-y-1.5">
        <Label htmlFor={`${id}-note`}>Note for employees</Label>
        <Textarea id={`${id}-note`} rows={2} value={values.note} onChange={(e) => set("note", e.target.value)} placeholder="Company policy, editable by Admin. Not legal advice." />
      </div>
    </div>
  );
}

/** Change a type's policy: creates a new version from the chosen date. */
export function EditPolicyDialog({ leaveTypeId, typeName, policy, today }: { leaveTypeId: string; typeName: string; policy: PolicySnapshot | null; today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState(() => policyToForm(policy));
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();

  const save = () =>
    start(async () => {
      setErrors({});
      setMessage(null);
      const res = await updatePolicyAction({ leaveTypeId, effectiveFrom, policy: formToPayload(values) });
      if (!res.ok) {
        setErrors(res.error.fieldErrors ?? {});
        setMessage(res.error.message);
        return;
      }
      toast.success(`${typeName} policy saved`, { description: `Version ${res.data.version}, effective ${effectiveFrom}. Accruals already posted are unchanged.` });
      setOpen(false);
      router.refresh();
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setValues(policyToForm(policy));
          setEffectiveFrom(today > (policy?.effectiveFrom ?? "") ? today : (policy?.effectiveFrom ?? today));
          setErrors({});
          setMessage(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Pencil data-icon="inline-start" />
          Change policy
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Change the {typeName.toLowerCase()} policy</DialogTitle>
          <DialogDescription>Saving creates a new policy version. Balances already accrued stay as they are; the new rules apply from the date you choose.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-from`}>Effective from</Label>
          <Input id={`${id}-from`} type="date" value={effectiveFrom} min={policy?.effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="w-44" aria-invalid={!!errors.effectiveFrom || undefined} />
          {errors.effectiveFrom && <p className="text-cell text-bad">{errors.effectiveFrom[0]}</p>}
        </div>
        <PolicyFields values={values} onChange={setValues} errors={errors} />
        {message && (
          <p role="alert" className="text-cell text-bad">
            {message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Save new version
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div role="radiogroup" aria-label="Stored colour key" className="flex flex-wrap gap-1.5">
      {TYPE_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          onClick={() => onChange(c)}
          className={cn("inline-flex h-[1.875rem] items-center rounded-sm border px-2.5 text-cell transition-colors duration-(--dur-ui) ease-out", value === c ? "border-line-strong bg-slab-2 text-ink" : "border-line text-ink-muted fine:hover:border-line-strong fine:hover:text-ink")}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

/** Edit a type's name, colour, paid flag and active state. */
export function EditTypeDialog({ type }: { type: { id: string; name: string; description: string | null; paid: boolean; color: string; active: boolean } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(type);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  const save = () =>
    start(async () => {
      setMessage(null);
      const res = await updateLeaveTypeAction({ id: type.id, name: v.name, description: v.description, paid: v.paid, color: v.color as (typeof TYPE_COLORS)[number], active: v.active });
      if (!res.ok) {
        setMessage(res.error.message);
        return;
      }
      toast.success("Leave type saved");
      setOpen(false);
      router.refresh();
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setV(type);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          Edit type
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit {type.name.toLowerCase()}</DialogTitle>
          <DialogDescription>Inactive types disappear from the request form; existing requests and balances are kept.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input id={`${id}-name`} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-desc`}>Description</Label>
            <Textarea id={`${id}-desc`} rows={2} value={v.description ?? ""} onChange={(e) => setV({ ...v, description: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium">Calendar colour</span>
            <ColorPicker value={v.color} onChange={(c) => setV({ ...v, color: c })} />
          </div>
          <SwitchRow id={`${id}-paid`} label="Paid leave" hint="Unpaid days are proposed to payroll as loss of pay." checked={v.paid} onChange={(c) => setV({ ...v, paid: c })} />
          <SwitchRow id={`${id}-active`} label="Active" checked={v.active} onChange={(c) => setV({ ...v, active: c })} />
        </div>
        {message && (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending && <Spinner data-icon="inline-start" />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Create a leave type with its first policy version (LEAVE-01). */
export function NewTypeDialog({ today }: { today: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [paid, setPaid] = useState(true);
  const [color, setColor] = useState<string>("info");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [values, setValues] = useState(() => policyToForm(null));
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();

  const save = () =>
    start(async () => {
      setErrors({});
      setMessage(null);
      const res = await createLeaveTypeAction({ code, name, description: description || null, paid, color: color as (typeof TYPE_COLORS)[number], effectiveFrom, policy: formToPayload(values) });
      if (!res.ok) {
        setErrors(res.error.fieldErrors ?? {});
        setMessage(res.error.message);
        return;
      }
      toast.success(`${name} added`, { description: "Run accruals to credit balances now, or wait for tonight’s run." });
      setOpen(false);
      router.refresh();
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Plus data-icon="inline-start" />
          New leave type
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New leave type</DialogTitle>
          <DialogDescription>For example bereavement, parental, study or religious leave. Policies are company rules you control.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!code || code === slug(name)) setCode(slug(e.target.value));
              }}
              placeholder="Paternity leave"
              aria-invalid={!!errors.name || undefined}
            />
            {errors.name && <p className="text-cell text-bad">{errors.name[0]}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-code`}>Code</Label>
            <Input id={`${id}-code`} value={code} onChange={(e) => setCode(e.target.value)} placeholder="paternity" aria-invalid={!!errors.code || undefined} aria-describedby={`${id}-code-hint`} />
            <p id={`${id}-code-hint`} className="text-cell text-ink-muted">
              Used in reports and payroll. Can’t be changed later.
            </p>
            {errors.code && <p className="text-cell text-bad">{errors.code[0]}</p>}
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={`${id}-desc`}>Description</Label>
            <Textarea id={`${id}-desc`} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-medium">Calendar colour</span>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-from`}>Effective from</Label>
            <Input id={`${id}-from`} type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="w-44" />
          </div>
          <div className="sm:col-span-2">
            <SwitchRow id={`${id}-paid`} label="Paid leave" hint="Unpaid days are proposed to payroll as loss of pay." checked={paid} onChange={setPaid} />
          </div>
        </div>
        <PolicyFields values={values} onChange={setValues} errors={errors} />
        {message && (
          <p role="alert" className="text-cell text-bad">
            {message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !name.trim() || !code.trim()}>
            {pending && <Spinner data-icon="inline-start" />}
            Add leave type
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/leave$/i, "")
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

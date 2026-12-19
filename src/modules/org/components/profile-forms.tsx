"use client";

import { TimeZonePicker, useCompanyZoneOptions } from "@/components/shell/time-zone-picker";
import { useState } from "react";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { requestProfileChangeAction, updateOwnProfileAction } from "../actions";
import { FIELD_LABELS, REQUESTABLE_FIELD_KEYS, SELF_EDITABLE_FIELD_KEYS, type RequestableField, type SelfEditableField } from "../fields";
import { FormError, FormField, NativeSelect, useAction } from "./form-bits";

type Values = Record<SelfEditableField, string>;

const LONG: SelfEditableField[] = ["address", "bio"];
const TYPES: Partial<Record<SelfEditableField, string>> = { personalEmail: "email", phone: "tel", emergencyContactPhone: "tel", dateOfBirth: "date" };

/**
 * Self-service profile (ORG-06): only the fields the People team marked self-editable are
 * inputs; the rest are read-only with a route to request a change.
 */
export function SelfProfileForm({ editable, initial }: { editable: SelfEditableField[]; initial: Values }) {
  const { run, pending, errorFor, formError, fieldErrors } = useAction();
  const [v, setV] = useState<Values>(initial);
  const companyZones = useCompanyZoneOptions();
  const allowed = SELF_EDITABLE_FIELD_KEYS.filter((k) => editable.includes(k));
  if (allowed.length === 0) return <p className="text-body text-ink-muted">The People team manages every field on your profile. Use “Request a change” for corrections.</p>;
  const dirty = allowed.some((k) => v[k] !== initial[k]);
  return (
    <form
      noValidate
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const patch: Record<string, string> = {};
        for (const k of allowed) if (v[k] !== initial[k]) patch[k] = v[k];
        if (Object.keys(patch).length === 0) return;
        void run(() => updateOwnProfileAction(patch), { success: (r) => (r.changed.length ? "Profile saved" : "Nothing changed") });
      }}
    >
      {allowed.map((k) => (
        <FormField key={k} label={FIELD_LABELS[k] ?? k} htmlFor={`me-${k}`} error={errorFor(k)} className={LONG.includes(k) ? "sm:col-span-2" : undefined}>
          {k === "timezone" ? (
            <TimeZonePicker id={`me-${k}`} value={v[k] || null} suggested={companyZones} invalid={Boolean(errorFor(k))} onChange={(tz) => setV((p) => ({ ...p, [k]: tz }))} />
          ) : LONG.includes(k) ? (
            <Textarea id={`me-${k}`} value={v[k]} onChange={(e) => setV((p) => ({ ...p, [k]: e.target.value }))} rows={k === "bio" ? 3 : 2} />
          ) : (
            <Input id={`me-${k}`} type={TYPES[k] ?? "text"} value={v[k]} onChange={(e) => setV((p) => ({ ...p, [k]: e.target.value }))} aria-invalid={Boolean(errorFor(k))} />
          )}
        </FormField>
      ))}
      <div className="sm:col-span-2">
        <FormError message={Object.keys(fieldErrors).length ? null : formError} />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line pt-4 sm:col-span-2">
        <span className="text-cell text-ink-muted" aria-live="polite">
          {dirty ? "Unsaved changes" : "Saved · colleagues see these in the directory"}
        </span>
        <Button type="submit" variant="node" disabled={pending || !dirty}>
          {pending && <Spinner data-icon="inline-start" />}
          Save profile
        </Button>
      </div>
    </form>
  );
}

/** Ask the People team to change locked fields (approval type org.profile_change). */
export function ProfileChangeRequestForm({ locked, current, hasPending }: { locked: RequestableField[]; current: Record<string, string>; hasPending: boolean }) {
  const { run, pending, errorFor } = useAction();
  const [field, setField] = useState<RequestableField | "">("");
  const [value, setValue] = useState("");
  const companyZones = useCompanyZoneOptions();
  const [reason, setReason] = useState("");
  const options = REQUESTABLE_FIELD_KEYS.filter((k) => locked.includes(k));
  if (hasPending)
    return (
      <p className="flex items-center gap-2 text-body text-ink-muted">
        <span className="glyph" data-shape="half" style={{ "--glyph-color": "var(--warn)" } as React.CSSProperties} aria-hidden />
        Your change request is with the People team. You’ll get a notification when they decide.
      </p>
    );
  if (options.length === 0) return null;
  return (
    <form
      className="grid grid-cols-1 gap-3 border-t border-line pt-4 sm:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!field) return;
        const ok = await run(() => requestProfileChangeAction({ changes: { [field]: value }, reason }), { success: "Sent to the People team for approval" });
        if (ok) {
          setField("");
          setValue("");
          setReason("");
        }
      }}
    >
      <FormField label="Field" htmlFor="req-field">
        <NativeSelect
          id="req-field"
          value={field}
          onChange={(e) => {
            const f = e.target.value as RequestableField | "";
            setField(f);
            setValue(f ? (current[f] ?? "") : "");
          }}
        >
          <option value="">Choose a field</option>
          {options.map((k) => (
            <option key={k} value={k}>
              {FIELD_LABELS[k] ?? k}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField label="New value" htmlFor="req-value" error={errorFor(field)}>
        {field === "timezone" ? (
          <TimeZonePicker id="req-value" value={value || null} suggested={companyZones} onChange={setValue} />
        ) : (
          <Input id="req-value" type={field === "dateOfBirth" ? "date" : "text"} value={value} onChange={(e) => setValue(e.target.value)} disabled={!field} />
        )}
      </FormField>
      <FormField label="Why it should change" htmlFor="req-reason" error={errorFor("reason")} className="sm:col-span-2">
        <Textarea id="req-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} placeholder="Name changed after marriage; CNIC updated." />
      </FormField>
      <div className="flex items-center justify-between gap-3 sm:col-span-2">
        <span className="text-cell text-ink-muted">Goes to the People team’s approval inbox</span>
        <Button type="submit" variant="outline" disabled={pending || !field || reason.trim().length < 5}>
          Request change
        </Button>
      </div>
    </form>
  );
}

/** A read-only fact as a ledger row: key column in Muted with the lock, value in Ink. */
export function LockedField({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="grid min-h-9 grid-cols-[8rem_minmax(0,1fr)] items-baseline gap-x-4 border-b border-line py-1.5 text-body last:border-0">
      <dt className="flex items-center gap-1.5 text-cell text-ink-muted">
        <Lock className="size-3" aria-label="Managed by the People team" />
        {label}
      </dt>
      <dd className="min-w-0 break-words text-ink">{value || <span className="text-ink-muted">Not set</span>}</dd>
    </div>
  );
}

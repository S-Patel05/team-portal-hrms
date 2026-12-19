"use client";

import { TimeZonePicker, useCompanyZoneOptions } from "@/components/shell/time-zone-picker";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { StickyActionBar } from "@/components/shell/sticky-action-bar";
import { cn } from "@/lib/utils";
import { ROLE_LABELS, type Role } from "@/platform/authz/permissions";
import { createEmployeeAction, updateEmployeeAction, updateScheduleAction } from "../actions";
import { EMPLOYMENT_TYPES, EMPLOYMENT_TYPE_LABELS, WEEKDAYS, WORK_LOCATIONS, WORK_LOCATION_LABELS } from "../fields";
import { FormField, NativeSelect, useAction } from "./form-bits";

export interface EmployeeFormValues {
  /** Legal first name (as on CNIC/passport). */
  firstName: string;
  /** Legal last name (as on CNIC/passport). */
  lastName: string;
  /** Work name / pseudonym; blank = works under the legal name. */
  workName: string;
  workEmail: string;
  personalEmail: string;
  phone: string;
  designation: string;
  department: string;
  employmentType: (typeof EMPLOYMENT_TYPES)[number];
  workLocation: (typeof WORK_LOCATIONS)[number];
  city: string;
  country: string;
  dateOfJoining: string;
  dateOfBirth: string;
  timezone: string;
  reportingManagerId: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelation: string;
  bio: string;
  pronouns: string;
}

interface Option {
  id: string;
  name: string;
  designation?: string;
}

/** A form group on a rule (DIRECTION.md §11.13): Sub head, one line in Cell Muted, fields below. */
function Fieldset({ legend, description, children }: { legend: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-line pt-6 first:border-t-0 first:pt-0">
      <legend className="kw-sub kw-sub--dense float-left w-full text-ink">{legend}</legend>
      {description && <p className="mt-1 max-w-[52ch] text-cell text-ink-muted">{description}</p>}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/** Weekday toggle: the outline tag, checked = Slab 2 fill + Ink text. */
function DayChip({ on, label, long, onChange }: { on: boolean; label: string; long: string; onChange: (on: boolean) => void }) {
  return (
    <label className={cn("flex h-9 cursor-pointer items-center gap-2 rounded-xs border border-line-strong px-2.5 text-ui coarse:h-11", on ? "bg-slab-2 text-ink" : "text-ink-muted")}>
      <Checkbox checked={on} onCheckedChange={(c) => onChange(c === true)} aria-label={long} />
      {label}
    </label>
  );
}

/**
 * Employee record form (ORG-01). Create mode adds role, primary team, working hours and
 * onboarding; edit mode updates the record only (schedule has its own form).
 */
export function EmployeeForm({
  mode,
  employeeId,
  initial,
  managers,
  teams,
  templates,
  assignableRoles,
  domain,
  defaultSchedule,
  legalNameNeedsReview,
  workEmailLocked = false,
}: {
  mode: "create" | "edit";
  employeeId?: string;
  initial: EmployeeFormValues;
  managers: Option[];
  teams?: Option[];
  templates?: Option[];
  assignableRoles?: Role[];
  domain: string;
  defaultSchedule?: { startTime: string; endTime: string; workDays: number[] };
  /** Edit mode: the legal name is a placeholder awaiting verification against the ID. */
  legalNameNeedsReview?: boolean;
  /** Edit mode: the viewer may not change this person's sign-in account (Super Admins only). */
  workEmailLocked?: boolean;
}) {
  const router = useRouter();
  const { run, pending, errorFor, formError, fieldErrors } = useAction();
  const [v, setV] = useState<EmployeeFormValues>(initial);
  const companyZones = useCompanyZoneOptions();
  const [role, setRole] = useState<Role>("employee");
  const [primaryTeamId, setPrimaryTeamId] = useState("");
  const [startOnboarding, setStartOnboarding] = useState(true);
  const [templateId, setTemplateId] = useState(templates?.[0]?.id ?? "");
  const [schedule, setSchedule] = useState(defaultSchedule ?? { startTime: "09:00", endTime: "18:00", workDays: [1, 2, 3, 4, 5] });
  const [legalVerified, setLegalVerified] = useState(false);
  const legalFull = `${v.firstName} ${v.lastName}`.replace(/\s+/g, " ").trim();
  const shownAs = v.workName.trim() || legalFull;

  const set = <K extends keyof EmployeeFormValues>(k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV((p) => ({ ...p, [k]: e.target.value }));
  const id = (k: string) => `emp-${k}`;
  const err = (k: string) => errorFor(k);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const record = {
      ...v,
      workName: v.workName.trim() || null,
      reportingManagerId: v.reportingManagerId || null,
      ...(mode === "edit" && legalNameNeedsReview ? { legalNameVerified: legalVerified } : {}),
    };
    if (mode === "create") {
      const res = await run(
        () =>
          createEmployeeAction({
            ...record,
            role,
            primaryTeamId: primaryTeamId || null,
            schedule: { ...schedule, note: null },
            startOnboarding,
            onboardingTemplateId: startOnboarding && templateId ? templateId : null,
          }),
        { success: (r) => `${shownAs} added as ${r.code}`, refresh: false },
      );
      if (res) router.push(`/people/${res.id}`);
    } else if (employeeId) {
      await run(() => updateEmployeeAction({ employeeId, data: record }), { success: (r) => (r.changed.length ? "Record saved" : "No changes to save") });
    }
  };

  const text = (k: keyof EmployeeFormValues, label: string, opts: { required?: boolean; type?: string; placeholder?: string; description?: string; autoComplete?: string; readOnly?: boolean } = {}) => (
    <FormField label={label} htmlFor={id(k)} error={err(k)} required={opts.required} description={opts.description}>
      <Input id={id(k)} type={opts.type ?? "text"} value={v[k]} onChange={set(k)} placeholder={opts.placeholder} aria-invalid={Boolean(err(k))} autoComplete={opts.autoComplete ?? "off"} readOnly={opts.readOnly} />
    </FormField>
  );

  return (
    <form onSubmit={submit} noValidate className="max-w-[35rem] space-y-6">
      <Fieldset
        legend="Name"
        description="The legal name goes on salary slips, payroll and contracts. Only they, the People team and payroll can see it. Everyone else, and every client, sees the work name."
      >
        {mode === "edit" && legalNameNeedsReview && (
          <div role="status" className="flex gap-2.5 border-b border-line pb-4 text-cell sm:col-span-2">
            <span className="glyph mt-[0.3rem]" data-shape="half" style={{ "--glyph-color": "var(--warn)" } as React.CSSProperties} aria-hidden />
            <div className="min-w-0">
              <p className="text-body font-medium text-warn">Verify the legal name</p>
              <p className="mt-0.5 max-w-[60ch] text-ink-muted">
                This name came from their Google profile when the account was created. Enter the name exactly as on their CNIC or passport, and keep the name they work under
                as the work name. Also check job title, department, joining date and time zone: they print on salary slips. Payroll can’t issue their slip until this is done.
              </p>
              <label className="mt-2 flex min-h-9 items-center gap-2.5 text-body text-ink">
                <Checkbox checked={legalVerified} onCheckedChange={(c) => setLegalVerified(c === true)} />
                <span>I checked it against their ID document</span>
              </label>
            </div>
          </div>
        )}
        {text("firstName", "Legal first name", { required: true, description: "Exactly as on their CNIC or passport." })}
        {text("lastName", "Legal last name", { required: true, description: "Exactly as on their CNIC or passport." })}
        {text("workName", "Work name", {
          placeholder: legalFull || "e.g. Ravi M",
          description: v.workName.trim() ? `Shown as “${v.workName.trim()}” in the portal and to clients.` : "Pseudonym or preferred name, e.g. “Ravi M”. Leave blank to use the legal name.",
        })}
        {text("pronouns", "Pronouns", { placeholder: "e.g. she/her" })}
        {text("dateOfBirth", "Date of birth", { type: "date" })}
      </Fieldset>

      <Fieldset legend="Job" description="Title and department appear on salary slips.">
        {text("designation", "Job title", { required: true, placeholder: "e.g. Backend Engineer" })}
        {text("department", "Department", { required: true, placeholder: "e.g. Technical Delivery" })}
        <FormField label="Employment type" htmlFor={id("employmentType")} error={err("employmentType")} required>
          <NativeSelect id={id("employmentType")} value={v.employmentType} onChange={set("employmentType")}>
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EMPLOYMENT_TYPE_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField label="Work location" htmlFor={id("workLocation")} error={err("workLocation")} required>
          <NativeSelect id={id("workLocation")} value={v.workLocation} onChange={set("workLocation")}>
            {WORK_LOCATIONS.map((t) => (
              <option key={t} value={t}>
                {WORK_LOCATION_LABELS[t]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        {text("dateOfJoining", "Start date", { required: true, type: "date" })}
        <FormField label="Reports to" htmlFor={id("reportingManagerId")} error={err("reportingManagerId")}>
          <NativeSelect id={id("reportingManagerId")} value={v.reportingManagerId} onChange={set("reportingManagerId")}>
            <option value="">No manager</option>
            {managers
              .filter((m) => m.id !== employeeId)
              .map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.designation ? ` — ${m.designation}` : ""}
                </option>
              ))}
          </NativeSelect>
        </FormField>
        <FormField label="Time zone" htmlFor={id("timezone")} error={err("timezone")} required description="Clocks, reminders and quiet hours follow this zone.">
          <TimeZonePicker id={id("timezone")} value={v.timezone} suggested={companyZones} invalid={Boolean(err("timezone"))} onChange={(tz) => setV((p) => ({ ...p, timezone: tz }))} />
        </FormField>
      </Fieldset>

      <Fieldset legend="Contact" description="Work email is their Google sign-in.">
        {text("workEmail", "Work email", { required: true, type: "email", placeholder: `name@${domain}`, description: mode === "create" ? `Must be on ${domain}. They sign in with this Google account.` : workEmailLocked ? "Their sign-in account. Only a Super Admin can change it." : "Changing it changes their sign-in account.", readOnly: mode === "edit" && workEmailLocked })}
        {text("personalEmail", "Personal email", { type: "email" })}
        {text("phone", "Phone", { type: "tel", placeholder: "+92 300 1234567" })}
        {text("city", "City")}
        {text("country", "Country")}
        <FormField label="Address" htmlFor={id("address")} error={err("address")} className="sm:col-span-2">
          <Textarea id={id("address")} value={v.address} onChange={set("address")} rows={2} />
        </FormField>
      </Fieldset>

      <Fieldset legend="Emergency contact" description="Only the People team and the employee see this.">
        {text("emergencyContactName", "Name")}
        {text("emergencyContactRelation", "Relationship", { placeholder: "e.g. Spouse" })}
        {text("emergencyContactPhone", "Phone", { type: "tel" })}
      </Fieldset>

      {mode === "create" && (
        <>
          <Fieldset legend="Working hours" description="In their own time zone. Shifts may run past midnight.">
            <FormField label="Starts" htmlFor={id("start")} error={err("schedule.startTime")}>
              <Input id={id("start")} type="time" value={schedule.startTime} onChange={(e) => setSchedule((s) => ({ ...s, startTime: e.target.value }))} />
            </FormField>
            <FormField label="Ends" htmlFor={id("end")} error={err("schedule.endTime")}>
              <Input id={id("end")} type="time" value={schedule.endTime} onChange={(e) => setSchedule((s) => ({ ...s, endTime: e.target.value }))} />
            </FormField>
            <div className="sm:col-span-2">
              <p className="mb-2 text-ui text-ink">Working days</p>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((d) => (
                  <DayChip
                    key={d.iso}
                    on={schedule.workDays.includes(d.iso)}
                    label={d.short}
                    long={d.long}
                    onChange={(c) => setSchedule((s) => ({ ...s, workDays: c ? [...s.workDays, d.iso].sort() : s.workDays.filter((x) => x !== d.iso) }))}
                  />
                ))}
              </div>
            </div>
          </Fieldset>

          <Fieldset legend="Access and onboarding" description="Role sets their default permissions.">
            <FormField label="Role" htmlFor={id("role")} error={err("role")}>
              <NativeSelect id={id("role")} value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {(assignableRoles ?? ["employee"]).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField label="Primary team" htmlFor={id("team")} error={err("primaryTeamId")}>
              <NativeSelect id={id("team")} value={primaryTeamId} onChange={(e) => setPrimaryTeamId(e.target.value)}>
                <option value="">Add to a team later</option>
                {(teams ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <label className="flex items-start gap-2.5 text-body text-ink sm:col-span-2">
              <Checkbox checked={startOnboarding} onCheckedChange={(c) => setStartOnboarding(c === true)} className="mt-1" />
              <span>
                Start an onboarding checklist
                <span className="block text-cell text-ink-muted">Tasks go to them, their manager and the People team, with due dates counted from the start date.</span>
              </span>
            </label>
            {startOnboarding && (templates?.length ?? 0) > 1 && (
              <FormField label="Checklist" htmlFor={id("tpl")}>
                <NativeSelect id={id("tpl")} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                  {templates!.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
            )}
          </Fieldset>
        </>
      )}

      {mode === "edit" && (
        <Fieldset legend="About" description="Shown on their directory profile.">
          <FormField label="Bio" htmlFor={id("bio")} error={err("bio")} className="sm:col-span-2">
            <Textarea id={id("bio")} value={v.bio} onChange={set("bio")} rows={3} />
          </FormField>
        </Fieldset>
      )}

      <StickyActionBar
        state={
          Object.keys(fieldErrors).length ? (
            <span className="flex items-center gap-1.5 text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {Object.keys(fieldErrors).length} {Object.keys(fieldErrors).length === 1 ? "field needs" : "fields need"} attention
            </span>
          ) : formError ? (
            <span className="flex items-center gap-1.5 text-bad">
              <span className="glyph" data-shape="slash" aria-hidden />
              {formError}
            </span>
          ) : mode === "create" ? (
            `${shownAs || "They"} can sign in with their work Google account the moment you save`
          ) : (
            `Shown as ${shownAs} · every change is audited`
          )
        }
      >
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" variant="node" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />}
          {mode === "create" ? "Add person" : "Save record"}
        </Button>
      </StickyActionBar>
    </form>
  );
}

/** Working hours editor for an existing employee. */
export function ScheduleForm({ employeeId, initial }: { employeeId: string; initial: { startTime: string; endTime: string; workDays: number[]; note: string | null } }) {
  const { run, pending, errorFor } = useAction();
  const [s, setS] = useState({ ...initial, note: initial.note ?? "" });
  return (
    <form
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => updateScheduleAction({ employeeId, data: s }), { success: "Working hours saved" });
      }}
    >
      <FormField label="Starts" htmlFor="sch-start" error={errorFor("data.startTime")}>
        <Input id="sch-start" type="time" value={s.startTime} onChange={(e) => setS((p) => ({ ...p, startTime: e.target.value }))} />
      </FormField>
      <FormField label="Ends" htmlFor="sch-end" error={errorFor("data.endTime")} description={s.endTime < s.startTime ? "Ends after midnight; counted on the start day." : undefined}>
        <Input id="sch-end" type="time" value={s.endTime} onChange={(e) => setS((p) => ({ ...p, endTime: e.target.value }))} />
      </FormField>
      <div className="sm:col-span-2">
        <p className="mb-2 text-ui text-ink">Working days</p>
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map((d) => (
            <DayChip
              key={d.iso}
              on={s.workDays.includes(d.iso)}
              label={d.short}
              long={d.long}
              onChange={(c) => setS((p) => ({ ...p, workDays: c ? [...p.workDays, d.iso].sort() : p.workDays.filter((x) => x !== d.iso) }))}
            />
          ))}
        </div>
        {errorFor("data.workDays") && (
          <p role="alert" className="mt-1.5 flex items-center gap-1.5 text-cell text-bad">
            <span className="glyph" data-shape="slash" aria-hidden />
            {errorFor("data.workDays")}
          </p>
        )}
      </div>
      <FormField label="Note" htmlFor="sch-note" className="sm:col-span-2" description="e.g. “Covers the other office’s morning stand-up”.">
        <Input id="sch-note" value={s.note} onChange={(e) => setS((p) => ({ ...p, note: e.target.value }))} />
      </FormField>
      <div className="sm:col-span-2">
        <Button type="submit" variant="outline" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />}
          Save working hours
        </Button>
      </div>
    </form>
  );
}

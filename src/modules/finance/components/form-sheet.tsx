"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ActionResult } from "@/platform/http/result";
import { cn } from "@/lib/utils";
import { FormAlert, FormRow, SubmitButton, useActionSubmit, useDrawerSide, useSubmitChord } from "@/modules/payroll/components/form-kit";

/**
 * One declarative form in a side sheet (desktop) or 82dvh bottom sheet (phone), used by every
 * cash-book form (FINX-02..08). Labels sit above fields, "optional"/"required" are words, dates
 * are native date pickers, amounts get a decimal keypad, choices are pickers (never typed codes),
 * and server field errors land under their field. Submits FormData to a server action.
 */
export type FieldOption = { value: string; label: string; hint?: string | null };
type Values = Record<string, string>;

export type Field =
  | { kind: "hidden"; name: string; value: string }
  | {
      kind: "text" | "amount" | "date" | "number" | "textarea" | "file" | "select";
      name: string;
      label: string;
      required?: boolean;
      /** What the inline error says when a required field is left empty ("Choose the account the money went into"). */
      requiredMessage?: string;
      optional?: boolean;
      hint?: ReactNode | ((v: Values) => ReactNode);
      placeholder?: string;
      /** Two fields side by side from sm up. */
      half?: boolean;
      accept?: string;
      /** Select: static options or derived from the other values (e.g. projects of the chosen client). */
      options?: FieldOption[] | ((v: Values) => FieldOption[]);
      /** Select: the label of an extra "none" choice (makes the field optional). */
      none?: string;
      showIf?: (v: Values) => boolean;
      /** Called after this field changes, to set dependent fields (e.g. clear the project). */
      onChange?: (value: string, v: Values) => Partial<Values>;
    };

const NONE = "__none";

export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  fields,
  initial,
  action,
  submitLabel,
  success,
  onSuccess,
  aside,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  fields: Field[];
  initial?: Values;
  action: (fd: FormData) => Promise<ActionResult<unknown>>;
  submitLabel: string;
  success?: string;
  onSuccess?: (data: unknown) => void;
  /** Live preview under the fields (e.g. the derived exchange rate). */
  aside?: (v: Values) => ReactNode;
}) {
  const side = useDrawerSide();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={side} className={side === "bottom" ? "h-[82dvh]" : "w-full sm:max-w-lg"}>
        {open && <FormBody title={title} description={description} fields={fields} initial={initial ?? {}} action={action} submitLabel={submitLabel} success={success} onDone={() => onOpenChange(false)} onSuccess={onSuccess} aside={aside} />}
      </SheetContent>
    </Sheet>
  );
}

function FormBody({
  title,
  description,
  fields,
  initial,
  action,
  submitLabel,
  success,
  onDone,
  onSuccess,
  aside,
}: {
  title: string;
  description?: ReactNode;
  fields: Field[];
  initial: Values;
  action: (fd: FormData) => Promise<ActionResult<unknown>>;
  submitLabel: string;
  success?: string;
  onDone: () => void;
  onSuccess?: (data: unknown) => void;
  aside?: (v: Values) => ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useSubmitChord(ref);
  const { run, pending, errors: serverErrors, formError } = useActionSubmit();
  // Required fields left empty are named here, before anything is sent (a missed picker used to
  // reach the server as "" and come back as "Something went wrong").
  const [missing, setMissing] = useState<Record<string, string[]>>({});
  const errors: Record<string, string[] | string | undefined> = { ...serverErrors, ...missing };
  const [v, setV] = useState<Values>(() => {
    const out: Values = { ...initial };
    for (const f of fields) if (f.kind === "hidden") out[f.name] = f.value;
    return out;
  });
  const set = (f: Extract<Field, { label: string }>, value: string) => {
    if (missing[f.name] && value.trim()) setMissing((m) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== f.name)));
    setV((prev) => {
      const next = { ...prev, [f.name]: value };
      return f.onChange ? { ...next, ...(f.onChange(value, next) as Values) } : next;
    });
  };
  const visible = useMemo(() => fields.filter((f) => f.kind !== "hidden" && (!f.showIf || f.showIf(v))) as Extract<Field, { label: string }>[], [fields, v]);
  const files = useRef<Record<string, File | null>>({});

  const submit = (e: React.FormEvent, extra?: Record<string, string>) => {
    e.preventDefault();
    const empty: Record<string, string[]> = {};
    for (const f of visible) {
      if (!f.required || f.kind === "file") continue;
      if (!(v[f.name] ?? "").trim()) empty[f.name] = [f.requiredMessage ?? (f.kind === "select" ? "Choose one" : f.kind === "amount" ? "Enter an amount" : f.kind === "date" ? "Pick a date" : "Fill this in")];
    }
    setMissing(empty);
    if (Object.keys(empty).length) {
      ref.current?.querySelector<HTMLElement>(`#fs-${Object.keys(empty)[0]}`)?.focus();
      return;
    }
    const data = new FormData();
    for (const f of fields) {
      if (f.kind === "hidden") data.set(f.name, f.value);
      else if (f.showIf && !f.showIf(v)) continue;
      else if (f.kind === "file") {
        const file = files.current[f.name];
        if (file) data.set(f.name, file);
      } else data.set(f.name, v[f.name] ?? "");
    }
    for (const [k, val] of Object.entries(extra ?? {})) data.set(k, val);
    void run(() => action(data), {
      success,
      onSuccess: (d) => {
        onSuccess?.(d);
        onDone();
      },
    });
  };

  return (
    <form ref={ref} onSubmit={submit} className="flex h-full min-h-0 flex-col" noValidate>
      <SheetHeader className="border-b border-line">
        <SheetTitle>{title}</SheetTitle>
        {description && <SheetDescription>{description}</SheetDescription>}
      </SheetHeader>
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-4 overflow-y-auto px-5 py-5 sm:grid-cols-2">
        {visible.map((f) => {
          const id = `fs-${f.name}`;
          const hint = typeof f.hint === "function" ? f.hint(v) : f.hint;
          const err = errors[f.name];
          const value = v[f.name] ?? "";
          let control: ReactNode;
          if (f.kind === "select") {
            const opts = typeof f.options === "function" ? f.options(v) : (f.options ?? []);
            control = (
              <Select value={value || (f.none ? NONE : "")} onValueChange={(x) => set(f, x === NONE ? "" : x)}>
                <SelectTrigger id={id} className="w-full" aria-invalid={err ? true : undefined}>
                  <SelectValue placeholder={f.placeholder ?? "Choose…"} />
                </SelectTrigger>
                <SelectContent>
                  {f.none && <SelectItem value={NONE}>{f.none}</SelectItem>}
                  {opts.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                      {o.hint ? <span className="ml-1.5 text-ink-muted">· {o.hint}</span> : null}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            );
          } else if (f.kind === "textarea") {
            control = <Textarea id={id} rows={2} value={value} placeholder={f.placeholder} onChange={(e) => set(f, e.target.value)} aria-invalid={err ? true : undefined} />;
          } else if (f.kind === "file") {
            control = (
              <Input
                id={id}
                type="file"
                accept={f.accept}
                aria-invalid={err ? true : undefined}
                onChange={(e) => {
                  files.current[f.name] = e.target.files?.[0] ?? null;
                }}
              />
            );
          } else {
            control = (
              <Input
                id={id}
                type={f.kind === "date" ? "date" : "text"}
                inputMode={f.kind === "amount" ? "decimal" : f.kind === "number" ? "numeric" : undefined}
                className={cn((f.kind === "amount" || f.kind === "number") && "tabular")}
                value={value}
                placeholder={f.placeholder ?? (f.kind === "amount" ? "0.00" : undefined)}
                onChange={(e) => set(f, e.target.value)}
                aria-invalid={err ? true : undefined}
                aria-describedby={hint ? `${id}-hint` : undefined}
              />
            );
          }
          return (
            <FormRow key={f.name} label={f.label} htmlFor={id} error={err} hint={hint} optional={f.optional} required={f.required} className={f.half ? undefined : "sm:col-span-2"}>
              {control}
            </FormRow>
          );
        })}
        {aside && <div className="sm:col-span-2">{aside(v)}</div>}
        <div className="sm:col-span-2">
          {serverErrors.confirmDuplicate && formError ? (
            // A likely double entry: say what is already there and let the person decide.
            <div role="alert" className="flex flex-col gap-3 rounded-[var(--r-tile)] bg-warn-soft px-4 py-3 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 text-body text-ink">{formError}</p>
              <Button type="button" variant="outline" disabled={pending} onClick={(e) => submit(e, { confirmDuplicate: "1" })}>
                Save anyway
              </Button>
            </div>
          ) : (
            <FormAlert message={formError && (Object.keys(errors).length === 0 || !visible.some((f) => errors[f.name])) ? formError : null} />
          )}
        </div>
      </div>
      <SheetFooter className="flex-row items-center justify-between gap-3 border-t border-line">
        <Button type="button" variant="quiet" onClick={onDone}>
          Cancel
        </Button>
        <SubmitButton pending={pending} variant="node" chord="⌘↵">
          {submitLabel}
        </SubmitButton>
      </SheetFooter>
    </form>
  );
}

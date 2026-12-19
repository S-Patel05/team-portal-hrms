"use client";

import { useId } from "react";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/shell/status-badge";
import { cn } from "@/lib/utils";
import {
  DOC_KINDS,
  DOC_KIND_DESCRIPTION,
  DOC_KIND_LABEL,
  NAMING_PRESETS,
  NAMING_PRESET_HINT,
  NAMING_PRESET_LABEL,
  presetNames,
  setupBadges,
  type DocKind,
  type NamingPreset,
  type VersionCount,
  type VersionsMode,
} from "../model";

/** The editable part of a document setup (create dialog and the setup form share it). */
export interface SetupDraft {
  docKind: DocKind;
  versionsMode: VersionsMode;
  versionCount: VersionCount;
  includePricing: boolean;
  namingPreset: NamingPreset;
}

const choice = "flex cursor-pointer items-start gap-3 rounded-lg border border-line px-3 py-2.5 font-normal transition-colors duration-(--dur-ui) ease-out fine:hover:border-line-strong fine:hover:bg-slab-2 has-[[data-state=checked]]:border-signal has-[[data-state=checked]]:bg-signal-soft has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60";

/** Brief or Proposal, as two described choices. */
export function DocKindField({ value, onChange, disabled }: { value: DocKind; onChange: (v: DocKind) => void; disabled?: boolean }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-ui font-semibold text-ink">Document type</legend>
      <RadioGroup value={value} onValueChange={(v) => onChange(v as DocKind)} disabled={disabled} className="grid gap-2 sm:grid-cols-2">
        {DOC_KINDS.map((k) => (
          <Label key={k} className={choice}>
            <RadioGroupItem value={k} className="mt-0.5" />
            <span className="min-w-0 space-y-0.5">
              <span className="block font-medium">{DOC_KIND_LABEL[k]}</span>
              <span className="block text-cell leading-relaxed text-ink-muted">{DOC_KIND_DESCRIPTION[k]}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

/** One scope, or 2–3 scope options. */
export function VersionsField({
  mode,
  count,
  onChange,
  disabled,
}: {
  mode: VersionsMode;
  count: VersionCount;
  onChange: (mode: VersionsMode, count: VersionCount) => void;
  disabled?: boolean;
}) {
  const value = mode === "single" ? "1" : String(count);
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-ui font-semibold text-ink">Versions</legend>
      <RadioGroup
        value={value}
        onValueChange={(v) => (v === "1" ? onChange("single", 1) : onChange("multiple", Number(v) as VersionCount))}
        disabled={disabled}
        className="grid gap-2 sm:grid-cols-3"
      >
        {[
          { v: "1", title: "Single version", hint: "One scope and one timeline" },
          { v: "2", title: "Two versions", hint: "Must-haves, then improvements" },
          { v: "3", title: "Three versions", hint: "Adds the full specification" },
        ].map((o) => (
          <Label key={o.v} className={choice}>
            <RadioGroupItem value={o.v} className="mt-0.5" />
            <span className="space-y-0.5">
              <span className="block font-medium">{o.title}</span>
              <span className="block text-cell text-ink-muted">{o.hint}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      {mode === "multiple" && <p className="text-cell text-ink-muted">Versions are scope options over the same specification, each with its own timeline and effort. Clients see them as options.</p>}
    </fieldset>
  );
}

/** Whether client copies may carry commercial terms. */
export function PricingField({ value, onChange, disabled }: { value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
      <div className="space-y-0.5">
        <Label htmlFor={id} className="font-medium">
          Include pricing in client copies
        </Label>
        <p id={`${id}-hint`} className="max-w-[60ch] text-cell leading-relaxed text-ink-muted">
          {value
            ? "Priced client copies show totals, line items, payment milestones and validity from the pricing workspace. Only people with the share-pricing grant can send them, and every one is audited."
            : "No client copy carries prices or payment terms. You can still price the versions for internal use."}{" "}
          Reviewer copies never include pricing.
        </p>
      </div>
      <Switch id={id} checked={value} onCheckedChange={onChange} disabled={disabled} aria-describedby={`${id}-hint`} />
    </div>
  );
}

/** Version-name preset with a live preview. Names are suggestions; every one stays editable. */
export function NamingField({
  preset,
  count,
  onChange,
  disabled,
  recommended,
  preview,
  previewNote,
  exclude = [],
}: {
  preset: NamingPreset;
  count: VersionCount;
  onChange: (p: NamingPreset) => void;
  disabled?: boolean;
  recommended?: NamingPreset;
  /** Names to show instead of the fixed preset's (outcome-based suggestions, or the current custom names). */
  preview?: string[] | null;
  previewNote?: string;
  /** Presets not offered here (the create dialog leaves out Custom: names are typed after creation). */
  exclude?: readonly NamingPreset[];
}) {
  const id = useId();
  const names = presetNames(preset, count) ?? preview ?? null;
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id} className="font-medium">
        Version names
      </Label>
      <Select value={preset} onValueChange={(v) => onChange(v as NamingPreset)} disabled={disabled}>
        <SelectTrigger id={id} className="w-full min-w-0 overflow-hidden" aria-describedby={`${id}-hint`}>
          {/* The value is a flex box in the trigger: an inner block truncates long labels with an ellipsis. */}
          <SelectValue>
            <span className="block min-w-0 truncate">
              {NAMING_PRESET_LABEL[preset]}
              {preset === recommended ? " (suggested for this scope)" : ""}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {NAMING_PRESETS.filter((p) => !exclude.includes(p)).map((p) => (
            <SelectItem key={p} value={p}>
              {NAMING_PRESET_LABEL[p]}
              {p === recommended ? " (suggested for this scope)" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id={`${id}-hint`} className="text-cell text-ink-muted">
        {NAMING_PRESET_HINT[preset]} You can rename any version later.
      </p>
      {names && names.length > 0 ? (
        <ol aria-label="Name preview" className="flex flex-wrap items-center gap-1.5 text-cell">
          {names.map((n, i) => (
            <li key={`${n}-${i}`} className="rounded-md border bg-slab px-2 py-0.5 font-medium">
              {n}
            </li>
          ))}
        </ol>
      ) : (
        previewNote && <p className="text-cell text-ink-muted">{previewNote}</p>
      )}
    </div>
  );
}

/** "Brief · Single version · No pricing" as quiet badges. */
export function SetupBadges({ setup, className }: { setup: Pick<SetupDraft, "docKind" | "versionsMode" | "versionCount" | "includePricing">; className?: string }) {
  const [kind, versions, pricing] = setupBadges(setup);
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      <StatusBadge tone={setup.docKind === "brief" ? "info" : "neutral"}>{kind}</StatusBadge>
      <StatusBadge tone="muted">{versions}</StatusBadge>
      <StatusBadge tone={setup.includePricing ? "neutral" : "muted"}>{pricing}</StatusBadge>
    </span>
  );
}

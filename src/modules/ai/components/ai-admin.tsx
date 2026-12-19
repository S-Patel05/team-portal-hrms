"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { FormAlert, FormField, selectClass, useActionRunner } from "@/modules/clients/components/form-bits";
import { checkProviderKeyAction, revokeProviderKeyAction, saveProviderKeyAction } from "@/modules/vault/actions";
import { updateBudgetAction, updateTaskSettingAction, upsertModelPriceAction } from "../actions";
import { AI_EFFORTS, AI_PROVIDERS, PROVIDER_LABELS, type AiEffort, type AiProviderName } from "../types";

// ------------------------------------------------------------------ provider keys (AIP-01)

/** Connect / Rotate (outline), Check and Revoke (quiet). The pasted key never outlives its dialog. */
export function ProviderKeyActions({ provider, secretId, canManage }: { provider: "anthropic" | "openai"; secretId: string | null; canManage: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const saver = useActionRunner();
  const checker = useActionRunner();
  const revoker = useActionRunner();
  const name = provider === "anthropic" ? "Anthropic" : "OpenAI";
  if (!canManage) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setKey(""); // the pasted key never outlives the dialog
        }}
      >
        <DialogTrigger asChild>
          <Button size="sm" variant="outline">
            {secretId ? "Rotate key" : `Connect ${name}`}
          </Button>
        </DialogTrigger>
        <DialogContent>
          <form
            className="grid gap-4"
            autoComplete="off"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await saver.run(saveProviderKeyAction, { provider, apiKey: key }, { success: secretId ? `${name} key rotated.` : `${name} key saved to the vault.` });
              setKey("");
              if (ok) {
                setOpen(false);
                router.refresh();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{secretId ? `Rotate the ${name} key` : `Connect ${name}`}</DialogTitle>
              <DialogDescription>
                Paste an API key from the {name} console. It is encrypted so that only the background worker can use it. After saving, only its last four characters are shown{secretId ? "; the current key stops being used immediately" : ""}.
              </DialogDescription>
            </DialogHeader>
            <FormField label="API key" htmlFor={`key-${provider}`} error={saver.fieldErrors.apiKey}>
              <Input
                id={`key-${provider}`}
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder={provider === "anthropic" ? "sk-ant-…" : "sk-…"}
                autoFocus
              />
            </FormField>
            <FormAlert message={Object.keys(saver.fieldErrors).length ? null : saver.formError} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saver.pending}>
                Cancel
              </Button>
              <Button type="submit" variant="node" disabled={saver.pending || key.trim().length < 20}>
                {saver.pending && <Spinner data-icon="inline-start" />}
                Save to vault
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {secretId && (
        <>
          <Button
            size="sm"
            variant="quiet"
            disabled={checker.pending}
            onClick={async () => {
              const ok = await checker.run(checkProviderKeyAction, { secretId }, { success: "Checking the key in the background." });
              if (ok) router.refresh();
            }}
          >
            {checker.pending && <Spinner data-icon="inline-start" />}
            Test connection
          </Button>
          <ConfirmDialog
            title={`Revoke the ${name} key?`}
            description="Engine runs that need this provider stop until a new key is connected. Revocation is permanent and audited; revoke the key in the provider console too."
            confirmLabel="Revoke key"
            destructive
            onConfirm={async () => {
              const ok = await revoker.run(revokeProviderKeyAction, { secretId }, { success: `${name} key revoked.` });
              if (ok) router.refresh();
              return Boolean(ok);
            }}
            trigger={
              <Button size="sm" variant="quiet" className="text-bad">
                Revoke
              </Button>
            }
          />
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ budget (AIP-04)

/** Three figures in a row; Save is the screen's node, and only once something changed. */
export function BudgetForm({ monthlyUsd, perRunUsd, warnAt }: { monthlyUsd: number; perRunUsd: number; warnAt: number }) {
  const router = useRouter();
  const [v, setV] = useState({ monthly: String(monthlyUsd), perRun: String(perRunUsd), warn: String(warnAt) });
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const dirty = Number(v.monthly) !== monthlyUsd || Number(v.perRun) !== perRunUsd || Number(v.warn) !== warnAt;
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await run(updateBudgetAction, { monthlyBudgetUsd: Number(v.monthly), perRunCapUsd: Number(v.perRun), warnAtPercent: Number(v.warn) }, { success: "Budget saved." });
        if (ok) router.refresh();
      }}
    >
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <FormField label="Monthly budget · USD" htmlFor="b-month" error={fieldErrors.monthlyBudgetUsd} hint="0 means no monthly limit.">
          <Input id="b-month" type="number" min={0} step="1" inputMode="decimal" className="tabular" value={v.monthly} onChange={(e) => setV((p) => ({ ...p, monthly: e.target.value }))} />
        </FormField>
        <FormField label="Cost limit per AI job · USD" htmlFor="b-run" error={fieldErrors.perRunCapUsd} hint="A job stops before the call that would go over it.">
          <Input id="b-run" type="number" min={0} step="0.5" inputMode="decimal" className="tabular" value={v.perRun} onChange={(e) => setV((p) => ({ ...p, perRun: e.target.value }))} />
        </FormField>
        <FormField label="Warn at · %" htmlFor="b-warn" error={fieldErrors.warnAtPercent} hint="Super Admins are notified once a month.">
          <Input id="b-warn" type="number" min={10} max={100} className="tabular" value={v.warn} onChange={(e) => setV((p) => ({ ...p, warn: e.target.value }))} />
        </FormField>
      </div>
      <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-cell text-ink-muted" aria-live="polite">
          {dirty ? "Unsaved changes" : "Saved"}
        </span>
        <Button type="submit" size="sm" variant={dirty ? "node" : "outline"} disabled={pending || !dirty} aria-disabled={pending || !dirty || undefined}>
          {pending && <Spinner data-icon="inline-start" />}
          Save budget
        </Button>
      </div>
    </form>
  );
}

// ------------------------------------------------------------------ usage month (the Show form without a submit button)

export function UsageMonthPicker({ month, options }: { month: string; options: { value: string; label: string }[] }) {
  const router = useRouter();
  return (
    <form className="flex items-center gap-2">
      <label htmlFor="usage-month" className="text-cell text-ink-muted">
        Month
      </label>
      <select id="usage-month" name="month" defaultValue={month} className={`${selectClass} h-[1.875rem] w-auto text-cell coarse:h-11`} onChange={(e) => router.push(`/admin/ai?tab=usage&month=${e.target.value}`)}>
        {options.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </select>
    </form>
  );
}

// ------------------------------------------------------------------ per-task model + effort (AIP-02)

export interface ModelOption {
  provider: AiProviderName;
  modelId: string;
  label: string;
}

/** Effort levels in plain words (the stored value is unchanged; the technical name sits under Details). */
const EFFORT_WORDS: Record<AiEffort, string> = { low: "Quick", medium: "Normal", high: "Thorough", xhigh: "Very thorough", max: "As hard as it can" };

/** A task as a ledger row: what it does · provider · model · effort · max output · Save (outline, enabled once changed). */
export function TaskSettingRow({
  task,
  initial,
  models,
}: {
  task: { key: string; label: string; description: string };
  initial: { provider: AiProviderName; model: string; effort: AiEffort; maxOutputTokens: number };
  models: ModelOption[];
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const { run, pending } = useActionRunner();
  const options = models.filter((m) => m.provider === v.provider);
  const dirty = v.provider !== initial.provider || v.model !== initial.model || v.effort !== initial.effort || v.maxOutputTokens !== initial.maxOutputTokens;
  const id = `task-${task.key}`;
  const label = "text-micro text-ink-muted";
  return (
    <li className="grid gap-3 border-t border-line py-4 first:border-0 first:pt-0 last:pb-0 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,2.4fr)_auto] lg:items-end">
      <div className="min-w-0">
        <p className="text-body text-ink">{task.label}</p>
        <p className="text-cell text-ink-muted">{task.description}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="grid gap-1">
          <label htmlFor={`${id}-provider`} className={label}>
            Provider
          </label>
          <select
            id={`${id}-provider`}
            className={selectClass}
            value={v.provider}
            onChange={(e) => {
              const provider = e.target.value as AiProviderName;
              setV((p) => ({ ...p, provider, model: models.find((m) => m.provider === provider)?.modelId ?? "" }));
            }}
          >
            {AI_PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor={`${id}-model`} className={label}>
            Model
          </label>
          <select id={`${id}-model`} className={selectClass} value={v.model} onChange={(e) => setV((p) => ({ ...p, model: e.target.value }))}>
            {options.length === 0 && <option value="">Add a model to the price table</option>}
            {options.map((m) => (
              <option key={m.modelId} value={m.modelId}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor={`${id}-effort`} className={label}>
            How hard it thinks
          </label>
          <select id={`${id}-effort`} className={selectClass} value={v.effort} onChange={(e) => setV((p) => ({ ...p, effort: e.target.value as AiEffort }))}>
            {AI_EFFORTS.map((e) => (
              <option key={e} value={e}>
                {EFFORT_WORDS[e]}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <label htmlFor={`${id}-max`} className={label}>
            Longest answer
          </label>
          <Input id={`${id}-max`} type="number" min={1024} max={128000} step={1024} className="tabular" value={v.maxOutputTokens} onChange={(e) => setV((p) => ({ ...p, maxOutputTokens: Number(e.target.value) }))} />
        </div>
      </div>
      <div className="flex flex-col items-start gap-1 lg:items-end">
      <Button
        size="sm"
        variant="outline"
        disabled={pending || !dirty || !v.model}
        aria-disabled={pending || !dirty || !v.model || undefined}
        onClick={async () => {
          const ok = await run(updateTaskSettingAction, { taskKey: task.key, ...v }, { success: `${task.label} settings saved.` });
          if (ok) router.refresh();
        }}
      >
        {pending && <Spinner data-icon="inline-start" />}
        Save
      </Button>
        {/* A disabled button says why (audit: readable disabled states). */}
        {!pending && (!v.model ? <span className="text-micro text-ink-muted">Choose a model to save</span> : !dirty ? <span className="text-micro text-ink-muted">Change something to save</span> : null)}
      </div>
      <details className="text-micro text-ink-muted lg:col-span-3">
        <summary className="inline-flex min-h-8 cursor-pointer items-center rounded-[6px] font-semibold text-ink-2 coarse:min-h-11">Details</summary>
        <p className="mt-1 max-w-[72ch]">
          Technical names: “How hard it thinks” is the model’s effort setting (<span className="tabular">{v.effort}</span>). “Longest answer” is the maximum output in tokens (
          <span className="tabular">{v.maxOutputTokens.toLocaleString("en-US")}</span>); a token is about three quarters of a word. Model ID: <span className="tabular">{v.model || "none"}</span>.
        </p>
      </details>
    </li>
  );
}

// ------------------------------------------------------------------ price table (AIP-03)

export interface PriceRowView {
  id?: string;
  provider: AiProviderName;
  modelId: string;
  label: string;
  inputUsd: number;
  outputUsd: number;
  cacheReadUsd: number;
  cacheWrite5mUsd: number;
  cacheWrite1hUsd: number;
  active: boolean;
}

export function PriceDialog({ trigger, initial }: { trigger: ReactNode; initial?: PriceRowView }) {
  const router = useRouter();
  const blank: PriceRowView = { provider: "anthropic", modelId: "", label: "", inputUsd: 0, outputUsd: 0, cacheReadUsd: 0, cacheWrite5mUsd: 0, cacheWrite1hUsd: 0, active: true };
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<PriceRowView>(initial ?? blank);
  const { run, pending, fieldErrors, formError } = useActionRunner();
  const num = (k: keyof PriceRowView) => (e: React.ChangeEvent<HTMLInputElement>) => setV((p) => ({ ...p, [k]: Number(e.target.value) }));
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) setV(initial ?? blank);
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await run(upsertModelPriceAction, { ...v, id: initial?.id ?? null }, { success: "Price table updated." });
            if (ok) {
              setOpen(false);
              router.refresh();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{initial ? `Edit ${initial.label}` : "Add a model"}</DialogTitle>
            <DialogDescription>USD per million tokens, from the provider’s pricing page. New calls use these prices; past usage keeps the prices it was recorded with.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Provider" htmlFor="p-provider">
              <select id="p-provider" className={selectClass} value={v.provider} disabled={Boolean(initial)} onChange={(e) => setV((p) => ({ ...p, provider: e.target.value as AiProviderName }))}>
                {AI_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABELS[p]}
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Model id" htmlFor="p-model" error={fieldErrors.modelId}>
              <Input id="p-model" value={v.modelId} disabled={Boolean(initial)} onChange={(e) => setV((p) => ({ ...p, modelId: e.target.value }))} placeholder="claude-opus-5-5" />
            </FormField>
          </div>
          <FormField label="Display name" htmlFor="p-label">
            <Input id="p-label" value={v.label} onChange={(e) => setV((p) => ({ ...p, label: e.target.value }))} />
          </FormField>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <FormField label="Input" htmlFor="p-in" error={fieldErrors.inputUsd}>
              <Input id="p-in" type="number" step="0.01" min={0} className="tabular" value={v.inputUsd} onChange={num("inputUsd")} />
            </FormField>
            <FormField label="Output" htmlFor="p-out" error={fieldErrors.outputUsd}>
              <Input id="p-out" type="number" step="0.01" min={0} className="tabular" value={v.outputUsd} onChange={num("outputUsd")} />
            </FormField>
            <FormField label="Cache read" htmlFor="p-cr">
              <Input id="p-cr" type="number" step="0.001" min={0} className="tabular" value={v.cacheReadUsd} onChange={num("cacheReadUsd")} />
            </FormField>
            <FormField label="Cache write 5 min" htmlFor="p-cw5">
              <Input id="p-cw5" type="number" step="0.01" min={0} className="tabular" value={v.cacheWrite5mUsd} onChange={num("cacheWrite5mUsd")} />
            </FormField>
            <FormField label="Cache write 1 h" htmlFor="p-cw1">
              <Input id="p-cw1" type="number" step="0.01" min={0} className="tabular" value={v.cacheWrite1hUsd} onChange={num("cacheWrite1hUsd")} />
            </FormField>
          </div>
          <label className="flex min-h-9 items-center gap-2 text-body text-ink">
            <Checkbox checked={v.active} onCheckedChange={(c) => setV((p) => ({ ...p, active: Boolean(c) }))} />
            Available for AI jobs
          </label>
          <FormAlert message={Object.keys(fieldErrors).length ? null : formError} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </Button>
            <Button type="submit" variant="node" disabled={pending || !v.modelId.trim()}>
              {pending && <Spinner data-icon="inline-start" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

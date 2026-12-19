"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Sparkles } from "lucide-react";
import { StateGlyph } from "@/components/shell/glyphs";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { ConfirmDialog } from "@/components/shell/confirm-dialog";
import { previewVersionNamesAction, requestVersionNamesAction, updateDocumentSetupAction, versionNamesRunAction } from "../actions";
import { DOC_KIND_LABEL, setupLabel, type SuggestedVersionName } from "../model";
import type { DocumentSetupDTO } from "../dto";
import { DocKindField, NamingField, PricingField, SetupBadges, VersionsField, type SetupDraft } from "./setup-fields";
import { useAction } from "./use-action";

const TERMINAL = new Set(["succeeded", "failed", "cancelled", "stopped_budget"]);

/**
 * The document's setup (type, versions, pricing, version names), editable until its client document is issued.
 *
 *  - One version is named from its scope (as in the create dialog), so the naming choice only shows for several.
 *  - "Suggest names" previews names; "Use these names" applies exactly those (the AI runs in the worker, never
 *    here). Re-applying a preset or changing it over names a manager typed asks first; typed subtitles are kept.
 *  - Changing the type or the number of versions after text was drafted warns before saving: the text then needs
 *    a redraft (Mark ready is blocked until it fits).
 */
export function DocumentSetupForm({
  proposalId,
  setup,
  versionNames,
  canManage,
  canRunEngine = false,
  hasText = false,
  reference,
}: {
  proposalId: string;
  setup: DocumentSetupDTO;
  /** Current version names, smallest first. */
  versionNames: string[];
  canManage: boolean;
  /** May start engine runs (AI name suggestions run in the worker). */
  canRunEngine?: boolean;
  /** The document already has drafted text (a type or versions change makes it out of date). */
  hasText?: boolean;
  /** The current reference ("SH-TABL-P1"); a type change moves it to the new type's letter. */
  reference?: string;
}) {
  const { run, pending } = useAction();
  const initial: SetupDraft = { docKind: setup.docKind, versionsMode: setup.versionsMode, versionCount: setup.versionCount, includePricing: setup.includePricing, namingPreset: setup.namingPreset };
  const [draft, setDraft] = useState<SetupDraft>(initial);
  const [suggested, setSuggested] = useState<SuggestedVersionName[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [confirm, setConfirm] = useState<null | { title: string; description: string; label: string; destructive: boolean; names?: SuggestedVersionName[]; applyNames?: boolean }>(null);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const locked = Boolean(setup.lockedReason) || !canManage;
  const single = draft.versionsMode === "single";
  const changed = JSON.stringify({ ...draft, namingPreset: single ? null : draft.namingPreset }) !== JSON.stringify({ ...initial, namingPreset: setup.versionsMode === "single" ? null : initial.namingPreset });
  const countChanged = draft.versionCount !== setup.versionCount;
  const kindChanged = draft.docKind !== setup.docKind;
  const removing = draft.versionCount < setup.versionCount;
  const adding = draft.versionCount > setup.versionCount;
  const typedNames = setup.namingPreset === "custom" && setup.versionsMode === "multiple";
  const presetChanged = !single && draft.namingPreset !== setup.namingPreset;
  // What the preview shows when the preset has no fixed names: a suggestion, or the names as they stand.
  const preview = suggested?.map((n) => n.name) ?? (!countChanged && (draft.namingPreset === "custom" || draft.namingPreset === setup.namingPreset) ? versionNames : null);

  const save = async (opts: { applyNames?: boolean; names?: SuggestedVersionName[] } = {}) =>
    (
      await run(
        updateDocumentSetupAction,
        {
          proposalId,
          docKind: draft.docKind,
          versionsMode: draft.versionsMode,
          versionCount: draft.versionsMode === "multiple" ? (draft.versionCount as 2 | 3) : undefined,
          includePricing: draft.includePricing,
          namingPreset: single ? "outcome" : draft.namingPreset,
          applyNames: opts.applyNames,
          names: opts.names,
        },
        {
          success: (d) =>
            [`Setup saved: ${setupLabel(draft)}.`, d.reference !== reference ? `The reference is now ${d.reference}.` : "", d.textOutOfDate ? "Redraft the text for the new setup before marking it ready." : ""]
              .filter(Boolean)
              .join(" "),
        },
      )
    ).ok;

  /** Engine names (instant), or AI names from the worker (polled) when this person may run the engine. */
  const suggest = async () => {
    setSuggested(null);
    if (draft.namingPreset !== "outcome" || !canRunEngine) {
      const r = await run(previewVersionNamesAction, { proposalId, preset: draft.namingPreset }, { refresh: false });
      if (r.ok) setSuggested(r.data.names);
      return;
    }
    setSuggesting(true);
    try {
      const r = await run(requestVersionNamesAction, { proposalId }, { refresh: false });
      if (!r.ok) return;
      for (let i = 0; i < 60 && alive.current; i++) {
        await new Promise((res) => setTimeout(res, 1000));
        const s = await run(versionNamesRunAction, { proposalId, runId: r.data.runId }, { refresh: false, silentError: true });
        if (!s.ok) return;
        if (TERMINAL.has(s.data.status)) {
          if (s.data.names) setSuggested(s.data.names);
          else {
            const fb = await run(previewVersionNamesAction, { proposalId, preset: "outcome" }, { refresh: false });
            if (fb.ok) setSuggested(fb.data.names);
          }
          return;
        }
      }
    } finally {
      if (alive.current) setSuggesting(false);
    }
  };

  /** Warnings that need a yes before saving (versions removed, scope rebuilt, typed names replaced, text out of date). */
  const submit = (opts: { applyNames?: boolean; names?: SuggestedVersionName[] } = {}) => {
    const notes: string[] = [];
    let destructive = false;
    if (removing) {
      destructive = true;
      notes.push(
        draft.versionCount === 1
          ? "The recommended version stays (or the largest one) and is named from its scope; the others, with their scope and timelines, are removed."
          : "The recommended version and the first others stay; the rest, with their scope and timeline, are removed.",
      );
    }
    if (adding && setup.versionCount === 1 && draft.versionCount === 2) notes.push("The current version becomes the larger of the two (must-haves plus should-haves), and a must-haves version is added. Their scope starts from requirement priority.");
    else if (adding) notes.push("New versions start from the default scope for their position.");
    if (!single && typedNames && (presetChanged || opts.applyNames || opts.names)) notes.push("The names you typed are replaced. Subtitles you typed are kept.");
    if (kindChanged && reference) notes.push(`The reference moves to the ${DOC_KIND_LABEL[draft.docKind].toLowerCase()} series (it is no longer ${reference}).`);
    if (hasText && (kindChanged || countChanged)) notes.push("The drafted text was written for the current setup. After saving, redraft it with the engine (or review and save it by hand) before marking the document ready.");
    if (!notes.length) return void save(opts);
    setConfirm({
      title: removing ? (draft.versionCount === 1 ? "Keep one version?" : `Keep ${draft.versionCount} versions?`) : "Change the setup?",
      description: notes.join(" "),
      label: opts.names ? "Use these names" : "Save setup",
      destructive,
      ...opts,
    });
  };

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {setup.lockedReason && (
        <p role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-cell">
          <Lock className="mt-0.5 size-3.5 shrink-0 text-ink-muted" aria-hidden />
          {setup.lockedReason}
        </p>
      )}
      <DocKindField value={draft.docKind} onChange={(docKind) => setDraft((d) => ({ ...d, docKind }))} disabled={locked} />
      <VersionsField
        mode={draft.versionsMode}
        count={draft.versionCount}
        onChange={(versionsMode, versionCount) => {
          setSuggested(null);
          setDraft((d) => ({ ...d, versionsMode, versionCount }));
        }}
        disabled={locked}
      />
      {single ? (
        <p className="rounded-lg border px-3 py-2.5 text-cell leading-relaxed text-ink-muted">
          One version is named from its scope, for example Full platform{setup.versionsMode === "single" && versionNames[0] ? ` (now ${versionNames[0]})` : ""}. Rename it any time on this tab.
        </p>
      ) : (
        <div className="space-y-2">
          <NamingField
            preset={draft.namingPreset}
            count={draft.versionCount}
            recommended={setup.recommendedPreset}
            disabled={locked}
            onChange={(namingPreset) => {
              setSuggested(null);
              setDraft((d) => ({ ...d, namingPreset }));
            }}
            preview={preview}
            previewNote={draft.namingPreset === "outcome" ? "Suggest names to see them before you save. Saving without a suggestion applies the engine's names." : undefined}
          />
          {!locked && !countChanged && draft.namingPreset === "outcome" && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="quiet" disabled={pending || suggesting} onClick={() => void suggest()}>
                {suggesting ? <Spinner /> : <Sparkles data-icon="inline-start" />}
                {suggesting ? "Suggesting…" : suggested ? "Suggest again" : "Suggest names"}
              </Button>
              {suggested && (
                <Button type="button" size="sm" variant="outline" disabled={pending || suggesting} onClick={() => submit({ names: suggested })}>
                  Use these names
                </Button>
              )}
              {suggested && suggested.some((n) => n.subtitle) && (
                <span className="text-cell text-ink-muted">Subtitles: {suggested.map((n) => n.subtitle).filter(Boolean).join(" · ")}</span>
              )}
            </div>
          )}
        </div>
      )}
      <PricingField value={draft.includePricing} onChange={(includePricing) => setDraft((d) => ({ ...d, includePricing }))} disabled={locked} />
      {!locked && hasText && (kindChanged || countChanged) && (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5 text-cell">
          <StateGlyph shape="half" color="warn" size={8} className="mt-1.5 shrink-0" />
          The drafted text was written for {setupLabel(setup)}. After this change it no longer fits: redraft it before marking the document ready.
        </p>
      )}
      {!locked && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <SetupBadges setup={draft} />
          <div className="flex flex-wrap gap-2">
            {!changed && !single && draft.namingPreset !== "custom" && (
              <Button type="button" variant="quiet" disabled={pending} onClick={() => submit({ applyNames: true })}>
                Re-apply names
              </Button>
            )}
            <Button type="submit" variant="outline" aria-disabled={pending || !changed || undefined} onClick={(e) => (pending || !changed) && e.preventDefault()}>
              Save setup
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.title ?? ""}
        description={confirm?.description ?? ""}
        confirmLabel={confirm?.label ?? "Save setup"}
        destructive={confirm?.destructive}
        onConfirm={() => save({ applyNames: confirm?.applyNames, names: confirm?.names })}
      />
    </form>
  );
}
